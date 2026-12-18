"""Text formatting used by the ChatLoop Discord bridge."""

import re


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


def chatloop_posts(data):
    if data.get("kind") in ("gif", "activity"):
        return []
    text = re.sub(r"<@[A-Za-z0-9_-]{6,64}>", "@member", str(data.get("text") or "")).strip()
    if data.get("imageData") or text == "[Image]":
        text = "[Image attachment]" if text == "[Image]" or not text else text + "\n[Image attachment]"
    if not text:
        return []
    prefix = "**" + display_name(data.get("senderName")) + "**: "
    return [prefix + part for part in split_text(text, 1900)]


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
