"""Convert a user-created game image to WebP and register optional game art."""
import argparse
import json
from pathlib import Path
import re
import shutil

try:
    from PIL import Image, ImageOps
except ImportError:
    raise SystemExit("Pillow is needed. Run: py -m pip install Pillow")

ROOT = Path(__file__).resolve().parents[1]
SLOTS = {
    "diceup": {"board": (800, 800)},
    "skyhop": {
        "cover": (1280, 720), "backdrop": (1200, 600), "swallow": (256, 160),
        "chimney": (96, 128), "cap": (96, 24), "seed": (48, 48),
    },
    "landlord": {
        "cover": (1280, 720), "jack": (256, 256), "queen": (256, 256),
        "king": (256, 256), "back": (100, 140),
    },
}


def install(game, slot, source, root=ROOT):
    folder = root / "games" / game
    size = SLOTS[game][slot]
    config = folder / "art-config.js"
    text = config.read_text(encoding="utf-8")
    match = re.search(r"export const GAME_ART = (\{[^\n]*\});", text)
    if not match:
        raise ValueError("The game art configuration was not recognized.")
    art = json.loads(match.group(1))
    destination = folder / ("cover.webp" if slot == "cover" else "art/" + slot + ".webp")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(source) as original:
        image = ImageOps.exif_transpose(original).convert("RGBA")
        if slot in ("cover", "backdrop", "board"):
            image = ImageOps.fit(image, size, method=Image.Resampling.LANCZOS)
            image = image.convert("RGB")
        else:
            image.thumbnail(size, Image.Resampling.LANCZOS)
            canvas = Image.new("RGBA", size)
            canvas.alpha_composite(image, ((size[0] - image.width) // 2, (size[1] - image.height) // 2))
            image = canvas
        if slot == "cover" and destination.exists():
            backup = folder / "cover.previous.webp"
            if not backup.exists():
                shutil.copy2(destination, backup)
        image.save(destination, "WEBP", quality=90, method=6)
    if slot != "cover":
        art[slot] = "./art/" + slot + ".webp"
        replacement = "export const GAME_ART = " + json.dumps(art, ensure_ascii=False) + ";"
        config.write_text(text[:match.start()] + replacement + text[match.end():], encoding="utf-8")
    return destination


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("game", choices=SLOTS)
    parser.add_argument("slot", help="Artwork slot listed in GAME-ART-PROMPTS.md")
    parser.add_argument("source", type=Path, help="Path to the image you created")
    args = parser.parse_args()
    if args.slot not in SLOTS[args.game]:
        parser.error("Available slots for " + args.game + " are " + ", ".join(SLOTS[args.game]))
    try:
        print("Saved", install(args.game, args.slot, args.source))
    except (OSError, ValueError) as error:
        parser.exit(1, "Could not install artwork. " + str(error) + "\n")


if __name__ == "__main__":
    main()
