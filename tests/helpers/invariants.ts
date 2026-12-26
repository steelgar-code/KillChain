/**
 * State invariants shared by the fuzz suites (DESIGN.md sections 2 and 4):
 * resource bounds, phase consistency, unique ids, unit/truck/enemy placement
 * rules, memory bounds and the hidden-information boundary.
 */
import { visibleEvents, type GameEvent } from '../../src/core/events.ts';
import type { GameState } from '../../src/core/state.ts';
import { view } from '../../src/core/view.ts';
import { rulesFor } from '../../src/core/rules.ts';

/** Throws (with a readable message) if any invariant is broken. */
export function checkInvariants(s: GameState, events: readonly GameEvent[]): void {
  const R = rulesFor(s);
  const fail = (msg: string): never => {
    throw new Error(`invariant broken (wave ${s.wave}, turn ${s.turn}): ${msg}`);
  };
  const terrainAt = (h: number): string => s.map.terrain[h] ?? 'none';

  if (!Number.isInteger(s.supply) || s.supply < 0 || s.supply > R.economy.supplyCap) {
    fail(`supply ${s.supply}`);
  }
  if (s.warehouseHits < 0 || s.warehouseHits > R.economy.warehouseHits) {
    fail(`warehouse hits ${s.warehouseHits}`);
  }
  if (s.wave < 1 || (R.growth === null && s.wave > R.waves.length)) fail(`wave ${s.wave}`);

  // Phase consistency.
  if (s.phase === 'planning' && (s.enemies.length > 0 || s.turn !== 0)) fail('planning state');
  if (s.phase === 'wave' && s.turn < 1) fail('wave turn');
  if ((s.phase === 'over') !== (s.outcome !== null)) fail('outcome vs phase');
  if (s.outcome === 'defeat' && s.warehouseHits > 0) fail('defeat with warehouse standing');

  // Unique ids below nextId.
  const ids = [...s.units, ...s.trucks, ...s.enemies].map((x) => x.id);
  if (new Set(ids).size !== ids.length) fail('duplicate ids');
  if (ids.some((id) => id >= s.nextId)) fail('id >= nextId');

  // Units and their deployment (DESIGN.md 6.6, 5.35).
  const unitHexes = new Set<number>();
  const destinations = new Set<number>();
  const standing = (d: string): boolean => d === 'ready' || d === 'packing' || d === 'diggingIn';
  const followed = new Set<number>();
  // Orders of the last turn have begun when the wave or a new turn starts
  // (DESIGN.md 6.31); those given since then wait for the next one.
  const begun =
    s.phase === 'wave' && events.some((e) => e.type === 'waveStarted' || e.type === 'turnStarted');
  for (const u of s.units) {
    if (terrainAt(u.hex) === 'river') fail(`unit ${u.id} on river`);
    if (standing(u.deploy)) {
      if (unitHexes.has(u.hex)) fail('two units on a hex');
      unitHexes.add(u.hex);
      if (Math.floor(u.hex / s.map.width) < s.map.buildMinRow) fail('unit north of build zone');
    }
    const dest = u.destination;
    switch (u.deploy) {
      case 'reserve':
        if (begun) fail(`unit ${u.id} still in reserve at the start of a turn`);
        if (u.hex !== s.map.warehouse) fail(`reserve unit ${u.id} not at the warehouse`);
        if (dest === null || dest === s.map.warehouse) fail(`reserve unit ${u.id} destination`);
        break;
      case 'ready':
        if (begun && dest !== null) fail(`the order of unit ${u.id} has not begun`);
        if (dest === u.hex) fail(`unit ${u.id} ordered to its own hex`);
        break;
      case 'packing':
      case 'travelling':
        if (s.phase === 'planning') fail(`unit ${u.id} ${u.deploy} in planning`);
        if (dest === null) fail(`unit ${u.id} ${u.deploy} without a destination`);
        break;
      case 'diggingIn':
        if (s.phase === 'planning') fail(`unit ${u.id} digging in during planning`);
        if (dest !== null) fail(`unit ${u.id} digging in with a destination`);
        break;
    }
    if (dest !== null && dest !== s.map.warehouse) {
      if (destinations.has(dest)) fail('two orders to one hex');
      destinations.add(dest);
      if (Math.floor(dest / s.map.width) < s.map.buildMinRow) fail('destination north of zone');
      if (terrainAt(dest) === 'river') fail('destination on river');
    }
    if (u.kind === 'fpv') {
      if (u.stock < 0 || u.stock > R.units.fpv.maxStock) fail(`fpv stock ${u.stock}`);
      if (u.launches < 0 || u.launches > R.units.fpv.launchesPerTurn) fail('fpv launches');
      if (!Number.isInteger(u.dudStreak) || u.dudStreak < 0) fail(`fpv dud streak ${u.dudStreak}`);
    } else if (u.kind === 'outpost') {
      if (u.hp < 1 || u.hp > R.units.outpost.maxHp) fail(`outpost hp ${u.hp}`);
    } else {
      if ((u.uav.status === 'flying' || u.uav.status === 'recharging') && u.uav.turnsLeft < 0) {
        fail('uav turns');
      }
      // UAV orders (DESIGN.md 6.3): one per wing, fitting the UAV's status;
      // UAVs never fly during planning.
      const o = u.order;
      if (o !== null) {
        const launch = o.kind === 'launch' || o.kind === 'mission';
        const fits = u.uav.status === (launch ? 'ready' : 'flying');
        const follows = o.kind === 'follow' && u.uav.status === 'ready';
        if (!fits && !follows) fail(`uav order ${o.kind} with status ${u.uav.status}`);
      }
      if (s.phase === 'planning' && u.uav.status === 'flying') fail('uav flying in planning');
      if (u.uav.status === 'flying' && u.deploy !== 'ready') fail('uav flying from idle wing');
      if (o !== null && (u.deploy !== 'ready' || dest !== null)) fail('uav order of idle wing');
      // Missions (DESIGN.md 6.15): a short list of different hexes; holds and
      // passed enemy units belong to a flight.
      if (u.mission.length > R.units.recon.missionPoints) fail('mission too long');
      if (new Set(u.mission).size !== u.mission.length) fail('mission point twice');
      const flying = u.uav.status === 'flying';
      if (!flying && (u.paused || u.follow !== null || u.passed.length > 0)) {
        fail('mission hold without a flight');
      }
      // Following (DESIGN.md 6.27): one UAV per enemy unit; a target in sight is on the map.
      if (u.follow !== null) {
        const { enemyId, lost } = u.follow;
        if (followed.has(enemyId)) fail(`enemy ${enemyId} followed twice`);
        followed.add(enemyId);
        const target = s.enemies.find((e) => e.id === enemyId);
        if (!lost && target?.detected !== true) fail(`follows enemy ${enemyId} out of sight`);
      }
    }
  }
  for (const u of s.units) {
    if (standing(u.deploy) && destinations.has(u.hex)) fail(`unit ${u.id} stands on an order hex`);
  }

  // Trucks.
  if (s.trucks.length + s.trucksOnOrder > R.logistics.maxFleet) fail('fleet over max');
  for (const t of s.trucks) {
    if (terrainAt(t.hex) === 'river') fail(`truck ${t.id} on river`);
    if (t.cargo < 0 || t.cargo > R.logistics.truckCapacity) fail(`truck cargo ${t.cargo}`);
    if (t.status === 'idle' && (t.hex !== s.map.warehouse || t.cargo !== 0)) fail('idle truck');
    if (t.status === 'outbound' && !s.units.some((u) => u.id === t.targetUnitId)) {
      fail('outbound truck without target');
    }
    const target = s.units.find((u) => u.id === t.targetUnitId);
    if (target && target.deploy !== 'ready') fail('truck serving a unit that is not ready');
  }

  // Enemies. Flyers may hover over a river and do not count for stacking
  // (DESIGN.md 5.27).
  const perHex = new Map<number, number>();
  const armorAt = new Set<number>();
  for (const e of s.enemies) {
    const flies = R.enemies[e.kind].movement === 'air';
    if (!flies && terrainAt(e.hex) === 'river') fail(`enemy ${e.id} on river`);
    if (e.hp < 1 || e.hp > R.enemies[e.kind].maxHp) fail(`enemy hp ${e.hp}`);
    if (e.bank < 0) fail('negative bank');
    if (e.swept.some((h) => !Number.isInteger(h) || h < 0 || h >= s.map.terrain.length)) {
      fail(`enemy ${e.id} swept ${JSON.stringify(e.swept)}`);
    }
    if (new Set(e.swept).size !== e.swept.length) fail(`enemy ${e.id} swept twice`);
    const carry = R.enemies[e.kind].minelayer?.mines ?? 0;
    if (!Number.isInteger(e.mines) || e.mines < 0 || e.mines > carry)
      fail(`enemy mines ${e.mines}`);
    if (!flies) perHex.set(e.hex, (perHex.get(e.hex) ?? 0) + 1);
    if (e.kind === 'armor') {
      if (armorAt.has(e.hex)) fail('two armor units in one hex');
      armorAt.add(e.hex);
    }
  }
  if ([...perHex.values()].some((n) => n > R.ai.maxEnemiesPerHex)) fail('stacking limit');

  // Mines and truck traffic (DESIGN.md 5.28).
  const mineHexes = new Set<number>();
  for (const m of s.mines) {
    if (mineHexes.has(m.hex)) fail('two mines on a hex');
    mineHexes.add(m.hex);
    if (m.hex === s.map.warehouse || terrainAt(m.hex) === 'river') fail(`mine on ${m.hex}`);
  }
  if (s.phase === 'planning' && s.mines.length > 0) fail('mines during planning');
  if (s.truckTraffic.length !== s.map.terrain.length) fail('truck traffic size');
  if (s.truckTraffic.some((t) => !Number.isInteger(t) || t < 0 || t > s.turn)) {
    fail('truck traffic');
  }
  if (s.truckTraffic[s.map.warehouse] !== 0) fail('warehouse truck traffic');

  // Memory.
  if (s.danger.some((d) => !Number.isFinite(d) || d < 0)) fail('danger');

  // Hidden information.
  const v = view(s);
  const detected = s.enemies.filter((e) => e.detected).map((e) => e.id);
  const shown = v.enemies.map((e) => e.id);
  if (JSON.stringify(shown) !== JSON.stringify(detected)) fail('view shows hidden enemies');
  const revealed = s.mines.filter((m) => m.revealed).map((m) => m.hex);
  if (JSON.stringify(v.mines.map((m) => m.hex)) !== JSON.stringify(revealed)) {
    fail('view shows hidden mines');
  }
  const hidden = new Set(s.enemies.filter((e) => !e.detected).map((e) => e.id));
  for (const ev of visibleEvents(events, s)) {
    if ('enemyId' in ev && ev.enemyId !== null && hidden.has(ev.enemyId)) {
      fail(`event names hidden enemy: ${JSON.stringify(ev)}`);
    }
    if (ev.type === 'minePlanted' && !revealed.includes(ev.hex)) {
      fail(`event shows a hidden mine: ${JSON.stringify(ev)}`);
    }
  }
}
