/** Size of pieces.webp, and where each piece is in it. Written by tools/art/pieces/build.py. */
export const PIECES_SHEET = { w: 866, h: 771 } as const;

export const PIECE_FRAMES = {
  fpv: { x: 0, y: 0, w: 184, h: 172 },
  recon: { x: 184, y: 0, w: 232, h: 173 },
  outpost: { x: 416, y: 0, w: 219, h: 191 },
  outpostHidden: { x: 635, y: 0, w: 219, h: 192 },
  warehouse: { x: 0, y: 192, w: 220, h: 165 },
  truck: { x: 220, y: 192, w: 212, h: 178 },
  truckBack: { x: 432, y: 192, w: 215, h: 158 },
  infantry: { x: 647, y: 192, w: 219, h: 168 },
  raider: { x: 0, y: 370, w: 167, h: 173 },
  armor: { x: 167, y: 370, w: 237, h: 176 },
  aa: { x: 404, y: 370, w: 213, h: 200 },
  ew: { x: 617, y: 370, w: 197, h: 224 },
  uav: { x: 0, y: 594, w: 220, h: 177 },
  fpvFlying: { x: 220, y: 594, w: 187, h: 164 },
  scout: { x: 407, y: 594, w: 188, h: 136 },
} as const;
