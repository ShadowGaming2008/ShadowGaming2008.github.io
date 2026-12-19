"""Formatting for ChatLoop's Discord webhook and imported messages."""

import re
from urllib.parse import urlsplit

CHAT_MENTION = re.compile(r"<@([A-Za-z0-9_-]{6,64})>")
DISCORD_MENTION = re.compile(r"<@!?(\d+)>")
DEFAULT_COLOR = 0x786BFF
DEFAULT_SITE = "https://shadowgaming2008.github.io"
AVATAR_GLYPHS = frozenset(
    "cat fox owl frog bear bunny ghost robot duck star moon flame crown cards dice rocket leaf planet".split()
)
LEGACY_AVATARS = dict(zip(
    ("🐱", "🐶", "🦊", "🐻", "🐼", "🦁", "🐸", "🐵", "🦉", "🐯", "🐧", "🦄", "🃏", "🎲", "👑", "🔥", "⭐", "🌙", "👾", "🚀", "🍀"),
    ("cat", "bear", "fox", "bear", "bear", "cat", "frog", "bear", "owl", "cat", "owl", "bunny", "cards", "dice", "crown", "flame", "star", "moon", "ghost", "rocket", "leaf"),
))


def https_url(value):
    if not isinstance(value, str) or len(value) > 2048:
        return None
    try:
        url = urlsplit(value.strip())
        return value.strip() if url.scheme == "https" and url.hostname and not url.username else None
    except ValueError:
        return None


def display_name(value):
    return re.sub(r"[\r\n*_~|<>\x60]", "", str(value or "")).strip()[:32] or "User"


def webhook_profile(data, site=DEFAULT_SITE):
    """Return the visible webhook name, avatar and embed colour."""
    name = display_name(data.get("senderName"))
    avatar = data.get("senderAvatarEmoji")
    avatar = str(avatar or "").replace("\ufe0f", "")
    glyph = avatar.removeprefix("g:") if avatar.removeprefix("g:") in AVATAR_GLYPHS else LEGACY_AVATARS.get(avatar)
    base = (https_url(site) or DEFAULT_SITE).rstrip("/")
    photo = (base + "/assets/img/chatloop-avatars/" + glyph + ".png" if glyph
             else https_url(data.get("senderPhotoURL")) or base + "/assets/img/chatloop-icon.png")
    color = data.get("senderProfileColor")
    color = color.get("c1") if isinstance(color, dict) else color
    accent = int(color[1:], 16) if isinstance(color, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", color) else DEFAULT_COLOR
    # Discord reserves these substrings in webhook usernames.
    reserved = bool(re.search(r"clyde|discord", name, re.IGNORECASE))
    return {"username": ("ChatLoop member" if reserved else name) + " · ChatLoop",
            "avatar_url": photo, "color": accent, "author": name if reserved else None}


def discord_message_content(message):
    """Render Discord references as readable text without cross-platform pings."""
    raw = getattr(message, "content", None)
    if raw is None:
        raw = getattr(message, "clean_content", "")
    users = {str(u.id): u.display_name for u in getattr(message, "mentions", [])}
    roles = {str(r.id): r.name for r in getattr(message, "role_mentions", [])}
    channels = {str(c.id): c.name for c in getattr(message, "channel_mentions", [])}
    text = DISCORD_MENTION.sub(lambda m: "@" + users.get(m[1], "user"), str(raw or ""))
    text = re.sub(r"<@&(\d+)>", lambda m: "@" + roles.get(m[1], "role"), text)
    text = re.sub(r"<#(\d+)>", lambda m: "#" + channels.get(m[1], "channel"), text)
    text = re.sub(r"<a?:(\w+):\d+>", r":\1:", text)
    return re.sub(r"@(everyone|here)\b", lambda m: "@\u200b" + m[1], text)


def readable_chat_mentions(text, names=None):
    names = names or {}
    return CHAT_MENTION.sub(lambda m: "@" + display_name(names[m[1]]) if m[1] in names else "@member", text)


def reply_summary(reply):
    if not isinstance(reply, dict):
        return ""
    name = display_name(reply.get("senderName"))
    text = re.sub(r"^Discord · [^\r\n]{1,64}?: ", "", str(reply.get("text") or ""))
    text = " ".join(readable_chat_mentions(text).split())[:90]
    return "> " + name + ": " + text + "\n" if text else ""


def discord_reply_data(message, bridge_uid, bot_id):
    """Keep reply previews for both webhook and older bot messages."""
    author = message.author
    embeds = getattr(message, "embeds", [])
    if getattr(message, "webhook_id", None):
        name = str(getattr(author, "display_name", ""))
        if name.endswith(" · ChatLoop") and embeds:
            name = getattr(getattr(embeds[0], "author", None), "name", None) or name[:-11]
            text = getattr(embeds[0], "description", None) or "[Image]"
            return {"msgId": "", "senderId": "__chatloop_reply__", "senderName": name,
                    "text": " ".join(text.split())[:100]}
        return None
    if getattr(author, "bot", False):
        if getattr(author, "id", None) != bot_id:
            return None
        for embed in embeds:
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
    posts = discord_posts(author.display_name, discord_message_content(message))
    if not posts:
        return None
    avatar = getattr(getattr(author, "display_avatar", None), "url", None)
    return {"msgId": "discord_" + str(message.id) + "_0", "senderId": bridge_uid,
            "senderName": author.display_name, "text": posts[0][:100],
            "senderPhotoURL": https_url(str(avatar)) if avatar else None}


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


def chatloop_cards(data, names=None, has_media=False):
    """Prepare embed descriptions without forwarding notifications."""
    if data.get("kind") == "activity":
        return []
    image_url = None
    if data.get("kind") == "gif":
        image_url = https_url(data.get("gifUrl") or data.get("text"))
        text = "" if image_url else "[GIF unavailable]"
    else:
        text = readable_chat_mentions(str(data.get("text") or ""), names).strip()
        if has_media and text == "[Image]":
            text = ""
        elif not has_media and (data.get("imageData") or text == "[Image]"):
            text = "[Image attachment unavailable]" if text == "[Image]" or not text else text + "\n[Image attachment unavailable]"
    if not text and not has_media and not image_url:
        return []
    quote = reply_summary(data.get("replyTo"))
    return [{"description": (quote if index == 0 else "") + part,
             "image_url": image_url if index == 0 else None}
            for index, part in enumerate(split_text(text, 3800) or [""])]


def discord_posts(name, content):
    text = str(content or "").strip()
    if not text:
        return []
    prefix = "Discord · " + display_name(name) + ": "
    return [prefix + part for part in split_text(text, 1900)]


def after_cursor(timestamp, document_id, cursor):
    if timestamp is None:
        return False
    previous, previous_id = cursor
    return timestamp > previous or (timestamp == previous and (not previous_id or document_id > previous_id))
