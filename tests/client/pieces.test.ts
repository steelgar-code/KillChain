import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { view } from '../../src/core/index.ts';
import { ENEMIES, UNITS } from '../../src/data/index.ts';
import { PIECE_FRAMES, PIECES_SHEET } from '../../src/client/render/piece-frames.ts';
import {
  halvings,
  pieceSize,
  PIECE_MAX_SIZE,
  truckPicture,
} from '../../src/client/render/pieces.ts';
import { cameraLayout } from '../../src/client/render/camera.ts';
import { pathDirection } from '../../src/client/render/layout.ts';
import { enemyPiece, unitPiece } from '../../src/client/render/symbols.ts';
import { scenario } from '../helpers/scenario.ts';

/** Width and height of a lossy WebP file with transparency (its VP8X header). */
function webpSize(file: string): { w: number; h: number } {
  const b = readFileSync(file);
  expect(b.toString('latin1', 0, 4) + b.toString('latin1', 8, 16)).toBe('RIFFWEBPVP8X');
  return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
}

describe('the picture sheet', () => {
  it('holds every piece inside its borders, none over another', () => {
    const sheet = webpSize('src/client/render/pieces.webp');
    expect(PIECES_SHEET).toEqual(sheet);
    const frames = Object.values(PIECE_FRAMES);
    for (const f of frames) {
      expect(f.x + f.w).toBeLessThanOrEqual(sheet.w);
      expect(f.y + f.h).toBeLessThanOrEqual(sheet.h);
    }
    for (const [i, a] of frames.entries()) {
      for (const b of frames.slice(i + 1)) {
        const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
        expect(apart).toBe(true);
      }
    }
  });

  it('has a picture for every kind of game unit and enemy unit', () => {
    const v = view(
      scenario({
        units: [
          { kind: 'fpv', at: [2, 9] },
          { kind: 'recon', at: [4, 9] },
          { kind: 'outpost', at: [6, 9], holdFire: false, revealed: true },
          { kind: 'outpost', at: [8, 9], holdFire: true },
        ],
      }),
    );
    expect(new Set(v.units.map((u) => u.kind))).toEqual(new Set(Object.keys(UNITS)));
    expect(v.units.map(unitPiece)).toEqual(['fpv', 'recon', 'outpost', 'outpostHidden']);
    for (const kind of Object.keys(ENEMIES)) expect(enemyPiece(kind)).not.toBeNull();
    expect(enemyPiece('unknown')).toBeNull();
  });
});

describe('drawing sizes', () => {
  it('stops growing where the pictures are at full resolution', () => {
    expect(pieceSize(26)).toBe(26);
    expect(pieceSize(PIECE_MAX_SIZE + 12)).toBe(PIECE_MAX_SIZE);
  });

  it('halves a picture until one more step would be too small', () => {
    expect(halvings(200, 200)).toBe(0);
    expect(halvings(200, 120)).toBe(0);
    expect(halvings(200, 100)).toBe(1);
    expect(halvings(200, 30)).toBe(2);
    expect(halvings(200, 1)).toBe(4);
  });
});

describe('the truck', () => {
  const layout = cameraLayout(11, 15, { size: 20, x: 0, y: 0 }, 400, 800);
  const drive = (from: number, to: number): ReturnType<typeof truckPicture> =>
    truckPicture(pathDirection(layout, [from, to], 0));

  it('shows its back when it drives up and its front otherwise, mirrored by side', () => {
    const at = 6 * 11 + 5;
    expect(drive(at, 5 * 11 + 5)).toEqual({ name: 'truckBack', flip: false }); // up right
    expect(drive(at, 5 * 11 + 4)).toEqual({ name: 'truckBack', flip: true }); // up left
    expect(drive(at, 7 * 11 + 4)).toEqual({ name: 'truck', flip: false }); // down left
    expect(drive(at, 7 * 11 + 5)).toEqual({ name: 'truck', flip: true }); // down right
    expect(drive(at, at + 1)).toEqual({ name: 'truck', flip: true }); // right
    expect(truckPicture(null)).toEqual({ name: 'truck', flip: false }); // standing
  });

  it('has the direction of the part of the way it is on', () => {
    const path = [60, 61, 62 + 11];
    expect(pathDirection(layout, path, 0.2)?.y).toBe(0);
    expect(pathDirection(layout, path, 0.9)?.y).toBeGreaterThan(0);
    expect(pathDirection(layout, [60], 0.5)).toBeNull();
  });
});
