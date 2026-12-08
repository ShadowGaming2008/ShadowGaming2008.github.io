"""Cut the GPT effect sheets into web assets.

Reads the originals in assets/img/cosmetics/src/, writes
assets/img/cosmetics/fx/<effect>/hero.webp and p1..p9.webp, and prints a
manifest (crop boxes in the original frame) used to line the art up.
Pure Pillow, no numpy.  Run: python tools/fx-cut.py
"""
import json
import os
from PIL import Image

ROOT = os.path.join(os.path.dirname(__file__), '..', 'assets', 'img', 'cosmetics')
SRC = os.path.join(ROOT, 'src')
OUT = os.path.join(ROOT, 'fx')

# file, hero region (x0,y0,x1,y1) or None, parts region or None
SHEETS = {
    'moonlit-surge': [('moonlit-surge-hero.webp', 'full', None), ('moonlit-surge-parts.webp', None, 'full')],
    'starfall': [('starfall-hero.webp', 'full', None), ('starfall-parts.webp', None, 'full')],
    'prism-bloom': [('prism-bloom-hero.webp', 'full', None), ('prism-bloom-parts.png', None, 'full')],
    'aurora-veil': [('aurora-veil-hero.webp', 'full', None), ('aurora-veil-parts.webp', None, 'full')],
    'ember-drift': [('ember-drift-sheet.webp', (0, 0, 770, 1024), {'grid': ((780, 1050, 1252, 1536), (20, 405, 718, 1010))})],
    'card-storm': [('card-storm-sheet.webp', (0, 0, 760, 1024), (790, 0, 1536, 1024))],
    'dice-rain': [('dice-rain-sheet.webp', (0, 0, 520, 1536), {'grid': ((530, 690, 858, 1024), (460, 625, 795, 1030))})],
}

EXTRA = [('moonlit-surge', 'moon', 'moonlit-surge-hero.webp', (640, 262, 880, 508))]


def mask(im, cut=24):
    return im.getchannel('A').point(lambda a: 255 if a > cut else 0)


def profile(m, axis):
    """Mean of the mask along an axis: one value per row (axis 0) or column (axis 1)."""
    w, h = m.size
    line = m.resize((1, h) if axis == 0 else (w, 1), Image.BOX)
    return list(line.get_flattened_data() if hasattr(line, 'get_flattened_data') else line.getdata())


def bands(values, gap):
    out, start, empty = [], None, 0
    for i, v in enumerate(values):
        if v > 0:
            if start is None:
                start = i
            empty = 0
            end = i
        elif start is not None:
            empty += 1
            if empty >= gap:
                out.append((start, end + 1))
                start, empty = None, 0
    if start is not None:
        out.append((start, end + 1))
    return out


def pieces(im, region):
    """Split a region into pieces: rows of content, then columns inside each row."""
    x0, y0, x1, y1 = region
    sub = im.crop(region)
    m = mask(sub)
    found = []
    for (a, b) in bands(profile(m, 0), 18):
        row = m.crop((0, a, m.width, b))
        for (c, d) in bands(profile(row, 1), 18):
            box = m.crop((c, a, d, b)).getbbox()
            if not box:
                continue
            bx0, by0, bx1, by1 = c + box[0], a + box[1], c + box[2], a + box[3]
            if (bx1 - bx0) * (by1 - by0) < 900:
                continue
            found.append((bx0 + x0, by0 + y0, bx1 + x0, by1 + y0))
    return found


def grid(im, xs, ys):
    """Fixed cells (split lines given), each trimmed to its content."""
    found = []
    for r in range(len(ys) - 1):
        for c in range(len(xs) - 1):
            cell = (xs[c], ys[r], xs[c + 1], ys[r + 1])
            box = mask(im.crop(cell)).getbbox()
            if box:
                found.append((box[0] + cell[0], box[1] + cell[1], box[2] + cell[0], box[3] + cell[1]))
    return found


def soft_box(im, box, pad):
    """Grow a box to take in the faint glow around it, clamped to the image."""
    x0, y0, x1, y1 = box
    return (max(0, x0 - pad), max(0, y0 - pad), min(im.width, x1 + pad), min(im.height, y1 + pad))


def save(im, path, max_side):
    im = im.copy()
    im.thumbnail((max_side, max_side), Image.LANCZOS)
    im.save(path, 'WEBP', quality=80, method=3)
    return im.size


def main():
    manifest = {}
    for fx, sheets in SHEETS.items():
        os.makedirs(os.path.join(OUT, fx), exist_ok=True)
        info = {'parts': []}
        for name, hero, parts in sheets:
            im = Image.open(os.path.join(SRC, name)).convert('RGBA')
            if hero:
                region = (0, 0, im.width, im.height) if hero == 'full' else hero
                box = im.crop(region).getchannel('A').point(lambda a: 255 if a > 6 else 0).getbbox()
                box = (box[0] + region[0], box[1] + region[1], box[2] + region[0], box[3] + region[1])
                size = save(im.crop(box), os.path.join(OUT, fx, 'hero.webp'), 800)
                info['hero'] = {'frame': [region[2] - region[0], region[3] - region[1]],
                                'box': [box[0] - region[0], box[1] - region[1], box[2] - region[0], box[3] - region[1]],
                                'size': size}
            if parts:
                if isinstance(parts, dict):
                    found = grid(im, *parts['grid'])
                else:
                    region = (0, 0, im.width, im.height) if parts == 'full' else parts
                    found = pieces(im, region)
                for i, box in enumerate(found, 1):
                    box = soft_box(im, box, 8)
                    size = save(im.crop(box), os.path.join(OUT, fx, f'p{i}.webp'), 240)
                    info['parts'].append({'n': i, 'box': list(box), 'size': size})
        manifest[fx] = info
        print(fx, 'hero', info.get('hero', {}).get('box'), 'parts', len(info['parts']))
    # Extra pieces cut from a hero painting (the parts sheet's moon is clipped at its edges).
    for fx, name, src, box in EXTRA:
        im = Image.open(os.path.join(SRC, src)).convert('RGBA')
        manifest[fx][name] = {'box': list(box), 'size': save(im.crop(box), os.path.join(OUT, fx, f'{name}.webp'), 240)}
    with open(os.path.join(OUT, 'manifest.json'), 'w') as f:
        json.dump(manifest, f, indent=1)


if __name__ == '__main__':
    main()
