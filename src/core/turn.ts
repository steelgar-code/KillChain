/**
 * Turn resolution (DESIGN.md 2.5, which updates the original spec's "Turn
 * resolution order"), wave start, wave clear (DESIGN.md 2.6 and the original
 * spec's "Core loop") and victory / defeat.
 *
 * `endTurn` runs exactly these steps, in this order:
 *
 * 1. Player phase (the actions before `endTurn`).
 * 2. AA fire.
 * 3. Enemy movement, in spawn order (overruns trucks too; sappers plant
 *    mines, DESIGN.md 5.28).
 * 4. Outpost combat.
 * 5. *(removed: no supply lines to cut)*
 * 6. Turn counter +1.
 * 7. Spawn.
 * 8. Upkeep: income, raid counters tick, UAV timers, FPV launch flags reset,
 *    trucks bought last turn join the fleet.
 * 9. Detection (enemies, then hidden mines).
 * 10. Logistics: dispatch idle trucks, then move every truck in transit
 *     (stamping truck traffic; hidden mines destroy trucks).
 * 11. End check.
 *
 * @module
 */
import { moveEnemies } from './ai.ts';
import { aaFire, outpostCombat } from './combat.ts';
import { emit, type Ctx } from './context.ts';
import { runDetection } from './detection.ts';
import { addSupply, collectIncome, tickRaids } from './economy.ts';
import { joinOrderedTrucks, lullRestock, returnAllTrucks, runLogistics } from './logistics.ts';
import { clearMinefields } from './mines.ts';
import { prepareWave, spawnEnemies } from './waves.ts';

/** Upkeep timers of recon wings and FPV spots (step 8). */
function tickUnits(ctx: Ctx): void {
  const recon = ctx.rules.units.recon;
  for (const u of ctx.s.units) {
    if (u.kind === 'fpv') {
      u.launches = 0;
    } else if (u.kind === 'recon') {
      if (u.uav.status === 'flying') {
        const turnsLeft = u.uav.turnsLeft - 1;
        if (turnsLeft <= 0) {
          u.uav = { status: 'recharging', turnsLeft: recon.rechargeTurns };
          emit(ctx, { type: 'uavLanded', unitId: u.id, rechargeTurns: recon.rechargeTurns });
        } else {
          u.uav = { ...u.uav, turnsLeft };
        }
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
 * Step 8, upkeep. Income is collected *before* the raid counters tick, so a
 * raid set to 3 costs the village exactly 3 incomes ("3 turns without
 * income" taken literally; DESIGN.md 5.5).
 */
function upkeep(ctx: Ctx): void {
  collectIncome(ctx);
  tickRaids(ctx);
  tickUnits(ctx);
  joinOrderedTrucks(ctx);
}

/**
 * Wave cleared (original spec, "Core loop" item 3; DESIGN.md 2.6). On the last
 * wave this is a victory. Otherwise, in this order: trucks in transit return
 * and their cargo is refunded; every mine is cleared and truck traffic is
 * forgotten (DESIGN.md 5.28); +5 wave bonus; outposts heal to full; flying
 * and recharging UAVs are ready again; FPV launch flags reset; village raids
 * reset; danger memory decays to 85%; lull restock; then planning for the
 * next wave begins with fresh intel (DESIGN.md 5.2 and 5.3).
 */
function clearWave(ctx: Ctx): void {
  const { s, rules } = ctx;
  const last = s.wave >= rules.waves.length;
  const bonus = last ? 0 : rules.economy.waveBonus;
  emit(ctx, { type: 'waveCleared', wave: s.wave, bonus });
  if (last) {
    s.phase = 'over';
    s.outcome = 'victory';
    emit(ctx, { type: 'gameOver', outcome: 'victory' });
    return;
  }
  returnAllTrucks(ctx);
  clearMinefields(ctx);
  addSupply(ctx, bonus);
  for (const u of s.units) {
    if (u.kind === 'outpost') {
      u.hp = rules.units.outpost.maxHp;
    } else if (u.kind === 'fpv') {
      u.launches = 0;
    } else if (u.uav.status === 'flying' || u.uav.status === 'recharging') {
      u.uav = { status: 'ready' };
    }
  }
  s.raided.fill(0);
  s.danger = s.danger.map((d) => d * rules.ai.dangerDecay);
  lullRestock(ctx);
  s.wave++;
  s.phase = 'planning';
  s.turn = 0;
  prepareWave(ctx);
}

/**
 * End check (step 11; also run after strikes): the warehouse at 0 hits left
 * is a defeat; an empty queue and map during a wave clears the wave
 * (DESIGN.md 5.4).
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
  if (s.phase === 'wave' && s.queue.length === 0 && s.enemies.length === 0) {
    clearWave(ctx);
  }
}

/**
 * Starts the wave: turn 1 begins with a spawn, detection and a logistics step
 * (no upkeep: no turn has passed yet; DESIGN.md 5.1).
 */
export function startWave(ctx: Ctx): void {
  const { s } = ctx;
  s.phase = 'wave';
  s.turn = 1;
  emit(ctx, { type: 'waveStarted', wave: s.wave });
  emit(ctx, { type: 'turnStarted', wave: s.wave, turn: s.turn });
  spawnEnemies(ctx);
  runDetection(ctx);
  runLogistics(ctx);
  endCheck(ctx);
}

/** Resolves the enemy turn: steps 2 to 11 (see the module comment). */
export function endTurn(ctx: Ctx): void {
  const { s } = ctx;
  aaFire(ctx); // 2
  moveEnemies(ctx); // 3
  outpostCombat(ctx); // 4
  s.turn++; // 6
  emit(ctx, { type: 'turnStarted', wave: s.wave, turn: s.turn });
  spawnEnemies(ctx); // 7
  upkeep(ctx); // 8
  runDetection(ctx); // 9
  runLogistics(ctx); // 10
  endCheck(ctx); // 11
}
