"""Turns the owner's sheet of drawn pieces into what the game loads.

    python3 tools/art/pieces/build.py [new-sheet.png]

Reads sheet.png (4 x 4 pieces on a transparent background; a new sheet given as
an argument is cleaned and stored there first) and writes
src/client/render/pieces.webp and src/client/render/piece-frames.ts.
Needs Pillow and numpy.
"""
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
RENDER = os.path.join(HERE, '..', '..', '..', 'src', 'client', 'render')
SHEET = os.path.join(HERE, 'sheet.png')
NAMES = [
    ['fpv', 'recon', 'outpost', 'outpostHidden'],
    ['warehouse', 'truck', 'truckBack', 'infantry'],
    ['camouflaged', 'raider', 'armor', 'aa'],
    ['ew', 'uav', 'fpvFlying', 'scout'],
]
# Drawn, but not in the game yet: kept in sheet.png only.
UNUSED = {'camouflaged'}
MARGIN = 2


def cells(alpha):
    """The box of the piece in each cell of the 4 x 4 grid, from its visible pixels."""
    h, w = alpha.shape
    owner = np.full((h, w), -1)
    seen = alpha > 24
    # Pieces may reach over the cell lines, so whole connected parts are assigned.
    stack, label = [], np.zeros((h, w), int)
    n = 0
    for y0, x0 in zip(*np.nonzero(seen)):
        if label[y0, x0]:
            continue
        n += 1
        label[y0, x0] = n
        stack = [(y0, x0)]
        part = []
        while stack:
            y, x = stack.pop()
            part.append((y, x))
            for v in range(max(0, y - 1), min(h, y + 2)):
                for u in range(max(0, x - 1), min(w, x + 2)):
                    if seen[v, u] and not label[v, u]:
                        label[v, u] = n
                        stack.append((v, u))
        p = np.array(part)
        cy, cx = (p.min(0) + p.max(0)) / 2
        owner[p[:, 0], p[:, 1]] = int(cy * 4 // h) * 4 + int(cx * 4 // w)
    return owner


def main():
    source = sys.argv[1] if len(sys.argv) > 1 else SHEET
    a = np.array(Image.open(source).convert('RGBA'))
    a[a[..., 3] == 0] = 0  # drop the colors hidden in transparent pixels
    Image.fromarray(a).save(SHEET, optimize=True)
    owner = cells(a[..., 3])
    found, x, y, row = [], 0, 0, 0
    width = a.shape[1]
    for r in range(4):
        for c in range(4):
            name = NAMES[r][c]
            ys, xs = np.nonzero(owner == r * 4 + c)
            if len(ys) == 0:
                sys.exit(f'no piece found for {name}')
            if name in UNUSED:
                continue
            m = MARGIN
            y0, y1 = max(0, ys.min() - m), min(a.shape[0], ys.max() + m + 1)
            x0, x1 = max(0, xs.min() - m), min(width, xs.max() + m + 1)
            cut = a[y0:y1, x0:x1].copy()
            cut[(owner[y0:y1, x0:x1] != r * 4 + c) & (cut[..., 3] > 24)] = 0
            h, w = cut.shape[:2]
            if x + w > width:
                x, y, row = 0, y + row, 0
            found.append((name, x, y, w, h, cut))
            x, row = x + w, max(row, h)
    out = np.zeros((y + row, max(f[1] + f[3] for f in found), 4), np.uint8)
    for _, px, py, w, h, cut in found:
        out[py : py + h, px : px + w] = cut
    Image.fromarray(out).save(os.path.join(RENDER, 'pieces.webp'), quality=88, method=6)
    lines = [f'  {n}: {{ x: {px}, y: {py}, w: {w}, h: {h} }},' for n, px, py, w, h, _ in found]
    with open(os.path.join(RENDER, 'piece-frames.ts'), 'w') as f:
        f.write(
            '/** Size of pieces.webp, and where each piece is in it. Written by tools/art/pieces/build.py. */\n'
            f'export const PIECES_SHEET = {{ w: {out.shape[1]}, h: {out.shape[0]} }} as const;\n\n'
            'export const PIECE_FRAMES = {\n' + '\n'.join(lines) + '\n} as const;\n'
        )
    print(out.shape, *lines, sep='\n')


main()
