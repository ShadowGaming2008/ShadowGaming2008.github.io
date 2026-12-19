"""Formatting for ChatLoop's Discord webhook and imported messages."""

import math
import re
from urllib.parse import urlencode, urlsplit

CHAT_MENTION = re.compile(r"<@([A-Za-z0-9_-]{6,64})>")
DISCORD_MENTION = re.compile(r"<@!?(\d+)>")
AVATAR_GLYPHS = frozenset(
    "cat fox owl frog bear bunny ghost robot duck star moon flame crown cards dice rocket leaf bolt planet "
    "car hat boat balloon donut plane shoe anchor gem heart controller".split()
)
LEGACY_AVATARS = dict(zip(
    ("🐱", "🐶", "🦊", "🐻", "🐼", "🦁", "🐸", "🐵", "🦉", "🐯", "🐧", "🦄", "🃏", "🎲", "👑", "🔥", "⭐", "🌙", "👾", "🚀", "🍀", "🏆", "🍕", "🎧", "⚡", "💎", "🌊", "🎯", "🏠", "🚗", "🎩", "⛵", "🎸", "🍩", "👟", "🦖", "🎈"),
    ("cat", "bear", "fox", "bear", "bear", "cat", "frog", "bear", "owl", "cat", "owl", "bunny", "cards", "dice", "crown", "flame", "star", "moon", "ghost", "rocket", "leaf", "crown", "flame", "star", "bolt", "gem", "anchor", "star", "controller", "car", "hat", "boat", "star", "donut", "shoe", "bear", "balloon"),
))
FALLBACK_COLORS = ("7c6af5", "3e9bd6", "2fb17a", "d4793a", "c2508c", "8a6ad8", "3fa3a0", "c9a23a")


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


def avatar_color(name, profile):
    """Match ChatLoop's avatar background and its name-based default."""
    color = profile.get("c1") if isinstance(profile, dict) else None
    if isinstance(color, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", color):
        return color[1:].lower()
    value = 0
    for char in name:
        value = (value * 31 + ord(char)) & 0xffffffff
    return FALLBACK_COLORS[value % len(FALLBACK_COLORS)]


def avatar_render_url(base, name, glyph, profile):
    base = https_url(base)
    if not base:
        return None
    parsed = urlsplit(base)
    if parsed.query or parsed.fragment:
        return None
    params = {"c1": avatar_color(name, profile)}
    if isinstance(profile, dict) and profile.get("type") == "gradient":
        second = profile.get("c2")
        if isinstance(second, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", second):
            angle = profile.get("angle", 135)
            if not isinstance(angle, (int, float)) or not math.isfinite(angle):
                angle = 135
            params.update(c2=second[1:].lower(), angle=str(angle % 360))
    if glyph:
        params["glyph"] = glyph
    else:
        params["letter"] = (name.strip()[:1] or "?").upper()[:1]
    return base.rstrip("/") + "/v1/avatar.png?" + urlencode(params)


def webhook_profile(data, avatar_base=""):
    """Use the sender's selected ChatLoop picture or render their current avatar."""
    raw_name = str(data.get("senderName") or "Player")
    name = display_name(raw_name)
    avatar = data.get("senderAvatarEmoji")
    avatar = str(avatar or "").replace("\ufe0f", "")
    glyph = avatar.removeprefix("g:") if avatar.removeprefix("g:") in AVATAR_GLYPHS else LEGACY_AVATARS.get(avatar)
    rendered = avatar_render_url(avatar_base, raw_name, glyph, data.get("senderProfileColor"))
    photo = None if glyph else https_url(data.get("senderPhotoURL"))
    # Discord reserves these substrings in webhook usernames.
    reserved = bool(re.search(r"clyde|discord", name, re.IGNORECASE))
    return {"username": ("ChatLoop member" if reserved else name) + " · ChatLoop",
            "avatar_url": photo or rendered, "fallback_avatar_url": rendered if photo else None,
            "author": name if reserved else None}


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
        if name.endswith(" · ChatLoop"):
            name = name[:-11]
            text = getattr(message, "content", "") or "[Image]"
            if embeds:
                name = getattr(getattr(embeds[0], "author", None), "name", None) or name
                text = getattr(embeds[0], "description", None) or text
            match = re.match(r"^\*\*(.+?)\*\*\n([\s\S]*)", text)
            if match and name == "ChatLoop member":
                name, text = match[1], match[2]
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


def chatloop_messages(data, names=None, has_media=False, author=None):
    """Prepare ordinary Discord message content without forwarding notifications."""
    if data.get("kind") == "activity":
        return []
    if data.get("kind") == "gif":
        text = https_url(data.get("gifUrl") or data.get("text")) or "[GIF unavailable]"
        if len(text.encode("utf-16-le")) // 2 > 1900:
            text = "[GIF unavailable]"
    else:
        text = readable_chat_mentions(str(data.get("text") or ""), names).strip()
        if has_media and text == "[Image]":
            text = ""
        elif not has_media and (data.get("imageData") or text == "[Image]"):
            text = "[Image attachment unavailable]" if text == "[Image]" or not text else text + "\n[Image attachment unavailable]"
    if not text and not has_media:
        return []
    prefix = ("**" + author + "**\n" if author else "") + reply_summary(data.get("replyTo"))
    limit = min(1900, 2000 - len(prefix.encode("utf-16-le")) // 2)
    return [(prefix if index == 0 else "") + part
            for index, part in enumerate(split_text(text, limit) or [""])]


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
