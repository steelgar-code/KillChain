/**
 * Turn resolution (DESIGN.md 2.5, which updates the original spec's "Turn
 * resolution order"), wave start, wave clear (DESIGN.md 2.6 and the original
 * spec's "Core loop") and victory / defeat.
 *
 * `endTurn` runs exactly these steps, in this order:
 *
 * 1. Player phase (the actions before `endTurn`).
 * 1b. Lost UAVs are ordered again (DESIGN.md 6.10); then UAV orders:
 *     every standing launch / re-task / recall order is carried
 *     out (DESIGN.md 6.3), so AA fire already sees the new loiter centres.
 * 2. AA fire.
 * 3. Enemy movement, in spawn order (overruns trucks too; sappers plant
 *    mines, DESIGN.md 5.28).
 * 4. Outpost combat.
 * 5. *(removed: no supply lines to cut)*
 * 6. Turn counter +1.
 * 7. Spawn.
 * 8. Upkeep: fixed income (DESIGN.md 6.1), UAV timers (a UAV launched in
 *    step 1b keeps its full battery), FPV launch flags reset, trucks bought
 *    last turn join the fleet, units that packed up start travelling and
 *    units that dug in are ready (DESIGN.md 6.6, 5.35).
 * 9. Detection (enemies, then hidden mines).
 * 10. Logistics: dispatch idle trucks, then move every truck in transit
 *     (stamping truck traffic; hidden mines destroy trucks), then move every
 *     travelling unit (DESIGN.md 6.6).
 * 11. End check.
 *
 * @module
 */
import { moveEnemies } from './ai.ts';
import { aaFire, outpostCombat } from './combat.ts';
import { emit, type Ctx } from './context.ts';
import {
  advanceDeployments,
  beginDeployments,
  completeDeployments,
  moveTravellers,
} from './deploy.ts';
import { runDetection } from './detection.ts';
import { addSupply, collectIncome } from './economy.ts';
import { joinOrderedTrucks, lullRestock, returnAllTrucks, runLogistics } from './logistics.ts';
import { clearMinefields } from './mines.ts';
import { gainXp } from './experience.ts';
import { endFlight, noteFollowing } from './mission.ts';
import { isReady } from './queries.ts';
import { rulesFor } from './rules.ts';
import { executeUavOrders, landUav, placeAutoOrders, resetUavOrders } from './uav.ts';
import { prepareWave, spawnEnemies, waveFought, withdrawSupport } from './waves.ts';
import { coolWrecks } from './wrecks.ts';

/**
 * Upkeep of the units (step 8): timers of recon wings and FPV spots, and the
 * experience of the turn for flying UAVs, outposts in position and FPV spots
 * that did not launch (DESIGN.md 6.32). UAVs launched in this turn's step 1b
 * (`justLaunched`) keep their battery: flight time counts from arrival
 * (DESIGN.md 6.3).
 */
function tickUnits(ctx: Ctx, justLaunched: ReadonlySet<number>): void {
  const { gain } = ctx.rules.experience;
  for (const u of ctx.s.units) {
    if (u.kind === 'fpv') {
      if (isReady(u) && u.launches === 0) gainXp(ctx, u, gain.quietTurn);
      u.launches = 0;
      u.searched = null;
    } else if (u.kind === 'outpost') {
      if (isReady(u)) gainXp(ctx, u, gain.watchTurn);
    } else {
      if (u.uav.status === 'flying' && justLaunched.has(u.id)) {
        continue;
      }
      if (u.uav.status === 'flying') {
        gainXp(ctx, u, gain.airTurn);
        const turnsLeft = u.uav.turnsLeft - 1;
        if (turnsLeft <= 0) landUav(ctx, u);
        else u.uav = { ...u.uav, turnsLeft };
      } else if (u.uav.status === 'recharging') {
        const turnsLeft = u.uav.turnsLeft - 1;
        if (turnsLeft <= 0) {
          u.uav = { status: 'ready' };
          emit(ctx, { type: 'uavReady', unitId: u.id });
        } else {
          u.uav = { status: 'recharging', turnsLeft };
        }
      }
    }
  }
}

/**
 * Step 8, upkeep: fixed income (DESIGN.md 6.1), unit timers, trucks join,
 * deployments advance and the orders of the last turn begin (DESIGN.md 6.6,
 * 5.35, 6.31).
 */
function upkeep(ctx: Ctx, justLaunched: ReadonlySet<number>): void {
  collectIncome(ctx);
  tickUnits(ctx, justLaunched);
  joinOrderedTrucks(ctx);
  advanceDeployments(ctx);
  beginDeployments(ctx);
}

/**
 * Step 10, logistics: trucks (dispatch, then move; DESIGN.md 2.5), then
 * travelling units (DESIGN.md 6.6).
 */
function logistics(ctx: Ctx): void {
  runLogistics(ctx);
  moveTravellers(ctx);
}

/**
 * Wave cleared (original spec, "Core loop" item 3; DESIGN.md 2.6). Support
 * units still there withdraw (DESIGN.md 6.14). On the last wave this is a
 * victory, unless the waves are endless; otherwise the next one is planned.
 */
function clearWave(ctx: Ctx): void {
  const { s, rules } = ctx;
  const last = rules.growth === null && s.wave >= rules.waves.length;
  const bonus = last || rules.economy.restock ? 0 : rules.economy.waveBonus;
  withdrawSupport(ctx);
  emit(ctx, { type: 'waveCleared', wave: s.wave, bonus });
  if (last) {
    s.phase = 'over';
    s.outcome = 'victory';
    emit(ctx, { type: 'gameOver', outcome: 'victory' });
    return;
  }
  nextWave(ctx, bonus);
}

/**
 * A won Hard game goes on with survival waves (DESIGN.md 6.29): the
 * warehouse is repaired, everything is restocked and the next wave is
 * planned.
 */
export function continueSurvival(ctx: Ctx): void {
  const { s } = ctx;
  s.endless = true;
  s.outcome = null;
  const rules = rulesFor(s);
  s.warehouseHits = rules.economy.warehouseHits;
  emit(ctx, { type: 'survivalStarted', wave: s.wave + 1 });
  nextWave({ ...ctx, rules }, 0);
}

/**
 * Survival (DESIGN.md 6.29): fills the supply pool and every FPV spot, and
 * replaces lost UAVs, free of charge.
 */
function restock(ctx: Ctx): void {
  const { s, rules } = ctx;
  const { supplyCap } = rules.economy;
  const supply = supplyCap - s.supply;
  let drones = 0;
  let uavs = 0;
  s.supply = supplyCap;
  for (const u of s.units) {
    if (u.kind === 'fpv') {
      drones += rules.units.fpv.maxStock - u.stock;
      u.stock = rules.units.fpv.maxStock;
    } else if (u.kind === 'recon' && u.uav.status === 'lost') {
      u.uav = { status: 'ready' };
      u.supplyWait = false;
      uavs++;
    }
  }
  s.stats.dronesDelivered += drones;
  emit(ctx, { type: 'restocked', supply, drones, uavs });
}

/**
 * From a cleared wave to planning the next one, in this order: trucks in
 * transit return and their cargo is refunded; units still packing, travelling
 * or digging in finish at once, and returning ones are refunded (DESIGN.md
 * 6.6); every mine is cleared and truck traffic is forgotten (DESIGN.md
 * 5.28); outposts heal to full; flying and recharging UAVs are
 * ready again, pending UAV orders are dropped (DESIGN.md 5.33) and every wing
 * waits for the player's launch (6.22); FPV launch flags reset; danger memory
 * decays to 85%; lull restock, then the +5 wave bonus (in survival a full
 * restock instead of both); then planning for the next wave begins with
 * fresh intel (DESIGN.md 5.2 and 5.3).
 */
function nextWave(ctx: Ctx, bonus: number): void {
  const { s, rules } = ctx;
  returnAllTrucks(ctx);
  completeDeployments(ctx);
  clearMinefields(ctx);
  s.wrecks = [];
  for (const u of s.units) {
    if (u.kind === 'outpost') {
      u.hp = rules.units.outpost.maxHp;
      u.attacked = false;
    } else if (u.kind === 'fpv') {
      u.launches = 0;
      u.searched = null;
    } else {
      if (u.uav.status === 'flying' || u.uav.status === 'recharging') u.uav = { status: 'ready' };
      endFlight(u);
    }
  }
  resetUavOrders(ctx);
  s.danger = s.danger.map((d) => d * rules.ai.dangerDecay);
  if (rules.economy.restock) restock(ctx);
  else lullRestock(ctx);
  // After the restock: the bonus is the player's to plan with (DESIGN.md 6.33).
  addSupply(ctx, bonus);
  s.wave++;
  s.phase = 'planning';
  s.turn = 0;
  prepareWave(ctx);
}

/**
 * End check (step 11; also run after strikes): the warehouse at 0 hits left
 * is a defeat; a wave with no fighting enemy left, on the map or in the
 * queue, is cleared (DESIGN.md 5.4, 6.14).
 */
export function endCheck(ctx: Ctx): void {
  const { s } = ctx;
  if (s.phase === 'over') {
    return;
  }
  if (s.warehouseHits <= 0) {
    s.phase = 'over';
    s.outcome = 'defeat';
    emit(ctx, { type: 'gameOver', outcome: 'defeat' });
    return;
  }
  if (s.phase === 'wave' && waveFought(ctx)) {
    clearWave(ctx);
  }
}

/**
 * Starts the wave: deployment orders begin (new units set off, moving and
 * returning units pack up; DESIGN.md 6.6, 5.35) and UAV orders given in
 * planning are carried out (DESIGN.md 6.3); then turn 1 begins with a spawn,
 * detection and a logistics step (no upkeep: no turn has passed yet;
 * DESIGN.md 5.1).
 */
export function startWave(ctx: Ctx): void {
  const { s } = ctx;
  s.phase = 'wave';
  s.turn = 1;
  emit(ctx, { type: 'waveStarted', wave: s.wave });
  beginDeployments(ctx);
  placeAutoOrders(ctx);
  executeUavOrders(ctx);
  emit(ctx, { type: 'turnStarted', wave: s.wave, turn: s.turn });
  spawnEnemies(ctx);
  runDetection(ctx);
  noteFollowing(ctx);
  logistics(ctx);
  endCheck(ctx);
}

/** Resolves the enemy turn: steps 2 to 11 (see the module comment). */
export function endTurn(ctx: Ctx): void {
  const { s } = ctx;
  coolWrecks(ctx);
  placeAutoOrders(ctx); // 1b
  const justLaunched = executeUavOrders(ctx); // 1b
  aaFire(ctx); // 2
  moveEnemies(ctx); // 3
  outpostCombat(ctx); // 4
  s.turn++; // 6
  emit(ctx, { type: 'turnStarted', wave: s.wave, turn: s.turn });
  spawnEnemies(ctx); // 7
  upkeep(ctx, justLaunched); // 8
  runDetection(ctx); // 9
  noteFollowing(ctx); // 9
  logistics(ctx); // 10
  endCheck(ctx); // 11
}
