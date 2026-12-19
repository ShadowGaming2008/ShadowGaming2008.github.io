"""Render ChatLoop's avatar shapes into compact masks for the avatar Worker."""

import base64
import json
import os
from pathlib import Path
import re
import string
import subprocess
import tempfile

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "avatar-worker" / "src" / "avatar-masks.js"
SIZE = 128


def packed_mask(path):
    with Image.open(path) as image:
        pixels = image.getchannel("A").resize((SIZE, SIZE), Image.Resampling.LANCZOS).tobytes()
    result = bytearray()
    start = 0
    while start < len(pixels):
        end = start + 1
        while end < len(pixels) and end - start < 255 and pixels[end] == pixels[start]:
            end += 1
        result.extend((end - start, pixels[start]))
        start = end
    return base64.b64encode(result).decode("ascii")


def main():
    script = """
        import { GLYPHS, glyph } from './assets/js/icons.js';
        console.log(JSON.stringify(GLYPHS.map(name => [name, glyph(name, 76)])));
    """
    result = subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT,
                            capture_output=True, text=True, check=True)
    glyphs = [{"name": name, "paths": re.findall(r'<path[^>]+ d="([^"]+)"', svg)}
              for name, svg in json.loads(result.stdout)]
    letters = list(string.ascii_uppercase + string.digits + "?")
    for point in range(0x00C0, 0x0500):
        char = chr(point)
        if char.isalpha() and char.isupper():
            letters.append(char)
    with tempfile.TemporaryDirectory(prefix="chatloop-masks-") as temp:
        folder = Path(temp)
        source = folder / "shapes.json"
        source.write_text(json.dumps({"glyphs": glyphs, "letters": letters}), encoding="utf-8")
        renderer = (ROOT / "tools" / "render-chatloop-avatar-masks.ps1").read_text(encoding="utf-8")
        subprocess.run(["powershell", "-NoProfile", "-STA", "-Command", renderer], check=True,
                       env={**os.environ, "CHATLOOP_MASK_INPUT": str(source),
                            "CHATLOOP_MASK_OUTPUT": str(folder)})
        glyph_masks = {}
        for item in glyphs:
            name = item["name"]
            glyph_masks[name] = [packed_mask(folder / (name + "-base.png")),
                                 packed_mask(folder / (name + "-detail.png")) if len(item["paths"]) > 1 else None]
        letter_masks = {char: packed_mask(folder / ("letter-" + format(ord(char), "x") + ".png"))
                        for char in letters}
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text("// Generated from assets/js/icons.js by tools/build-chatloop-avatar-masks.py\n"
                      "export const GLYPH_MASKS = " + json.dumps(glyph_masks, separators=(",", ":")) + ";\n"
                      "export const LETTER_MASKS = " + json.dumps(letter_masks, ensure_ascii=True, separators=(",", ":")) + ";\n",
                      encoding="utf-8")
    print("Created", len(glyph_masks), "glyphs and", len(letter_masks), "letters in", OUTPUT)


if __name__ == "__main__":
    main()
