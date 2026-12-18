"""Text formatting used by the ChatLoop Discord bridge."""

import json
import re
from urllib.parse import urlsplit

CHAT_MENTION = re.compile(r"<@([A-Za-z0-9_-]{6,64})>")
DISCORD_MENTION = re.compile(r"<@!?(\d+)>")


def mention_links(value):
    """Read optional ChatLoop user ID to Discord user ID pairs."""
    if not value or not value.strip():
        return {}
    try:
        links = json.loads(value)
    except (ValueError, TypeError):
        raise ValueError("CHATLOOP_DISCORD_MENTIONS must be a JSON object.") from None
    if not isinstance(links, dict) or any(
        not isinstance(uid, str) or not re.fullmatch(r"[A-Za-z0-9_-]{6,64}", uid)
        or not isinstance(did, str) or not re.fullmatch(r"[1-9]\d{14,19}", did)
        for uid, did in links.items()
    ) or len(set(links.values())) != len(links):
        raise ValueError("CHATLOOP_DISCORD_MENTIONS must contain unique user ID pairs as strings.")
    return links


def discord_message_content(message, links):
    """Translate Discord mentions into ChatLoop's existing mention format."""
    raw = getattr(message, "content", None)
    if raw is None:
        raw = getattr(message, "clean_content", "")
    reverse = {did: uid for uid, did in links.items()}
    users = {str(u.id): u.display_name for u in getattr(message, "mentions", [])}
    roles = {str(r.id): r.name for r in getattr(message, "role_mentions", [])}
    channels = {str(c.id): c.name for c in getattr(message, "channel_mentions", [])}
    mentioned = set()

    def user(match):
        did = match[1]
        if did in reverse:
            uid = reverse[did]
            mentioned.add(uid)
            return "<@" + uid + ">"
        return "@" + users.get(did, "user")

    text = DISCORD_MENTION.sub(user, str(raw or ""))
    text = re.sub(r"<@&(\d+)>", lambda m: "@" + roles.get(m[1], "role"), text)
    text = re.sub(r"<#(\d+)>", lambda m: "#" + channels.get(m[1], "channel"), text)
    text = re.sub(r"<a?:(\w+):\d+>", r":\1:", text)
    text = re.sub(r"@(everyone|here)\b", lambda m: "@\u200b" + m[1], text)
    return text, mentioned


def reply_summary(reply):
    if not isinstance(reply, dict):
        return ""
    name = display_name(reply.get("senderName"))
    text = str(reply.get("text") or "")
    text = re.sub(r"^Discord · [^\r\n]{1,64}?: ", "", text)
    text = CHAT_MENTION.sub("@member", text)
    text = " ".join(text.split())[:90]
    return "> " + name + ": " + text + "\n" if text else ""


def discord_ping_ids(post, links):
    return sorted(set(re.findall(r"<@(\d+)>", post)) & set(links.values()))[:100]


def discord_reply_data(message, links, bridge_uid, bot_id):
    """Build the existing ChatLoop reply preview for a referenced message."""
    author = message.author
    if getattr(author, "bot", False):
        if getattr(author, "id", None) != bot_id:
            return None
        for embed in getattr(message, "embeds", []):
            if getattr(getattr(embed, "footer", None), "text", None) == "ChatLoop":
                name = getattr(getattr(embed, "author", None), "name", None)
                if name:
                    text = getattr(embed, "description", None) or "[Image]"
                    return {"msgId": "", "senderId": "__chatloop_reply__", "senderName": name,
                            "text": " ".join(text.split())[:100]}
        match = re.match(r"^\*\*(.+?)\*\* · `ChatLoop`\n([\s\S]*)", getattr(message, "content", ""))
        if not match:
            return None
        return {"msgId": "", "senderId": "__chatloop_reply__", "senderName": match[1],
                "text": " ".join(match[2].split())[:100]}
    content, _ = discord_message_content(message, links)
    posts = discord_posts(author.display_name, content)
    if not posts:
        return None
    return {"msgId": "discord_" + str(message.id) + "_0", "senderId": bridge_uid,
            "senderName": author.display_name, "text": posts[0][:100]}


def split_text(text, limit):
    """Split on UTF-16 length without cutting a character in half."""
    parts, part, size = [], [], 0
    for char in str(text):
        width = 2 if ord(char) > 0xFFFF else 1
        if size + width > limit and part:
            parts.append("".join(part))
            part, size = [], 0
        part.append(char)
        size += width
    if part:
        parts.append("".join(part))
    return parts


def display_name(value):
    return re.sub(r"[\r\n*_~|<>\x60]", "", str(value or "")).strip()[:32] or "User"


def chatloop_posts(data, links=None, has_media=False):
    if data.get("kind") == "activity":
        return []
    links = links or {}
    if data.get("kind") == "gif":
        url = str(data.get("gifUrl") or data.get("text") or "").strip()
        if not url.startswith("https://"):
            return []
        data = {**data, "text": url}
    text = CHAT_MENTION.sub(lambda m: "<@" + links[m[1]] + ">" if m[1] in links else "@member",
                            str(data.get("text") or "")).strip()
    if has_media and text == "[Image]":
        text = ""
    elif not has_media and (data.get("imageData") or text == "[Image]"):
        text = "[Image attachment]" if text == "[Image]" or not text else text + "\n[Image attachment]"
    if not text and not has_media:
        return []
    # Discord renders the source as a compact code label below the bot header.
    prefix = "**" + display_name(data.get("senderName")) + "** · `ChatLoop`\n"
    quote = reply_summary(data.get("replyTo"))
    overhead = len((prefix + quote).encode("utf-16-le")) // 2
    parts = split_text(text, min(1900, 2000 - overhead)) or [""]
    return [prefix + (quote if index == 0 else "") + part for index, part in enumerate(parts)]


def chatloop_cards(data, links=None, has_media=False):
    """Prepare Discord embed content and separate notification mentions."""
    if data.get("kind") == "activity":
        return []
    links = links or {}
    image_url = None
    if data.get("kind") == "gif":
        candidate = str(data.get("gifUrl") or data.get("text") or "").strip()
        try:
            url = urlsplit(candidate)
            if url.scheme == "https" and url.netloc:
                image_url = candidate
        except ValueError:
            pass
        text = "" if image_url else "[GIF unavailable]"
    else:
        text = CHAT_MENTION.sub(lambda m: "<@" + links[m[1]] + ">" if m[1] in links else "@member",
                                str(data.get("text") or "")).strip()
        if has_media and text == "[Image]":
            text = ""
        elif not has_media and (data.get("imageData") or text == "[Image]"):
            text = "[Image attachment unavailable]" if text == "[Image]" or not text else text + "\n[Image attachment unavailable]"
    if not text and not has_media and not image_url:
        return []
    quote = reply_summary(data.get("replyTo"))
    parts = split_text(text, 3800) or [""]
    cards = []
    for index, part in enumerate(parts):
        description = (quote if index == 0 else "") + part
        cards.append({"author": display_name(data.get("senderName")), "description": description,
                      "image_url": image_url if index == 0 else None,
                      "mentions": discord_ping_ids(part, links)})
    return cards


def discord_posts(name, content):
    text = str(content or "").strip()
    if not text:
        return []
    prefix = "Discord · " + display_name(name) + ": "
    # ChatLoop messages accept up to 2,000 characters.
    return [prefix + part for part in split_text(text, 1900)]


def after_cursor(timestamp, document_id, cursor):
    if timestamp is None:
        return False
    previous, previous_id = cursor
    return timestamp > previous or (timestamp == previous and (not previous_id or document_id > previous_id))
