/**
 * What the screen shows about UAV missions (DESIGN.md 6.15), worked out from
 * the player view: where a UAV will be, whether it is in danger, and which
 * wings wait for the player.
 *
 * @module
 */
import {
  getGrid,
  hexDistance,
  hexesWithin,
  type EnemyKind,
  type HexIndex,
  type PlayerView,
  type UnitView,
} from '../core/index.ts';

/** A recon wing as the player sees it. */
export type ReconView = Extract<UnitView, { kind: 'recon' }>;

/** The recon wing with that id, or `null`. */
export function reconWing(v: PlayerView, id: number): ReconView | null {
  const u = v.units.find((x) => x.id === id);
  return u?.kind === 'recon' ? u : null;
}

/** Every hex a wing's UAV can be sent to: around where the wing stands or is ordered to. */
export function uavReach(v: PlayerView, u: ReconView): HexIndex[] {
  const range = v.rules.units.recon.uavRange;
  return hexesWithin(getGrid(v.width, v.height), u.destination ?? u.hex, range);
}

/**
 * The hex a wing's UAV circles over when AA teams fire next: its order's or
 * mission's next area, or the one it stays at. `null` if it is not in the air
 * then.
 */
export function nextArea(u: ReconView): HexIndex | null {
  if (u.order !== null) return u.order.hex;
  const { plan } = u;
  if (plan.kind === 'launch' || plan.kind === 'move' || plan.kind === 'follow') return plan.hex;
  return u.uav.status === 'flying' ? u.uav.center : null;
}

/**
 * How the map shows where a wing's UAV goes next: `full` (line, area and tag)
 * for an order of the player and for the selected wing, `small` (thin line and
 * ring) for the missions of the other wings during a wave. During planning
 * nothing flies yet, so those are not shown.
 */
export function nextAreaMark(
  v: Pick<PlayerView, 'phase'>,
  u: ReconView,
  selectedWing: number | null,
): 'full' | 'small' | null {
  if (u.order !== null || u.id === selectedWing) return 'full';
  return v.phase === 'planning' ? null : 'small';
}

/** The enemy unit a wing's UAV follows, or will follow by order (DESIGN.md 6.27). */
export interface Followed {
  readonly enemyId: number;
  readonly enemyKind: EnemyKind;
  /** The hex where it was last seen. */
  readonly at: HexIndex;
  /** Out of sight: the UAV searches for one more turn. */
  readonly lost: boolean;
  /** Not yet: the order is carried out at End turn. */
  readonly ordered: boolean;
}

/** Which enemy unit a wing follows now or will follow by order, or `null`. */
export function followedBy(u: ReconView): Followed | null {
  if (u.order?.kind === 'follow') {
    const { enemyId, enemyKind, hex } = u.order;
    return { enemyId, enemyKind, at: hex, lost: false, ordered: true };
  }
  if (u.order !== null || u.plan.kind !== 'follow') return null;
  const { enemyId, enemyKind, at, lost } = u.plan;
  return { enemyId, enemyKind, at, lost, ordered: false };
}

/** The highest AA chance of spotted enemy units whose AA range covers `hex`, or `null`. */
export function aaThreatAt(v: PlayerView, hex: HexIndex): number | null {
  const grid = getGrid(v.width, v.height);
  let best: number | null = null;
  for (const e of v.enemies) {
    const def = v.rules.enemies[e.kind] as (typeof v.rules.enemies)[typeof e.kind] | undefined;
    const aa = def?.antiAir;
    if (aa && hexDistance(grid, e.hex, hex) <= aa.range) {
      best = Math.max(best ?? 0, aa.chance);
    }
  }
  return best;
}

/** Wings whose UAV will be in range of a spotted AA team at the next End turn. */
export function uavsInDanger(v: PlayerView): Set<number> {
  const out = new Set<number>();
  for (const u of v.units) {
    if (u.kind !== 'recon') continue;
    const hex = nextArea(u);
    if (hex !== null && aaThreatAt(v, hex) !== null) out.add(u.id);
  }
  return out;
}

/**
 * Wings with a ready UAV that does nothing until the player acts: Launch is
 * on By hand, or there is no mission yet.
 */
export function waitingWings(v: PlayerView): ReconView[] {
  return v.units.filter(
    (u): u is ReconView =>
      u.kind === 'recon' &&
      u.order === null &&
      (u.plan.kind === 'await' ||
        (u.mission.length === 0 &&
          u.uav.status === 'ready' &&
          u.deploy === 'ready' &&
          u.destination === null)),
  );
}
