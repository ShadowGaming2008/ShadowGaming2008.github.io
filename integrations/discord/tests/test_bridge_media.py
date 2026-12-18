from io import BytesIO
from pathlib import Path
import sys
import types
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from chatloop_bridge_media import (
    MAX_BYTES, data_url, decode_chatloop_image, discord_gif_link, is_media_attachment, prepare_discord_image,
)

try:
    from PIL import Image
except ImportError:
    Image = None


class MediaTests(unittest.TestCase):
    def test_direct_gif_embed_link(self):
        embed = types.SimpleNamespace(type="gifv", image=types.SimpleNamespace(url="https://example.com/clip.gif"))
        self.assertEqual(discord_gif_link(types.SimpleNamespace(embeds=[embed])), "https://example.com/clip.gif")
        self.assertIsNone(discord_gif_link(types.SimpleNamespace(embeds=[])))

    def test_attachment_types_and_decoding(self):
        self.assertTrue(is_media_attachment("photo.gif"))
        self.assertFalse(is_media_attachment("notes.txt", "text/plain"))
        self.assertEqual(decode_chatloop_image(data_url("gif", b"GIF89a")), ("chatloop-image.gif", b"GIF89a"))
        self.assertIsNone(decode_chatloop_image(data_url("gif", b"x" * (MAX_BYTES + 1))))
        self.assertIsNone(decode_chatloop_image("https://example.com/image.gif"))
        self.assertIsNone(prepare_discord_image(b"not an image"))

    @unittest.skipIf(Image is None, "Pillow is required for image conversion")
    def test_still_image_becomes_bounded_webp(self):
        source = BytesIO()
        Image.new("RGB", (2000, 1000), "blue").save(source, format="PNG")
        filename, data = decode_chatloop_image(prepare_discord_image(source.getvalue()))
        self.assertEqual(filename, "chatloop-image.webp")
        self.assertLessEqual(len(data), MAX_BYTES)
        with Image.open(BytesIO(data)) as result:
            self.assertEqual(result.size, (1280, 640))

    @unittest.skipIf(Image is None, "Pillow is required for image conversion")
    def test_animated_gif_remains_animated(self):
        source = BytesIO()
        frames = [Image.new("RGB", (50, 50), color) for color in ("red", "blue")]
        frames[0].save(source, format="GIF", save_all=True, append_images=frames[1:], duration=100, loop=0)
        filename, data = decode_chatloop_image(prepare_discord_image(source.getvalue()))
        self.assertEqual(filename, "chatloop-image.gif")
        with Image.open(BytesIO(data)) as result:
            self.assertEqual(result.n_frames, 2)


if __name__ == "__main__":
    unittest.main()
