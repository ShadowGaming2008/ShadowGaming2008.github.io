"""Prepare Discord attachments for ChatLoop's small inline image format."""

import base64
import binascii
from io import BytesIO
from pathlib import PurePath
import re
from urllib.parse import urlsplit

MAX_BYTES = 96 * 1024
MAX_SOURCE_BYTES = 15 * 1024 * 1024
MAX_PIXELS = 36_000_000
MAX_FRAMES = 60
IMAGES_PER_HOUR = 3
MIME_EXT = {"jpeg": "jpg", "png": "png", "webp": "webp", "gif": "gif"}


def is_media_attachment(filename, content_type=""):
    return (str(content_type or "").split(";")[0].lower() in
            ("image/jpeg", "image/png", "image/webp", "image/gif", "image/apng")
            or PurePath(str(filename or "")).suffix.lower() in (".jpg", ".jpeg", ".png", ".webp", ".gif"))


def discord_gif_link(message):
    """Return a direct GIF link supplied in a Discord embed, when available."""
    for embed in getattr(message, "embeds", []):
        if getattr(embed, "type", "") not in ("gifv", "image"):
            continue
        for value in (getattr(getattr(embed, "image", None), "url", None), getattr(embed, "url", None)):
            if not isinstance(value, str):
                continue
            try:
                url = urlsplit(value)
            except ValueError:
                continue
            if url.scheme == "https" and url.path.lower().endswith(".gif"):
                return value
    return None


def data_url(kind, data):
    return "data:image/" + kind + ";base64," + base64.b64encode(data).decode("ascii")


def decode_chatloop_image(value):
    if not isinstance(value, str) or len(value) > 280_000:
        return None
    match = re.fullmatch(r"data:image/(jpeg|png|webp|gif);base64,([A-Za-z0-9+/]+={0,2})", value)
    if not match:
        return None
    try:
        data = base64.b64decode(match[2], validate=True)
    except (ValueError, binascii.Error):
        return None
    if not data or len(data) > 200 * 1024 or (match[1] == "gif" and len(data) > MAX_BYTES):
        return None
    return "chatloop-image." + MIME_EXT[match[1]], data


def prepare_discord_image(data):
    """Resize stills to WebP and animations to GIF, within the message limit."""
    if not data or len(data) > MAX_SOURCE_BYTES:
        return None
    try:
        from PIL import Image, ImageOps
    except ImportError:
        return None
    try:
        with Image.open(BytesIO(data)) as source:
            if source.format not in ("JPEG", "PNG", "WEBP", "GIF") or source.width * source.height > MAX_PIXELS:
                return None
            frames = getattr(source, "n_frames", 1)
            if frames > 1:
                if frames > MAX_FRAMES or source.width * source.height * frames > 100_000_000:
                    return None
                if source.format == "GIF" and len(data) <= MAX_BYTES and max(source.size) <= 1280:
                    return data_url("gif", data)
                pictures, durations = [], []
                loop = source.info.get("loop", 0)
                for index in range(frames):
                    source.seek(index)
                    frame = source.convert("RGBA")
                    frame.thumbnail((640, 640), Image.Resampling.LANCZOS)
                    pictures.append(frame)
                    durations.append(max(20, int(source.info.get("duration", 100))))
                for size, colors in ((640, 128), (480, 96), (360, 64), (240, 48)):
                    reduced = []
                    for frame in pictures:
                        copy = frame.copy()
                        copy.thumbnail((size, size), Image.Resampling.LANCZOS)
                        reduced.append(copy.quantize(colors=colors, method=Image.Quantize.FASTOCTREE))
                    output = BytesIO()
                    reduced[0].save(output, format="GIF", save_all=True, append_images=reduced[1:],
                                    duration=durations, loop=loop, optimize=True, disposal=2)
                    if output.tell() <= MAX_BYTES:
                        return data_url("gif", output.getvalue())
                return None
            image = ImageOps.exif_transpose(source).convert("RGBA" if "A" in source.getbands()
                                                         or "transparency" in source.info else "RGB")
            image.thumbnail((1280, 1280), Image.Resampling.LANCZOS)
            for size in (1280, 960, 720, 540, 400):
                resized = image.copy()
                resized.thumbnail((size, size), Image.Resampling.LANCZOS)
                for quality in (80, 65, 50, 35):
                    output = BytesIO()
                    resized.save(output, format="WEBP", quality=quality, method=4)
                    if output.tell() <= MAX_BYTES:
                        return data_url("webp", output.getvalue())
            return None
    except (OSError, ValueError, EOFError, OverflowError, Image.DecompressionBombError):
        return None
