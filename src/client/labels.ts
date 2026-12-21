/**
 * Per-kind numbers of game units and trucks (docs/UI.md section 4: `FPV 4`,
 * `Wing 1`, `Outpost 3`, `Truck 1`).
 *
 * The engine gives every unit, truck and enemy one id from a shared counter,
 * so ids jump between kinds. The player sees a number per kind instead,
 * handed out in the order the client first sees each unit or truck and kept
 * for its whole life (a destroyed unit's number is not reused). The numbers
 * are client state: the controller keeps them, saves them with the game and
 * restores them with an undo.
 *
 * @module
 */
import type { PlayerView } from '../core/index.ts';

/** Kind key of a numbered thing: a unit kind or `truck`. */
export type LabelKind = string;

/** One numbered thing. */
export interface Label {
  readonly kind: LabelKind;
  readonly n: number;
}

/** Saved form: `[id, kind, number]` triples. */
export type SavedLabels = readonly (readonly [number, string, number])[];

/** Short display names per kind; unknown kinds use the kind id, capitalised. */
const SHORT: Readonly<Partial<Record<string, string>>> = {
  fpv: 'FPV',
  recon: 'Wing',
  outpost: 'Outpost',
  truck: 'Truck',
};

/** Short display name of a kind, e.g. `FPV` or `Wing`. */
export function shortKind(kind: LabelKind): string {
  return SHORT[kind] ?? kind.charAt(0).toUpperCase() + kind.slice(1);
}

/** Immutable map from ids to per-kind numbers. */
export class Labels {
  readonly #byId: ReadonlyMap<number, Label>;

  constructor(byId: ReadonlyMap<number, Label> = new Map()) {
    this.#byId = byId;
  }

  /** Rebuilds labels from their saved form (malformed entries are dropped). */
  static fromSaved(saved: unknown): Labels {
    const map = new Map<number, Label>();
    if (Array.isArray(saved)) {
      for (const entry of saved as unknown[]) {
        if (!Array.isArray(entry)) continue;
        const [id, kind, n] = entry as unknown[];
        if (typeof id === 'number' && typeof kind === 'string' && typeof n === 'number') {
          map.set(id, { kind, n });
        }
      }
    }
    return new Labels(map);
  }

  /** The saved form. */
  toSaved(): SavedLabels {
    return [...this.#byId].map(([id, l]) => [id, l.kind, l.n] as const);
  }

  /** The label of an id, or `undefined` if it was never seen. */
  get(id: number): Label | undefined {
    return this.#byId.get(id);
  }

  /** Display name of an id, e.g. `FPV 4`; `fallback` if it was never seen. */
  name(id: number, fallback = `Unit ${id}`): string {
    const l = this.#byId.get(id);
    return l ? `${shortKind(l.kind)} ${l.n}` : fallback;
  }

  /** Number of entries. */
  get size(): number {
    return this.#byId.size;
  }

  /**
   * Labels with every unit and truck of `view` numbered: ids already known
   * keep their number, new ones (in id order) get the next number of their
   * kind. Returns `this` when nothing is new.
   */
  with(view: Pick<PlayerView, 'units' | 'trucks'>): Labels {
    const fresh: { id: number; kind: LabelKind }[] = [];
    for (const u of view.units) {
      if (!this.#byId.has(u.id)) fresh.push({ id: u.id, kind: u.kind });
    }
    for (const t of view.trucks) {
      if (!this.#byId.has(t.id)) fresh.push({ id: t.id, kind: 'truck' });
    }
    if (fresh.length === 0) return this;
    fresh.sort((a, b) => a.id - b.id);
    const next = new Map<LabelKind, number>();
    for (const l of this.#byId.values()) {
      next.set(l.kind, Math.max(next.get(l.kind) ?? 0, l.n));
    }
    const map = new Map(this.#byId);
    for (const f of fresh) {
      const n = (next.get(f.kind) ?? 0) + 1;
      next.set(f.kind, n);
      map.set(f.id, { kind: f.kind, n });
    }
    return new Labels(map);
  }
}
