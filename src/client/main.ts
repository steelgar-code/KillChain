/**
 * Placeholder client: creates a game and prints a short summary of the
 * player's view. The real client (renderer, panel, input) replaces this file.
 *
 * @module
 */
import { SECTOR_NAMES, newGame, view } from '../core/index.ts';

const seed = new URLSearchParams(location.search).get('seed') ?? 'kill-chain';
const v = view(newGame(seed));

const lines = [
  'Kill Chain (engine preview)',
  `Seed: ${String(v.seed)}`,
  `Map: ${v.width} x ${v.height}, ${v.villages.length} villages`,
  `Wave ${v.wave}/${v.totalWaves}, ${v.phase}`,
  `Supply: ${v.supply}/${v.supplyCap} (+${v.income} per turn)`,
  `Trucks: ${v.fleet.trucks}/${v.fleet.max}`,
  `Intel: about ${v.intel.estimatedCount} enemies (${v.intel.kinds.join(', ')})`,
  `Likely approach: ${v.intel.sectors.map((s) => SECTOR_NAMES[s]).join(' or ')}`,
];

const pre = document.createElement('pre');
pre.textContent = lines.join('\n');
document.querySelector('#app')?.append(pre);
