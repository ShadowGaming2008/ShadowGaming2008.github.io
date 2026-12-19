"""Build the small, public PNG avatars used by the Discord webhook."""

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "assets" / "img" / "chatloop-avatars"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    script = """
        import { AVATAR_GLYPHS, glyph } from './assets/js/icons.js';
        console.log(JSON.stringify(AVATAR_GLYPHS.map(name => [name, glyph(name, 76)])));
    """
    result = subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT,
                            capture_output=True, text=True, check=True)
    glyphs = json.loads(result.stdout)
    paths = [{"name": name, "paths": re.findall(r'<path[^>]+ d="([^"]+)"', svg)}
             for name, svg in glyphs]
    if any(not item["paths"] for item in paths):
        raise ValueError("An avatar has no paths.")
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="chatloop-avatars-") as temp:
        source = Path(temp) / "paths.json"
        source.write_text(json.dumps(paths), encoding="utf-8")
        renderer = (ROOT / "tools" / "render-chatloop-avatars.ps1").read_text(encoding="utf-8")
        subprocess.run(["powershell", "-NoProfile", "-STA", "-Command", renderer], check=True,
                       env={**os.environ, "CHATLOOP_AVATAR_INPUT": str(source),
                            "CHATLOOP_AVATAR_OUTPUT": str(OUTPUT)})
    print("Created", len(glyphs), "avatars in", OUTPUT)


if __name__ == "__main__":
    main()
