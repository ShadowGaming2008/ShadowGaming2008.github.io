"""Line the GPT avatar decorations up with the avatar.

Finds the empty hole in each ring (rays from the centre to the first painted pixel), fits an
axis-aligned ellipse to the hole, stretches it to a circle and centres it, so the hole lands
exactly on the avatar. Output: assets/img/cosmetics/deco/<id>.webp, 512 x 512, where the hole
has radius HOLE of the image (cosmetics.css sizes the image so that is the avatar's radius).
Pure Pillow. Run: python tools/deco-cut.py
"""
import math
import os
from PIL import Image

ROOT = os.path.join(os.path.dirname(__file__), '..', 'assets', 'img', 'cosmetics')
IDS = ['orbiting-comets', 'starlight-crown', 'pixel-spark', 'golden-laurel', 'ember-ring', 'dice-orbit', 'card-fan']
SIZE = 512
HOLE = 0.5 / 1.9 * 0.97  # avatar radius in a box 1.9x the avatar, overlapping its edge by 3%


def solve(m, v):
    n = len(v)
    a = [row[:] + [v[i]] for i, row in enumerate(m)]
    for c in range(n):
        p = max(range(c, n), key=lambda r: abs(a[r][c]))
        a[c], a[p] = a[p], a[c]
        for r in range(n):
            if r != c:
                f = a[r][c] / a[c][c]
                a[r] = [x - f * y for x, y in zip(a[r], a[c])]
    return [a[i][n] / a[i][i] for i in range(n)]


def hole(im):
    """Inner edge points of the ring, then an ellipse fit: (cx, cy, rx, ry)."""
    alpha = im.getchannel('A')
    w, h = im.size
    cx, cy = w / 2, h / 2
    for _ in range(2):  # fit, recentre, fit again
        pts = []
        for k in range(720):
            t = k / 720 * 2 * math.pi
            for r in range(int(w * .12), int(w * .5)):
                x, y = int(cx + math.cos(t) * r), int(cy + math.sin(t) * r)
                if not (0 <= x < w and 0 <= y < h):
                    break
                if alpha.getpixel((x, y)) > 60:
                    pts.append((x, y, r))
                    break
        rs = sorted(p[2] for p in pts)
        lo, hi = rs[int(len(rs) * .05)], rs[int(len(rs) * .75)]
        pts = [(x, y) for x, y, r in pts if lo <= r <= hi]
        # A x^2 + B y^2 + C x + D y = 1
        rows = [(x * x, y * y, x, y) for x, y in pts]
        m = [[sum(r[i] * r[j] for r in rows) for j in range(4)] for i in range(4)]
        v = [sum(r[i] for r in rows) for i in range(4)]
        A, B, C, D = solve(m, v)
        cx, cy = -C / (2 * A), -D / (2 * B)
        g = 1 + C * C / (4 * A) + D * D / (4 * B)
        rx, ry = math.sqrt(g / A), math.sqrt(g / B)
    return cx, cy, rx, ry


def main():
    out_dir = os.path.join(ROOT, 'deco')
    os.makedirs(out_dir, exist_ok=True)
    for id_ in IDS:
        im = Image.open(os.path.join(ROOT, 'src', f'deco-{id_}.webp')).convert('RGBA')
        cx, cy, rx, ry = hole(im)
        target = HOLE * SIZE
        sx, sy = target / rx, target / ry
        scaled = im.resize((round(im.width * sx), round(im.height * sy)), Image.LANCZOS)
        canvas = Image.new('RGBA', (SIZE, SIZE))
        ox, oy = round(SIZE / 2 - cx * sx), round(SIZE / 2 - cy * sy)
        canvas.alpha_composite(scaled, (max(0, ox), max(0, oy)), (max(0, -ox), max(0, -oy)))
        canvas.save(os.path.join(out_dir, f'{id_}.webp'), 'WEBP', quality=82, method=3)
        print(f'{id_}: hole centre ({cx:.0f},{cy:.0f}) radii {rx:.0f} x {ry:.0f} of {im.width}')


if __name__ == '__main__':
    main()
