/**
 * Frame times of the last second, for the menu's Speed readout: how smooth
 * the map is on the player's own device (docs/RENDERING.md).
 *
 * @module
 */

/** How long a frame counts, in ms. */
const WINDOW_MS = 1000;

/** A summary of the last second. */
export interface FrameSummary {
  /** Frames per second the browser showed. */
  readonly fps: number;
  /** Longest gap between two frames, in ms. */
  readonly worstMs: number;
  /** Longest time spent drawing one frame, in ms (0 if nothing was drawn). */
  readonly drawMs: number;
  /** Terrain tiles painted. */
  readonly tiles: number;
}

/** Collects frame times; see the module comment. */
export class FrameStats {
  #gaps: { at: number; ms: number }[] = [];
  #draws: { at: number; ms: number; tiles: number }[] = [];
  #last: number | null = null;
  #tiles = 0;

  /** The browser shows a new frame. */
  tick(now: number): void {
    if (this.#last !== null) this.#gaps.push({ at: now, ms: now - this.#last });
    this.#last = now;
    const from = now - WINDOW_MS;
    while (this.#gaps[0] && this.#gaps[0].at <= from) this.#gaps.shift();
    while (this.#draws[0] && this.#draws[0].at <= from) this.#draws.shift();
  }

  /** The map was drawn in this frame; `tilesTotal` counts all tiles painted so far. */
  drew(ms: number, tilesTotal: number): void {
    // A new map starts counting from zero again.
    const tiles = tilesTotal >= this.#tiles ? tilesTotal - this.#tiles : tilesTotal;
    this.#tiles = tilesTotal;
    this.#draws.push({ at: this.#last ?? 0, ms, tiles });
  }

  /** The last second. */
  summary(): FrameSummary {
    const total = this.#gaps.reduce((a, g) => a + g.ms, 0);
    return {
      fps: total > 0 ? Math.round((1000 * this.#gaps.length) / total) : 0,
      worstMs: Math.round(Math.max(0, ...this.#gaps.map((g) => g.ms))),
      drawMs: Math.round(Math.max(0, ...this.#draws.map((d) => d.ms))),
      tiles: this.#draws.reduce((a, d) => a + d.tiles, 0),
    };
  }
}
