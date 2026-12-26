/**
 * Ukrainian: every player-facing text of the client (see `en.ts`, whose type
 * this file must match).
 *
 * Decided by the owner (docs/LOCALIZATION.md): the player is addressed as
 * "ти", buttons use the infinitive, and the names of units in {@link names}.
 * Field-log lines name a unit first and state what happened to it, so names
 * stay in their base form and nothing has to agree with their gender:
 * `FPV 4 · Підри: знищено (75%).`
 *
 * @module
 */
import type {
  EnemyKind,
  EventOfType,
  PlayerRules,
  RejectReason,
  UnitKind,
  UnitRank,
} from '../../core/index.ts';
import type { Texts } from './en.ts';
import { pct } from './format.ts';
import type {
  Briefing,
  EventTexts,
  HelpItem,
  HelpSection,
  QuestionText,
  RuleTopic,
  TextContext,
} from './types.ts';

/** Forms of a noun after a number: 1 хід, 2 ходи, 5 ходів. */
type Forms = readonly [one: string, few: string, many: string];

const plurals = new Intl.PluralRules('uk');

/** `1 хід`, `2 ходи`, `5 ходів`, `21 хід`. */
function count(n: number, [one, few, many]: Forms): string {
  const form = plurals.select(n);
  return `${n} ${form === 'one' ? one : form === 'few' ? few : many}`;
}

/** A number with the decimal comma: `1,5`. */
const comma = (n: number): string => String(n).replace('.', ',');
const turns = (n: number): string => count(n, ['хід', 'ходи', 'ходів']);
const hexes = (n: number): string => count(n, ['гекс', 'гекси', 'гексів']);
/** After «у межах», «до»: `1 гекса`, `4 гексів`. */
const within = (n: number): string => count(n, ['гекса', 'гексів', 'гексів']);
const crates = (n: number): string => count(n, ['ящик', 'ящики', 'ящиків']);
const drones = (n: number): string => count(n, ['дрон', 'дрони', 'дронів']);
const points = (n: number): string => count(n, ['точка', 'точки', 'точок']);
/** After «до»: `1 точки`, `6 точок`. */
const upToPoints = (n: number): string => count(n, ['точки', 'точок', 'точок']);
const hits = (n: number): string => count(n, ['влучання', 'влучання', 'влучань']);
const enemies = (n: number): string => count(n, ['ворог', 'вороги', 'ворогів']);
const enemyUnits = (n: number): string =>
  count(n, ['ворожий юніт', 'ворожі юніти', 'ворожих юнітів']);
/** After «після»: `1 промаху`, `3 промахів`. */
const afterMisses = (n: number): string => count(n, ['промаху', 'промахів', 'промахів']);

/** ` Втрачено: 2 ящики.` after a lost truck, or nothing. */
const cargoLost = (n: number): string => (n > 0 ? ` Втрачено: ${crates(n)}.` : '');

/** Name of the enemy unit an order to follow is about. */
const followed = (order: EventOfType<'uavOrderPlaced'>['order'], c: TextContext): string =>
  order.kind === 'follow' ? c.enemy(order.enemyKind) : '';

const events: EventTexts = {
  unitPlaced: (e, c) => `${c.unitKind(e.unitKind)}: розміщено (−${e.cost} постачання).`,
  placementCancelled: (e, c) =>
    `${c.unitKind(e.unitKind)}: розміщення скасовано (+${e.refund} постачання).`,
  unitOrdered: (e, c) =>
    e.order === 'place'
      ? `${c.unit(e.unitId)}: виїзд на новий гекс.`
      : e.order === 'move'
        ? `${c.unit(e.unitId)}: наказ на переміщення.`
        : `${c.unit(e.unitId)}: повернення на базу, коли почнеться хвиля.`,
  unitOrderCancelled: (e, c) => `${c.unit(e.unitId)}: наказ скасовано.`,
  deploymentBegun: (e, c) =>
    e.packing ? `${c.unit(e.unitId)}: згортання.` : `${c.unit(e.unitId)}: виїзд зі складу.`,
  unitArrived: (e, c) => `${c.unit(e.unitId)}: на місці, окопування.`,
  unitReady: (e, c) => `${c.unit(e.unitId)}: готово до дій.`,
  unitReturned: (e, c) => `${c.unit(e.unitId)}: повернення на склад (+${e.refund} постачання).`,
  unitBlocked: (e, c) => `${c.unit(e.unitId)}: немає безпечного шляху, чекає.`,
  unitAmbushed: (e, c) =>
    `${c.unit(e.unitId)}: засідка в дорозі! Прихований ворог: ${c.enemy(e.enemyKind)}.`,
  unitMined: (e, c) => `${c.unit(e.unitId)}: підрив на прихованій міні в дорозі!`,
  waveStarted: (e) => `Хвиля ${e.wave} почалася.`,
  strike: (e, c) => {
    const who = c.unit(e.unitId);
    if (e.outcome === 'dud' && e.possibleJamming) {
      return `${who}: сигнал втрачено, можливо, поруч РЕБ.`;
    }
    const result = { kill: 'знищено', hit: 'влучання', dud: 'промах' }[e.outcome];
    return `${who} · ${c.enemy(e.enemyKind)}: ${result} (${pct(e.chance)}).`;
  },
  fpvScouted: (e, c) =>
    e.found === 0
      ? `${c.unit(e.unitId)}, пошук: нікого не знайдено.`
      : `${c.unit(e.unitId)}, пошук: знайдено ворогів: ${e.found}.`,
  uavOrderPlaced: (e, c) => {
    const what = {
      mission: 'виліт БпЛА на місію',
      launch: 'виліт БпЛА',
      retask: 'переліт БпЛА на нову точку',
      follow: `БпЛА стежитиме за ціллю (${followed(e.order, c)})`,
      recall: 'повернення БпЛА',
    }[e.order.kind];
    const when = c.planning ? 'коли почнеться хвиля' : 'наприкінці ходу';
    return `${c.unit(e.unitId)}: ${what}, ${when} (заплановано).`;
  },
  uavOrderCancelled: (e, c) => `${c.unit(e.unitId)}: наказ для БпЛА скасовано.`,
  uavLaunched: (e, c) => `${c.unit(e.unitId)}: БпЛА злетів.`,
  uavRetasked: (e, c) => `${c.unit(e.unitId)}: БпЛА перелетів на нову точку.`,
  uavRecalled: (e, c) =>
    e.rechargeTurns > 0
      ? `${c.unit(e.unitId)}: БпЛА повернувся, заряджання ${turns(e.rechargeTurns)}.`
      : `${c.unit(e.unitId)}: БпЛА повернувся.`,
  uavOrdered: (e, c) =>
    e.auto
      ? `${c.unit(e.unitId)}: новий БпЛА замовлено автоматично, його привезе вантажівка.`
      : `${c.unit(e.unitId)}: новий БпЛА замовлено, його привезе вантажівка.`,
  missionChanged: (e, c) =>
    e.points === 0
      ? `${c.unit(e.unitId)}: місію очищено.`
      : `${c.unit(e.unitId)}: у місії ${points(e.points)}.`,
  missionHoldToggled: (e, c) =>
    e.hold
      ? `${c.unit(e.unitId)}: БпЛА залишається на місці, місія на паузі.`
      : `${c.unit(e.unitId)}: БпЛА летить далі за маршрутом.`,
  autoLaunchSet: (e, c) =>
    e.cause === 'recall' && !e.autoLaunch
      ? `${c.unit(e.unitId)}: після повернення БпЛА чекає твого наказу.`
      : `${c.unit(e.unitId)}: готовий БпЛА ${e.autoLaunch ? 'злітає сам' : 'чекає твого наказу'}.`,
  watchContactsToggled: (e, c) =>
    `${c.unit(e.unitId)}: при контакті БпЛА ${e.watchContacts ? 'стежить за ворогом' : 'летить далі'}.`,
  uavFollowing: (e, c) =>
    `${c.unit(e.unitId)}: БпЛА ${e.again ? 'знову знайшов ціль' : 'стежить за ціллю'} (${c.enemy(e.enemyKind)}).`,
  uavTargetLost: (e, c) =>
    `${c.unit(e.unitId)}: ціль втрачено (${c.enemy(e.enemyKind)}). БпЛА ще хід шукатиме її там, де бачив востаннє.`,
  uavFollowEnded: (e, c) => {
    const why = {
      gone: 'цілі вже немає',
      lost: 'ціль не знайдено',
      outOfReach: 'ціль поза дальністю',
    }[e.cause];
    const next = e.mission ? 'повертається до місії' : 'лишається на місці';
    return `${c.unit(e.unitId)}: ${why} (${c.enemy(e.enemyKind)}), БпЛА ${next}.`;
  },
  holdFireToggled: (e, c) =>
    `${c.unit(e.unitId)}: ${e.holdFire ? 'тільки розвідка' : 'вогонь дозволено'}.`,
  priorityToggled: (e, c) =>
    e.priority
      ? `${c.unit(e.unitId)}: тепер пріоритет для вантажівок.`
      : `${c.unit(e.unitId)}: більше не пріоритет для вантажівок.`,
  holdConvoyToggled: (e) =>
    e.holdConvoy ? 'Рейси на паузі: вантажівки не виїжджають.' : 'Рейси відновлено.',
  truckBought: (e, c) =>
    e.truckId === null
      ? `Вантажівку куплено (−${e.cost} постачання): вона приєднається наступного ходу.`
      : `${c.truck(e.truckId)}: куплено (−${e.cost} постачання), готова до рейсу.`,
  truckRecalled: (e, c) => `${c.truck(e.truckId)}: повертається за наказом.`,
  uavOrderWaiting: (e, c) =>
    `${c.unit(e.unitId)}: новий БпЛА чекає на постачання (потрібно ${e.cost}).`,
  turnStarted: (e) => `Хід ${e.turn}`,
  uavDown: (e, c) => `${c.unit(e.unitId)}: БпЛА збито.`,
  uavLanded: (e, c) =>
    `${c.unit(e.unitId)}: БпЛА розрядився, заряджання ${turns(e.rechargeTurns)}.`,
  uavCrashed: (e, c) => `${c.unit(e.unitId)}: БпЛА втрачено, аварія при посадці.`,
  unitPromoted: (e, c) => `${c.unit(e.unitId)}: новий ранг, ${names.rank[e.rank]}.`,
  uavReady: (e, c) => `${c.unit(e.unitId)}: БпЛА готовий до запуску.`,
  enemySpotted: (e, c) => `Виявлено: ${c.enemy(e.enemyKind)}.`,
  enemyKilled: (e, c) => `СП знищив ворога: ${c.enemy(e.enemyKind)}.`,
  outpostBumped: (e, c) =>
    `${c.unit(e.unitId)}: ворог натрапив на пункт (${c.enemy(e.enemyKind)})!`,
  outpostRevealed: (e, c) =>
    e.cause === 'scouted'
      ? `${c.unit(e.unitId)}: пункт виявлено, над ним пролетіло підркрило.`
      : `${c.unit(e.unitId)}: відкрито вогонь, пункт виявлено.`,
  outpostFired: (e, c) => {
    const result = { kill: 'знищено', hit: 'влучання', miss: 'промах' }[e.outcome];
    return `${c.unit(e.unitId)} · ${c.enemy(e.enemyKind)}, раптова атака: ${result} (${pct(e.chance)}).`;
  },
  outpostDamaged: (e, c) =>
    `${c.enemy(e.enemyKind)} · ${c.unit(e.unitId)}: влучання (${pct(e.chance)}), лишилося ${e.hp} HP.`,
  outpostMissed: (e, c) =>
    `${c.enemy(e.enemyKind)} · ${c.unit(e.unitId)}: промах (${pct(e.chance)}).`,
  outpostDestroyed: (e, c) => `${c.unit(e.unitId)}: знищено.`,
  unitOverrun: (e, c) =>
    `${c.unit(e.unitId)}: знищено, ворог дійшов до позиції (${c.enemy(e.enemyKind)}).`,
  warehouseHit: (e, c) =>
    `Ворог дійшов до складу (${c.enemy(e.enemyKind)})! Склад витримає ще ${hits(e.hitsLeft)}.`,
  truckJoined: (e, c) => `${c.truck(e.truckId)}: тепер у парку.`,
  truckDispatched: (e, c) =>
    `${c.truck(e.truckId)} > ${c.unit(e.unitId)}: виїзд, ${crates(e.crates)} (−${e.cost} постачання).`,
  truckDelivered: (e, c) =>
    e.cargo === 'uav'
      ? `${c.truck(e.truckId)} > ${c.unit(e.unitId)}: новий БпЛА доставлено, готовий до запуску.`
      : `${c.truck(e.truckId)} > ${c.unit(e.unitId)}: доставлено ${drones(e.crates * c.dronesPerCrate)}.`,
  truckTurnedBack: (e, c) => `${c.truck(e.truckId)}: повертається, їхати вже нікуди.`,
  truckReturned: (e, c) =>
    e.refund > 0
      ? `${c.truck(e.truckId)}: знову на складі (+${e.refund} постачання).`
      : `${c.truck(e.truckId)}: знову на складі.`,
  truckBlocked: (e, c) => `${c.truck(e.truckId)}: немає безпечного шляху, чекає.`,
  truckAmbushed: (e, c) =>
    `${c.truck(e.truckId)}: засідка! Прихований ворог: ${c.enemy(e.enemyKind)}.${cargoLost(e.cargoLost)}`,
  truckOverrun: (e, c) => `${c.truck(e.truckId)}: знищено ворогом (${c.enemy(e.enemyKind)}).`,
  supportWithdrew: (e) =>
    `Бойових юнітів ворога не лишилося, підтримка відступає (${enemyUnits(e.count)}).`,
  enemyLeft: (e, c) => `Ворог залишив район: ${c.enemy(e.enemyKind)}.`,
  minePlanted: () => 'Сапер заклав міну на шляху вантажівок.',
  mineRevealed: () => 'На шляху вантажівок виявлено міну. Вони її об’їдуть.',
  mineStrike: (e, c) =>
    e.outcome === 'cleared'
      ? `${c.unit(e.unitId)} · Міна: знищено (${pct(e.chance)}).`
      : e.possibleJamming
        ? `${c.unit(e.unitId)}: сигнал втрачено, можливо, поруч РЕБ.`
        : `${c.unit(e.unitId)} · Міна: промах (${pct(e.chance)}).`,
  truckMined: (e, c) =>
    `${c.truck(e.truckId)}: підрив на прихованій міні!${cargoLost(e.cargoLost)}`,
  minesSwept: (e) => `Інженери зняли ${count(e.hexes.length, ['міну', 'міни', 'мін'])}.`,
  waveCleared: (e) =>
    e.bonus > 0 ? `Хвилю ${e.wave} відбито! +${e.bonus} постачання.` : `Хвилю ${e.wave} відбито!`,
  lullRestock: (e, c) =>
    `${c.unit(e.unitId)}: поповнення, +${drones(e.drones)} (−${e.cost} постачання).`,
  restocked: (e) =>
    `Повне поповнення: +${e.supply} постачання, +${drones(e.drones)}${e.uavs > 0 ? `, нові БпЛА: ${e.uavs}` : ''}.`,
  survivalStarted: (e) => `Виживання: хвилі тривають із хвилі ${e.wave}. Склад відремонтовано.`,
  gameOver: (e) => (e.outcome === 'victory' ? 'Усі хвилі відбито. Земля твоя.' : 'Склад втрачено.'),
};

const reject: Readonly<Record<RejectReason, string>> = {
  malformedAction: 'Такий наказ неможливий.',
  gameOver: 'Гру завершено. Почни нову.',
  cannotContinue: 'Продовжити у «Виживанні» можна лише після перемоги на важкій складності.',
  notPlanning: 'Це можна лише під час планування між хвилями.',
  notInWave: 'Це можна лише під час хвилі.',
  unknownUnit: 'Цього юніта вже немає.',
  wrongUnitKind: 'Цей юніт такого не вміє.',
  unitNotReady: 'Не готово: юніт згортається, в дорозі, окопується або має наказ на переміщення.',
  destinationTaken: 'До цього гекса вже прямує інший юніт.',
  notDeployed: 'Цей юніт ще не на карті: натомість скасуй його розміщення.',
  noUnitOrder: 'У цього юніта немає наказу, який можна скасувати.',
  orderBegun: 'Цей юніт уже вирушив: натомість зміни місце призначення.',
  enemyNotVisible: 'Цього ворога не видно.',
  mineNotVisible: 'Там немає відомої міни.',
  unknownTruck: 'Цієї вантажівки вже немає.',
  invalidHex: 'Цей гекс за межами карти.',
  notBuildable: 'Тут не можна розмістити юніт. Обери підсвічений гекс.',
  hexOccupied: 'Цей гекс уже зайнято.',
  notEnoughSupply: 'Бракує постачання.',
  outOfRange: 'Задалеко.',
  notAdjacent: 'СП атакує лише ворогів на сусідніх гексах.',
  targetFlies: 'СП не може атакувати ворогів у повітрі.',
  outpostNotHidden: 'Раптова атака можлива лише з прихованого СП.',
  noDrones: 'На цій позиції FPV закінчилися дрони.',
  alreadyLaunched: 'Ця позиція FPV уже запустила дрон цього ходу.',
  uavNotReady: 'БпЛА не готовий до запуску.',
  uavNotFlying: 'БпЛА не в повітрі.',
  uavReturning: 'Останній хід польоту: після нього БпЛА повертається на заряджання.',
  orderUnchanged: 'Такий наказ уже заплановано.',
  noUavOrder: 'Для БпЛА немає наказу, який можна скасувати.',
  sameLoiterCenter: 'БпЛА вже кружляє там.',
  missionFull: 'У місії вже максимум точок.',
  missionPointTaken: 'Цей гекс уже є точкою місії.',
  noMissionPoint: 'Цей гекс не є точкою місії.',
  noMission: 'У розвідкрила немає місії в межах дальності.',
  missionNotFlying: 'БпЛА зараз не виконує місію.',
  uavNotLost: 'БпЛА не втрачено.',
  uavAlreadyOrdered: 'Новий БпЛА вже замовлено.',
  outpostRevealed: 'Виявлений СП не може лише розвідувати. Перемісти його, щоб знову приховати.',
  fleetFull: 'У парку вже максимум вантажівок.',
  truckNotOutbound: 'Повернути можна лише вантажівку, яка їде до юніта.',
};

/** Names used in the tables and on buttons; the owner's labels. */
const names: Texts['names'] = {
  unit: { fpv: 'Позиція FPV', recon: 'Розвідкрило', outpost: 'СП' },
  unitFull: { fpv: 'Позиція FPV', recon: 'Розвідкрило', outpost: 'Спостережний Пункт' },
  rank: { newbie: 'Новачок', trained: 'Навчений', veteran: 'Ветеран', elite: 'Еліта' },
  truck: 'Вантажівка',
  warehouse: 'Склад',
  mine: 'Міна',
  enemyUnit: 'Ворожий юніт',
  label: { fpv: 'FPV', recon: 'Крило', outpost: 'СП', truck: 'Вантажівка' },
  unknownUnit: (id) => `Юніт ${id}`,
  unknownTruck: (id) => `Вантажівка ${id}`,
  enemy: {
    infantry: 'Підри',
    raider: 'Мотопідр',
    armor: 'Броня',
    aa: 'Перехоплювачі',
    ew: 'РЕБ прикриття',
    scout: 'Підркрило',
    sapper: 'Сапер',
  },
  enemyLetter: {
    infantry: 'П',
    raider: 'М',
    armor: 'Б',
    aa: 'Х',
    ew: 'Р',
    scout: 'К',
    sapper: 'С',
  },
  terrain: {
    field: 'Поле',
    forest: 'Ліс',
    ruins: 'Руїни',
    river: 'Річка',
    ford: 'Брід (переправа)',
    village: 'Село',
  },
  sector: {
    NW: 'північний захід',
    N: 'північ',
    NE: 'північний схід',
    W: 'захід',
    E: 'схід',
  },
  sectorOnMap: { NW: 'ПН-ЗАХІД', N: 'ПІВНІЧ', NE: 'ПН-СХІД', W: 'ЗАХІД', E: 'СХІД' },
  mapSize: {
    small: 'Мала',
    standard: 'Стандартна',
    large: 'Велика',
    veryLarge: 'Дуже велика',
    huge: 'Величезна',
  },
  plan: { raid: 'Рейд', assault: 'Штурм', breakthrough: 'Прорив' },
  mode: { easy: 'Легко', normal: 'Звичайно', hard: 'Важко', survival: 'Виживання' },
};

const unitAbout: Readonly<Record<UnitKind, (r: PlayerRules) => string>> = {
  fpv: ({ units: { fpv } }) =>
    `Запускає ударні дрони по виявлених ворогах у межах ${within(fpv.range)}: шанс враження ${pct(fpv.hitChance)} (${pct(fpv.jammedHitChance)} під РЕБ), один запуск за хід. Вміщує до ${fpv.maxStock} дронів, нові привозять вантажівки.`,
  recon: ({ units: { recon } }) =>
    `Запускає БпЛА, який бачить на ${hexes(recon.loiterRadius)} навколо точки, не далі ${within(recon.uavRange)} від крила. Летить ${turns(recon.flightTurns)}, заряджається ${turns(recon.rechargeTurns)}. Перехоплювачі можуть його збити.`,
  outpost: ({ units: { outpost } }) =>
    `Помічає ворогів поруч, а з меншим шансом і за 2 гекси. Коли стріляє, зупиняє їх і б’є (${pct(outpost.hitChance)}, по броні ${pct(outpost.armoredHitChance)}), але видає себе. ${outpost.maxHp} HP, відновлюється між хвилями.`,
};

const enemyAbout: Readonly<Record<EnemyKind, (r: PlayerRules) => string>> = {
  infantry: () =>
    'Повільні. Люблять ліс і руїни. Йдуть до складу, а дорогою атакують позиції FPV і розвідкрила в межах 2 гексів.',
  raider: () => 'Швидкий. Полює на позиції FPV, розвідкрила та вантажівки в межах 6 гексів.',
  armor: (r) => `Міцна (${r.enemies.armor.maxHp} HP). Полює на виявлені СП.`,
  aa: ({ enemies: { aa } }) =>
    `Підтримка: супроводжують підрів або броню. Збивають БпЛА в межах ${within(aa.antiAir?.range ?? 0)} (${pct(aa.antiAir?.chance ?? 0)} за хід).`,
  ew: ({ enemies: { ew }, units: { fpv } }) =>
    `Підтримка: супроводжує підрів або броню. Глушить FPV у межах ${within(ew.jammer?.range ?? 0)} (шанс враження ${pct(fpv.jammedHitChance)}) і приховує ворогів поруч.`,
  scout: ({ enemies: { scout } }) =>
    `Пролітає над твоїми позиціями FPV, розвідкрилами та складом, виявляє СП у межах ${within(scout.revealer?.radius ?? 0)} і зникає. Шкоди не завдає.`,
  sapper: () =>
    'Мінує гекси, якими за останні 5 ходів їздили твої вантажівки (2 міни, по одній за хід), потім іде до складу.',
};

const rules: Readonly<Record<RuleTopic, (r: PlayerRules) => string>> = {
  strike: ({ units: { fpv } }) => {
    const sp = fpv.streakProtection;
    return `Позиція FPV дістає цілі в межах ${within(fpv.range)}. Шанс враження ${pct(fpv.hitChance)}, або ${pct(fpv.jammedHitChance)}, якщо поруч із ціллю видно РЕБ. Після ${afterMisses(sp.duds)} поспіль позиція отримує +${pct(sp.bonus)} до першого влучання. Один запуск за хід, кожен удар витрачає один дрон. Ліс, села й руїни захищають ціль. **Пошук**: дрон шукає прихованих ворогів на гексі та довкола нього й б’є по знайденому; один кидок, щоб знайти, другий, щоб влучити.`;
  },
  recon: ({ units: { recon } }) =>
    `БпЛА бачить на ${hexes(recon.loiterRadius)} навколо точки, не далі ${within(recon.uavRange)} від свого крила. Летить ${turns(recon.flightTurns)}, потім заряджається ${turns(recon.rechargeTurns)}. Місія це маршрут до ${upToPoints(recon.missionPoints)}: щоходу БпЛА перелітає до наступної. «Автозапуск» повторює місію після кожного заряджання, «Чекати наказу» (так починається кожна хвиля) лишає запуск тобі. При контакті «Стежити» веде БпЛА за одним ворогом, куди б той не йшов, поки його не знищать. Якщо ціль втрачено, БпЛА ще хід шукає її там, де бачив востаннє, потім повертається до місії. Також можна торкнутися будь-якого виявленого ворога й обрати крило, що стежитиме за ним. Замість втраченого БпЛА новий замовляється сам і зберігає це налаштування; після повернення за наказом наступний запуск чекає на тебе. Накази виконуються на початку ходу ворога, до вогню перехоплювачів: новий район видно з наступного ходу.`,
  outpost: ({ units: { outpost } }) =>
    `Помічає ворогів поруч (напевно, коли веде вогонь), а з меншим шансом і за 2 гекси; ліс закриває огляд. У режимі «Тільки розвідка» (типово) лишається прихованим, але нікого не зупиняє. Коли стріляє, зупиняє сусідніх ворогів і б’є (${pct(outpost.hitChance)}, по броні ${pct(outpost.armoredHitChance)}), але видає себе. Прихований СП може почати з раптової атаки (+${pct(outpost.surpriseBonus)}). ${outpost.maxHp} HP, відновлюється між хвилями.`,
  deploy: ({ units: { fpv } }) =>
    `Купуй і переміщуй юніти під час планування або хвилі. Накази виконуються з початком хвилі або з наступного ходу. Юніт згортається 1 хід, їде як вантажівка (рух ${fpv.travelMovePoints} за хід), потім окопується 1 хід. Поки не готовий, він нічого не робить, а в дорозі вразливий, як вантажівка.`,
  planning: () =>
    'Обери юніт і торкнись виділеного гекса. Ціна списується одразу; змінити гекс або скасувати можна безкоштовно до початку хвилі. Нові юніти виїжджають зі складу й окопуються один хід. Юніти, розміщені до 1-ї хвилі, починають Навченими, пізніші — Новачками.',
  waveOrders: () =>
    'Обери юніт і торкнись виділеного гекса. Ціна списується одразу; змінити гекс або скасувати можна безкоштовно до кінця ходу. Потім юніт виїжджає зі складу й окопується один хід. Він починає Новачком.',
  trucks: ({ logistics: l }) =>
    `Вантажівка везе ${crates(l.truckCapacity)} (по одному дрону, ${l.crateCost} постачання за ящик). Вільні вантажівки самі виїжджають наприкінці ходу: спершу до пріоритетних юнітів, потім до найпорожніших позицій FPV. Видимих ворогів вони об’їжджають; прихований ворог на шляху знищує вантажівку. Кнопка «Вантажівки» червона, коли їх немає, і помаранчева, коли юніти чекають на вільну.`,
  wave: ({ intel, ai }) =>
    `Розвідка оцінює розмір наступної хвилі та напрямки; один напрямок може бути хибним. Імовірний план показує, коли прийдуть мотопідри; він правильний у ${pct(1 - intel.falsePlanChance)} випадків. Вороги заходять із позначених країв карти й на великих картах рухаються маршем по ${hexes(ai.march.movePoints)} за хід, доки ти їх не помітиш або вони не підійдуть близько.`,
  mine: () =>
    'Її заклав сапер на гексі, яким їздили твої вантажівки. Виявлені міни вантажівки об’їжджають. Удар FPV знищує міну; після хвилі всі міни знімають.',
  warehouse: ({ economy: e }) =>
    `Тут зберігається постачання (щонайбільше ${e.supplyCap}) і стоять вантажівки. Склад витримує ${hits(e.warehouseHits)}: кожен ворожий юніт, що дійшов до нього, забирає одне.`,
};

const briefing = (r: PlayerRules): Briefing => ({
  ribbon: 'Нова кампанія',
  title: 'Захисти свою землю!',
  subtitle: 'Виявляй загрози. Бий здалеку. Бережи постачання.',
  ownTitle: 'Твої сили',
  own: [
    {
      kind: 'outpost',
      name: 'Спостережні Пункти',
      text: 'Помічають і зупиняють ворога. Приховані, поки не стріляють або їх не виявлять.',
    },
    { kind: 'recon', name: 'Розвідкрила', text: 'Їхні БпЛА бачать ворога в тумані війни.' },
    {
      kind: 'fpv',
      name: 'Дрони FPV',
      text: `Б’ють по виявлених цілях на відстані до ${within(r.units.fpv.range)}.`,
    },
    { kind: 'truck', name: 'Вантажівки', text: 'Возять дрони й нові БпЛА зі складу.' },
  ],
  enemyTitle: 'Головні вороги',
  enemies: [
    {
      kind: 'infantry',
      name: names.enemy.infantry,
      text: 'Крадуться через укриття до твоєї бази та дронів.',
    },
    {
      kind: 'raider',
      name: names.enemy.raider,
      text: 'Швидко полює на вантажівки, FPV та розвідкрила.',
    },
    {
      kind: 'armor',
      name: names.enemy.armor,
      text: `Міцна (${r.enemies.armor.maxHp} HP). Полює на виявлені СП.`,
    },
  ],
  strategyTitle: 'Стратегія',
  strategy: 'Шукай ворога БпЛА, тримай вузькі місця СП, бий FPV і бережи дороги вантажівок.',
  start: 'Розгорнути сили',
});

const howToPlay = (
  r: PlayerRules,
  totalWaves: number | null,
  kinds: ReadonlySet<EnemyKind>,
): HelpSection[] => {
  const e = r.economy;
  const income = e.restock
    ? `**+${e.incomePerTurn}** за хід. Відбита хвиля поповнює постачання й дрони та повертає втрачені БпЛА.`
    : e.incomePerTurn === e.waveBonus
      ? `**+${e.incomePerTurn}** за хід і за відбиту хвилю.`
      : `**+${e.incomePerTurn}** за хід, **+${e.waveBonus}** за відбиту хвилю.`;
  const mines = {
    term: 'Міни',
    text: 'Прихована міна знищує першу вантажівку на ній. Міни виявляють СП і БпЛА; удар FPV знищує міну (*Меню > Ризик мін*).',
  };
  return [
    {
      title: null,
      items: [
        {
          term: 'Мета',
          text: `${totalWaves === null ? 'Протриматися якнайдовше: хвилі постійно зростають.' : `Вистояти ${count(totalWaves, ['хвилю', 'хвилі', 'хвиль'])}.`} Склад витримує **${hits(e.warehouseHits)}**.`,
        },
        {
          term: 'Планування',
          text: 'Обери юніт, торкнись гекса. До **ПОЧАТИ ХВИЛЮ** можна безкоштовно переміщати й скасовувати.',
        },
        {
          term: 'Твій хід',
          text: 'Бий FPV, спрямовуй БпЛА, дозволяй СП вогонь, потім тисни **ЗАВЕРШИТИ ХІД**. **Автоудар** б’є всіма FPV, що дістають до ворога, і завершує хід.',
        },
        {
          term: 'Кінець хвилі',
          text: 'Коли бойових юнітів ворога не лишилося. Підтримка відступає сама.',
        },
        {
          term: 'Розгортання',
          text: `Купуй і переміщуй юніти під час планування або хвилі. Нові їдуть зі складу (рух ${r.units.fpv.travelMovePoints} за хід) і окопуються; перед переїздом юніт згортається. У дорозі юніти вразливі.`,
        },
        {
          term: 'Туман війни',
          text: `Видно лише в колі БпЛА або в межах ${within(r.sensors.groundRange)} від СП чи складу.`,
        },
        {
          term: 'Досвід',
          text: 'Юніти вчаться в бою: Новачок, Навчений, Ветеран, Еліта (шеврони на основі). Новачки частіше хиблять і гинуть; перший ранг приходить швидко.',
        },
        { term: 'Постачання', text: `${income} **Максимум ${e.supplyCap}** (решта згорає).` },
        {
          term: 'Шляхи',
          text: 'Зелені крапки = вантажівка доїде. Порожні помаранчеві з крапкою = шлях перекрито.',
        },
        ...(kinds.has('sapper') ? [mines] : []),
        {
          term: 'Пам’ять ворога',
          text: 'Вороги обходять гекси, де мали великі втрати, і шукають легкі цілі та слабкі місця оборони (*Меню > Пам’ять ворога*).',
        },
        {
          term: 'План атаки',
          text: 'Рейд: мотопідри першими. Штурм: усі разом. Прорив: мотопідри останніми. Розвідка називає ймовірний план, але може помилитися.',
        },
        {
          term: 'Марш',
          text: `На великих картах непомічені вороги рухаються по ${hexes(r.ai.march.movePoints)} за хід. Вони сповільнюються, щойно їх помічено, а також за ${hexes(r.ai.march.fromWarehouse)} від складу, за ${hexes(r.ai.march.fromUnits)} від твоїх юнітів або в колі БпЛА.`,
        },
      ],
    },
    {
      title: 'Позначки на карті',
      items: [
        {
          term: 'Синя основа',
          text: 'Твій юніт (сіра з годинником = розгортається, пунктир = заплановано, темна = тільки розвідка).',
        },
        { term: 'Червона основа', text: 'Ворог (пунктирний ромб = бачили востаннє).' },
        {
          term: 'Крапки, значки',
          text: 'Міцність або дрони · **Латунна зірка** = пріоритет · **!** = БпЛА в зоні перехоплення.',
        },
      ],
    },
    {
      title: 'Керування',
      items: [
        {
          term: 'Карта',
          text: 'Тягни, щоб рухати · Зводь пальці або крути колесо, щоб змінити масштаб · Значок карти: мінікарта й уся карта.',
        },
        {
          term: 'Клавіші',
          text: '`Enter` Кінець ходу/старт · `1–9` Ціль · `Space` Удар · `A` Автоудар · `Z` Крок назад · `T` Вантажівки · `U` Юніти · `L` Журнал · `M` Карта · `F` Уся карта · `Esc` Назад.',
        },
      ],
    },
  ];
};

const glossary: Texts['glossary'] = {
  own: {
    fpv: ({ units: { fpv } }) => {
      const sp = fpv.streakProtection;
      return `Б’є по будь-якій виявленій цілі в межах дальності. 1 дрон на удар. Після ${afterMisses(sp.duds)} поспіль отримує **+${pct(sp.bonus)} до шансу** до першого влучання. *Обшукати гекс*: дрон шукає прихованих ворогів і б’є. Знищується, якщо ворог дійде до неї.`;
    },
    recon: ({ units: { recon } }) =>
      `Запускає БпЛА, щоб бачити ворога. БпЛА летить за маршрутом (до ${upToPoints(recon.missionPoints)}) і затримується над ворогом, якщо не вибрано *Летіти далі*. *Летіти в точку* швидко змінює район. Замість втраченого БпЛА новий замовляється сам. Крило знищується, якщо ворог дійде до нього.`,
    outpost: ({ units: { outpost } }) =>
      `Перекриває шлях і зупиняє сусідніх ворогів. Починає прихованим у режимі *Тільки розвідка*: вимкни його, щоб стріляти й зупиняти, але СП видасть себе. Прихований СП має одну **раптову атаку** (+${pct(outpost.surpriseBonus)}). Переміщення знову його приховує. Відновлюється між хвилями.`,
    truck: () =>
      'Сама возить дрони й нові БпЛА (спершу за зіркою пріоритету, потім до найпорожніших FPV). Об’їжджає видимих ворогів, гине в засідці.',
    warehouse: ({ economy: e }) =>
      `Зберігає постачання, відправляє вантажівки й нові юніти. Бачить як СП, не стріляє. **${hits(e.warehouseHits)} = поразка.**`,
  },
  enemy: {
    infantry: (near) =>
      `Повільні. Через ліс і руїни обходять СП і йдуть до складу або до позицій FPV і розвідкрил поруч (у межах ${within(near)}).`,
    raider: (reach) =>
      `Швидкий. Оминає виявлені СП і полює на позиції FPV, розвідкрила та вантажівки в межах ${within(reach)}.`,
    armor: () =>
      'Міцна. Йде просто на виявлені СП. СП рідко влучає по ній. Ніколи не стоїть по дві на гексі.',
    aa: (range) =>
      `Супроводжують підрів або броню. Стріляють по БпЛА в межах ${within(range)}. Відступають, коли бойових юнітів не лишилося.`,
    ew: (range) =>
      `Супроводжує підрів або броню. Глушить FPV і приховує ворогів у межах ${within(range)}. Відступає, коли бойових юнітів не лишилося.`,
    scout: (radius) =>
      `Пролітає над твоєю базою, виявляє СП у межах ${within(radius)} і зникає. Не завдає шкоди; зупинити його може лише FPV.`,
    sapper: () => 'Повільний. Мінує гекси, якими їздили вантажівки, потім іде до складу.',
  },
  terrain: {
    field: 'Швидко перетнути, ніде сховатися.',
    forest: 'Найкраще приховує і трохи захищає. Сповільнює техніку й твої вантажівки.',
    ruins: 'Найкраще захищають і трохи приховують. Трохи сповільнюють техніку й твої вантажівки.',
    village: 'Найкраще захищає і трохи приховує.',
    ford: 'Єдиний наземний шлях через річку. Сповільнює всіх.',
    river: 'Непрохідна для наземних юнітів. Дрони й БпЛА перелітають.',
  },
  ranks: ({ ranks, thresholds: t, gain }) => {
    const takes = (rank: UnitRank): string =>
      `Від ${count(t.fpv[rank], ['бала', 'балів', 'балів'])} (FPV), ${t.recon[rank]} (крило), ${t.outpost[rank]} (СП).`;
    const effect = (rank: UnitRank): string => {
      const r = ranks[rank];
      const accident = r.accident > 0 ? `, аварія при посадці ${pct(r.accident)}` : '';
      return `Свої шанси ×${comma(r.own)}, шанс влучити в нього ×${comma(r.against)}${accident}.`;
    };
    return [
      {
        term: 'Досвід',
        text: `Юніти вчаться в бою й зберігають досвід, поки їх не знищать. FPV: ${gain.launchTurn} бал за хід із запуском, ${comma(gain.quietTurn)} за спокійний. Крило: ${gain.airTurn} за хід БпЛА в повітрі. СП: ${gain.watchTurn} за хід на позиції, ще ${gain.fight} за хід бою. Усі шанси тут вказано для Ветерана.`,
      },
      {
        term: names.rank.newbie,
        text: `Кожен юніт, куплений після початку 1-ї хвилі. ${effect('newbie')}`,
      },
      {
        term: names.rank.trained,
        text: `З цього рангу починають юніти, розміщені до 1-ї хвилі. ${effect('trained')} ${takes('trained')}`,
      },
      { term: names.rank.veteran, text: `Шанси, які вказано тут. ${takes('veteran')}` },
      { term: names.rank.elite, text: `${effect('elite')} ${takes('elite')}` },
    ];
  },
  infantryLikes: 'Улюблене місце підрів.',
  notes: (jammed: number, watched: number): HelpItem[] => [
    {
      term: 'Виявлення',
      text: 'Кидок кубика щоходу. Шанси вказано для підрів; мотопідр і броня галасливі, їх помітити легше. Склад і СП, який веде вогонь, завжди бачать ворогів поруч.',
    },
    {
      term: 'Захист',
      text: 'Зменшує шанс влучити в юніт на цьому гексі: і у ворожий, і у твій. Якщо шанс 40% або менший, то лише наполовину.',
    },
    { term: 'Ліс', text: 'Закриває для СП огляд гекса за ним.' },
    {
      term: 'Під наглядом',
      text: `За виявленим ворогом стежать: ризик його втратити у ${count(watched, ['раз', 'рази', 'разів'])} менший, поки його гекс у межах огляду БпЛА чи СП.`,
    },
    {
      term: names.enemy.ew,
      text: `Поруч із ним шанс виявлення падає до ${pct(jammed)} від звичайного.`,
    },
  ],
  fact: {
    cost: 'Ціна',
    reach: 'Дальність',
    hit: 'Влучання',
    hitJammed: (hit, jammed) => `${pct(hit)} (${pct(jammed)} під РЕБ)`,
    hitArmor: (hit, armor) => `${pct(hit)} (${pct(armor)} по броні)`,
    drones: 'Дрони',
    vision: 'Огляд',
    flies: 'Політ',
    recharge: 'Заряджання',
    turnsShort: turns,
    newUav: 'Новий БпЛА:',
    crates,
    hp: 'HP',
    surprise: 'Раптова атака',
    cargo: 'Вантаж',
    oneCrate: '1 ящик =',
    supply: (n) => `${n} постачання`,
    speed: 'Швидкість',
    max: 'Максимум',
    hits: 'Витримує',
    perTurn: (n) => `${n} за хід`,
    perWave: (n) => `${n} за хвилю`,
    moves: { foot: 'Пішки', vehicle: 'Техніка', air: 'У повітрі' },
    outpostDamage: 'Шкода СП:',
    againstUav: (chance, range) => `${pct(chance)} по БпЛА (${hexes(range)})`,
    jam: 'Глушіння',
    jamValue: (range, chance) => `${hexes(range)} (FPV ${pct(chance)})`,
    reveals: 'Виявляє СП',
    range: (n) => `(${hexes(n)})`,
    foot: 'Пішки:',
    vehicles: 'Техніка:',
    move: (n) => `рух ${comma(n)}`,
    uavSpots: 'БпЛА знаходить',
    outpostSpots: 'СП бачить',
    nearFar: (near, far) => `${pct(near)} (за 2 гекси ${pct(far)})`,
    droneFinds: 'Пошук FPV',
    search: (chance, marked) => `${pct(chance)} (по сліду ${pct(marked)})`,
    cover: 'Важче влучити',
    points: (cover) => `−${pct(cover)}`,
    noCrossing: 'Непрохідно',
    noBuilding: 'Без розміщення',
  },
};

/** `на захід` for the edge of the map something lies behind. */
const EDGE = { left: 'на заході', right: 'на сході', top: 'на півночі', bottom: 'на півдні' };

export const uk: Texts = {
  lang: 'uk',
  ownName: 'Українська',
  mapFont: '"Fira Sans Extra Condensed", "Arial Narrow", sans-serif',
  names,

  events,
  unknownEvent: (type) => `Невідоме повідомлення (${type}).`,
  spotted: (list) => `Виявлено: ${list}.`,
  lastFlight: (wing) => `${wing}: після цього ходу БпЛА повертається на заряджання`,
  resumed: 'Гру відновлено.',
  loadFailed: 'Не вдалося завантажити збережену гру.',
  welcome: (seed) => `Нова гра. Код карти ${seed}.`,
  welcomeTip:
    'Розстав перші юніти на карті й почни хвилю. Спробуй СП і позицію FPV на ймовірному напрямку, а позаду розвідкрило.',

  reject,
  rejectOther: 'Неможливо.',
  rejectWith: {
    strikeRange: (range) => `Задалеко для FPV (дальність ${hexes(range)}).`,
    uavRange: (range) => `Задалеко: БпЛА має кружляти в межах ${within(range)} від свого крила.`,
    missionRange: (range) => `Задалеко: точки місії мають бути в межах ${within(range)} від крила.`,
    unitCost: (cost) => `Бракує постачання (потрібно ${cost}).`,
    truckCost: (cost) => `Бракує постачання (вантажівка коштує ${cost}).`,
  },
  noStrike: {
    noSpots: 'Немає жодної позиції FPV.',
    onlyInWave: 'Удари можливі лише під час хвилі.',
    outOfRange: (range) => `Немає позиції FPV у межах ${within(range)}.`,
    all: (parts) => `Жодна позиція FPV зараз не може вдарити: ${parts.join(', ')}.`,
    part: (n, reason) => {
      if (reason === 'noDrones') return `без дронів ${n}`;
      if (reason === 'alreadyLaunched') return `уже запускали ${n}`;
      if (reason === 'outOfRange') return `задалеко ${n}`;
      if (reason === 'unitNotReady') return `не готові ${n}`;
      return `${reject[reason].replace(/\.$/, '').toLowerCase()} ${n}`;
    },
  },
  explain: {
    chooseTarget: 'Спершу обери ціль: торкнись тієї, де показано шанс враження.',
    nothingToUndo: 'Скасовувати нічого: удари, кінець ходу й початок хвилі не скасовуються.',
    noFreeHexBuild: 'Немає вільного гекса для розміщення.',
    noFreeHexMove: 'Немає вільного гекса для переміщення.',
    uavCantGo: 'Зараз БпЛА не можна відправити.',
  },

  alert: {
    lossesTitle: 'Втрати цього ходу',
    losses: (list) => `${list.join(', ')}.`,
    lostUav: (wing) => `${wing}: БпЛА (збито)`,
    crashedUav: (wing) => `${wing}: БпЛА (аварія при посадці)`,
    destroyed: (name) => `${name} (знищено)`,
    overrun: (name) => `${name} (знищено на позиції)`,
    ambushed: (name) => `${name} (засідка)`,
    mined: (name) => `${name} (міна)`,
    reorder: (wings) => `Наприкінці ходу буде замовлено новий БпЛА: ${wings.join(', ')}.`,
    waitsTitle: 'Новий БпЛА чекає на постачання',
    waits: (wing, cost) => `${wing}: поки що бракує постачання, потрібно ${cost}.`,
    waitsWhen: 'Вантажівка забере його, щойно постачання вистачить.',
    more: (n) => `ще сповіщень: ${n}`,
    ok: 'Гаразд',
  },
  auto: {
    start: (targets) => `Автоудар · ${targets}`,
    short: 'АВТО',
    tip: 'Позиції FPV б’ють по всіх виявлених ворогах у межах дальності, потім хід завершується (клавіша: A)',
    stop: 'Б’ємо · торкнись, щоб зупинити',
    threat: (enemies) =>
      `Наступним ходом до складу може дійти ворог (${enemies.join(', ')}). Хід ще твій.`,
  },
  install: {
    title: 'Встановити гру',
    sub: 'як застосунок, працює без інтернету',
    lines: [
      'Додай Kill Chain на головний екран: гра відкриватиметься як застосунок і працюватиме без інтернету.',
      'Це можна зробити й пізніше, у меню.',
    ],
    later: 'Не зараз',
    go: 'Встановити',
  },
  question: {
    yes: 'Так',
    no: 'Ні',
    endTurn: (spots): QuestionText => ({
      title: 'Ще є удари',
      lines: [`Ще можуть ударити по ворогу: ${spots.join(', ')}.`, 'Точно завершити хід?'],
    }),
    startWave: (supply): QuestionText => ({
      title: 'Є вільне постачання',
      lines: [`Ще маєш вільні ресурси: ${supply} постачання.`, 'Усе одно почати хвилю?'],
    }),
  },

  unitAbout,
  enemyAbout,
  unknownEnemy: 'Невідомий ворог.',
  enemyAttack: (chance, damage) =>
    `Влучає по СП поруч, який веде вогонь, із шансом ${pct(chance)}, шкода ${damage}.`,
  enemyTip: {
    scout:
      'Летить: перетинає річки й ліс, СП по ньому не стріляють, вантажівкам не заважає. Зупинити його до виявлення твоїх СП може лише удар FPV.',
    sapper: (range) =>
      `Його міни приховані, поки гекс не потрапить в огляд (точно поруч із СП, імовірно в межах ${within(range)} або під БпЛА). Вантажівка, що наїде на приховану міну, гине з вантажем.`,
  },
  enemyRole: {
    infantry: 'йдуть до складу',
    raider: 'полює на тили й вантажівки',
    armor: 'полює на виявлені СП',
    aa: 'збивають БпЛА поруч',
    ew: 'знижує шанс враження FPV поруч',
    scout: 'виявляє СП',
    sapper: 'мінує шляхи вантажівок',
  },
  mineAbout:
    'Її заклав сапер на гексі, яким їздили твої вантажівки. Тепер вони її об’їжджають. Удар FPV знищує міну; після хвилі всі міни знімають.',
  rules,
  briefing,
  howToPlay,
  glossary,

  streakBonus: (n, bonus) =>
    `${count(n, ['промах', 'промахи', 'промахів'])} поспіль: +${pct(bonus)} до першого влучання`,
  streakNext: (n, left, bonus) =>
    `${count(n, ['промах', 'промахи', 'промахів'])} поспіль: ще ${left} до +${pct(bonus)}`,
  recharge: (step, total, readyTurn) =>
    `Хід ${step} з ${total}${readyTurn === null ? '' : ` · готовий на ${readyTurn}-й хід`}`,
  truckStatus: {
    idle: 'Вільна, на складі',
    outbound: (dest, cargo, blocked) =>
      `Їде: ${dest ?? 'фронт'}${cargo > 0 ? `, ${crates(cargo)}` : ''}${blocked ? ' (немає безпечного шляху, чекає)' : ''}`,
    returning: (cargo) => `Повертається${cargo > 0 ? `, ${crates(cargo)}` : ''}`,
    unknown: 'Невідомо',
  },
  supplyStatus: {
    onTheWay: (truck) => `${truck} в дорозі`,
    reachable: 'вантажівка доїде',
    cut: 'шлях перекрито',
  },
  deployStatus: {
    placed: 'розміщення заплановано',
    returnOrdered: 'повернення заплановано',
    moveOrdered: 'переміщення заплановано',
    packingHome: 'згортається, щоб повернутися',
    packing: 'згортається',
    noRoute: 'немає безпечного шляху, чекає',
    goingHome: 'повертається на базу',
    travelling: 'в дорозі',
    diggingIn: 'окопується',
  },
  timing: {
    pack: 'згортання 1',
    travel: (n) => `дорога ${n}`,
    travelUnknown: 'дорога',
    noRoute: 'немає шляху',
    digIn: 'окопування 1',
    refund: (n) => `+${n} після прибуття`,
    free: 'безкоштовно',
    freeBack: (n) => `безкоштовно · +${n} назад`,
  },
  badge: {
    diggingIn: 'окопується',
    noRoute: 'немає шляху',
    home: (turn) => `на базі: хід ${turn}`,
    ready: (turn) => `готово: хід ${turn}`,
  },

  top: {
    wave: (n, total) => (total === null ? `Хв ${n}` : `Хв ${n}/${total}`),
    plan: 'ПЛАН',
    over: 'КІНЕЦЬ',
    turn: (n) => `Хід ${n}`,
    waveInfo: (n, total, turn, planning) =>
      `Хвиля ${n}${total === null ? '' : ` з ${total}`}, ${turn !== null ? `хід ${turn}` : planning ? 'планування' : 'кінець'}: про хвилю`,
    supply: (n, cap, income) => `Постачання ${n} з ${cap}, +${income} за хід`,
    supplyTip: (n, cap, income) => `Постачання ${n} з ${cap}; +${income} щоходу під час хвилі`,
    warehouse: (n, max) => `Склад: витримає ще ${n} з ${max} влучань`,
    minimap: 'Мінікарта',
    menu: 'Меню',
  },
  turnTag: {
    wave: (n) => `Хвиля ${n}`,
    turn: (n) => `Хід ${n}`,
  },
  aria: {
    map: 'Карта гри. Тягни, щоб рухати; зводь пальці або крути колесо, щоб змінити масштаб; торкнись гекса, щоб вибрати його. Подробиці з’являться на панелі.',
    feed: 'Останні події',
    minimap: 'Мінікарта: торкнись, щоб перейти',
    details: 'Подробиці',
    dock: 'Керування ходом',
    howItWorks: (title) => `${title}: як це працює`,
    howItWorksTip: 'Як це працює',
    ofMax: (n, max) => `${n} з ${max}`,
    key: (key) => `Клавіша: ${key}`,
    labelKey: (label, key) => `${label} (клавіша: ${key})`,
  },
  feed: {
    show: 'Показати стрічку подій',
    hide: 'Сховати стрічку подій',
    events: 'Події',
    unseen: (n) => `Події · нових ${n}`,
    open: 'Останні події: відкрити журнал',
  },
  minimap: {
    fit: 'Уся',
    zoomOut: 'Зменшити',
    zoomIn: 'Збільшити',
    close: 'Закрити мінікарту',
  },
  common: { back: 'Назад', close: 'Закрити', cancel: 'Скасувати', details: 'Докладніше' },

  dock: {
    startWave: (n) => `ПОЧАТИ ХВИЛЮ ${n}`,
    orders: (n) => `${count(n, ['наказ', 'накази', 'наказів'])} до виконання`,
    noOrders: 'наказів ще немає',
    endTurn: 'ЗАВЕРШИТИ ХІД',
    newGame: 'НОВА ГРА',
    trucks: 'Вантажівки',
    trucksTip: 'Вантажівки (клавіша: T)',
    trucksNone: 'Немає',
    trucksOrdered: 'Замовлено',
    trucksWaiting: (n) => `Чекають: ${n}`,
    trucksInfo: (idle, all, waiting, cut) =>
      `Вантажівки: вільних ${idle} з ${all}${waiting > 0 ? `; чекають на вільну вантажівку: ${waiting}` : ''}${cut ? '; до одного з юнітів шлях перекрито' : ''}`,
    units: 'Юніти',
    unitsTip: 'Купити юніти (клавіша: U)',
    unitsInfo: 'Купити юніти',
    undo: 'Назад',
    undoNothing:
      'Скасовувати нічого. Можна скасувати накази та інші дії без кидка кубика; удари, кінець ходу й початок хвилі не скасовуються.',
    uavWaits: (wing) => `${wing}: БпЛА чекає на запуск`,
    uavNoMission: (wing) => `${wing}: БпЛА без місії`,
    uavsWait: (n) => `${n} БпЛА чекають на тебе`,
  },
  mode: {
    move: (name) => `${name}: торкнись гекса`,
    moveSub: (wave) => (wave ? 'можна змінити до кінця ходу' : 'можна змінити до початку хвилі'),
    spot: 'Торкнись нової точки',
    within: (name, range) => `${name} · у межах ${within(range)}`,
    point: (n) => `Обери точку ${n}`,
    pointsFull: (max) => `Усі точки задано (${max})`,
    removePoint: (name) => `${name} · торкнись точки, щоб прибрати`,
    search: 'Торкнись гекса',
    searchSub: (name, range) => `${name} · у межах ${within(range)} · 1 дрон`,
    searchFind: (find) => `Виявлення ${find}`,
    searchHit: (hit) => `Шанс враження ${hit}`,
    searchArea: 'цей гекс і всі сусідні',
    searchGo: 'ПОШУК',
    undoNothing: 'Скасовувати ще нічого.',
    clear: 'Стерти',
    done: 'Готово',
  },

  wave: {
    aboutEnemies: (n) => `~${enemies(n)}`,
    aboutUnits: (n) => `~${enemyUnits(n)}`,
    likelyFrom: 'імовірні напрямки',
    sides: 'Імовірні напрямки',
    likelyPlan: 'Імовірний план:',
    planText: {
      raid: 'мотопідри йдуть першими',
      assault: 'усі йдуть разом',
      breakthrough: 'мотопідри йдуть останніми',
    },
    of: (n, total) => (total === null ? `Хвиля ${n}` : `Хвиля ${n} з ${total}`),
    intro: (n) => `Хвиля ${n}:`,
    cleared: (n) => `РАЙОН ЗАЧИЩЕНО · ХВИЛЯ\u00a0${n}`,
    rewards: 'Нагороди',
    reward: {
      supply: (n) => `+${n} постачання`,
      drones: (n, cost) => `поповнення: +${drones(n)}${cost > 0 ? ` (−${cost} постачання)` : ''}`,
      healed: (n) => `відновлено СП: ${n}`,
      trucks: (n) => `повернулися вантажівки: ${n}`,
      uavs: (n) => `готові БпЛА: ${n}`,
      newUavs: (n) => `нові БпЛА: ${n}`,
      repaired: 'Склад відремонтовано',
    },
    stats: (stopped, lost) => `Зупинено ворогів: ${stopped} · Твої втрати: ${lost}`,
    intel: (n) => `Розвідка: хвиля ${n}`,
    new: 'НОВЕ',
    known: 'Відомі:',
    plan: (n) => `Планувати хвилю ${n}`,
    planningOf: (total) => (total === null ? 'планування' : `з ${total} · планування`),
    turn: (n) => `хід ${n}`,
    over: 'гру завершено',
    info: 'Дані розвідки',
    from: (sides) => `Імовірні напрямки: ${sides.join(', ')} (сяйво на краю карти)`,
    kinds: 'Очікувані вороги',
    toArrive: (n, spotted) => `Ще прибуде: ${enemyUnits(n)} · зараз видно: ${spotted}`,
    planThis: 'Планувати хвилю',
  },
  briefingCard: {
    settings: 'Складність і карта',
    full: 'Повний інструктаж',
    fullSub: 'сили та стратегія',
    help: 'Як грати',
    helpSub: 'правила й довідник',
  },

  menu: {
    title: 'Меню',
    seed: 'Код карти',
    map: (size) => `карта ${size}`,
    newGame: 'Нова гра',
    newGameSub: 'складність і карта',
    help: 'Як грати',
    helpSub: 'правила й клавіші',
    glossary: 'Довідник',
    glossarySub: 'юніти й місцевість',
    briefing: 'Інструктаж',
    briefingSub: 'сили та стратегія',
    onMap: 'На карті',
    memory: 'Пам’ять ворога',
    memorySub: 'де вороги раніше мали втрати',
    sapperRisk: 'Ризик мін',
    sapperRiskSub: 'гекси, якими нещодавно їздили вантажівки',
    feed: 'Стрічка подій',
    feedSub: 'останні події вгорі ліворуч',
    settings: 'Налаштування',
    alerts: 'Пауза на сповіщеннях',
    alertsSub: 'про втрати й про новий БпЛА, що чекає на постачання',
    animations: 'Анімації',
    speed: { normal: 'Звичайні', fast: 'Швидкі', off: 'Без них' },
    reducedMotion: 'Зараз вимкнено: на пристрої ввімкнено зменшення руху.',
    readout: 'Показник швидкості',
    readoutSub: 'наскільки плавно працює карта на цьому пристрої',
    readoutLine: (s) =>
      `${s.fps} кадр/с · найгірше ${s.worstMs} мс · кадр ${s.drawMs} мс · плитки ${s.tiles}`,
    saved: 'Гра зберігається в цьому браузері.',
    language: 'Мова',
  },
  newGame: {
    title: 'Нова гра',
    frag: 'Складність і карта',
    mode: 'Складність',
    modeFacts: (e, waves) =>
      `Постачання ${e.startSupply}, +${e.incomePerTurn}/хід · склад: ${hits(e.warehouseHits)} · ${waves === null ? 'нескінченні хвилі' : count(waves, ['хвиля', 'хвилі', 'хвиль'])}`,
    modeText: {
      easy: 'Більше постачання, міцніший склад.',
      normal: 'Стандартна гра.',
      hard: 'Менше постачання, на 5 хвиль більше. З хвилі 5 броню супроводжують перехоплювачі або РЕБ. Після перемоги: «Виживання».',
      survival:
        'Хвилі постійно зростають. Кожна відбита поповнює постачання, дрони та втрачені БпЛА.',
    },
    size: 'Розмір карти, стовпці × рядки',
    custom: 'Своя',
    customSub: 'власний розмір',
    columns: 'Стовпці',
    rows: 'Рядки',
    note: 'Гру налаштовано для стандартної. На більших картах хвилі довші, а вантажівки їдуть далі.',
    start: (mode, size) => `ПОЧАТИ · ${mode} · ${size}`,
    endsCurrent: 'поточну гру буде завершено',
  },
  help: {
    title: 'Як грати',
    tabs: { rules: 'Правила', units: 'Твої юніти', enemies: 'Вороги', terrain: 'Місцевість' },
  },

  trucks: {
    title: 'Вантажівки',
    frag: (idle, all, max, onOrder) =>
      `вільних ${idle} з ${all} · до ${max}${onOrder > 0 ? ` · замовлено ${onOrder}` : ''}`,
    queue: 'Черга запитів',
    queueTip: 'зірка дає пріоритет',
    queueEmpty: 'Зараз жодному юніту не потрібне постачання.',
    none: 'Вантажівок немає: постачання не доставляється.',
    firstOrdered: 'Вантажівка прибуде наступного ходу.',
    short: (n, more) =>
      `${count(n, ['юніт чекає', 'юніти чекають', 'юнітів чекають'])}, вільної вантажівки немає.${more ? ' Ще одна допоможе.' : ''}`,
    buy: (n) => `Замовити вантажівку ${n}`,
    cost: (n, planning) =>
      `${n} постачання · ${planning ? 'готова одразу' : 'прибуде наступного ходу'}`,
    full: (n) => `Парк повний: вантажівок ${n}.`,
    hold: 'Пауза рейсів',
    holdOn: 'нових рейсів немає',
    holdOff: 'вантажівки їдуть самі',
    noRoute: 'шлях перекрито',
    onHold: 'рейси на паузі',
    nextFree: 'перша вільна',
    leavesAt: (truck, planning) => `${truck} · ${planning ? 'на старті хвилі' : 'цього ходу'}`,
    newUav: 'новий БпЛА',
    priority: 'Пріоритет постачання',
    priorityFor: (name) => `Пріоритет постачання: ${name}`,
    outbound: (truck, dest) => `${truck} > ${dest ?? 'фронт'}`,
    returning: (truck) => `${truck}: повертається`,
    idle: (truck) => `${truck}: вільна`,
    leavesFor: (name, planning) =>
      `${planning ? 'на старті хвилі' : 'наприкінці ходу'} виїде: ${name}`,
    waiting: 'чекає на складі',
    cargo: crates,
    cargoOf: (n, max) => `Ящиків: ${n} з ${max}`,
    recall: 'Повернути',
    all: 'Усі вантажівки',
    noSafeRoute: 'немає безпечного шляху · чекає',
    route: hexes,
    eta: (n, inTurns, outbound) =>
      `${hexes(n)} · ${outbound ? 'ще' : 'вдома через'} ${turns(inTurns)}`,
  },

  log: {
    title: 'Журнал',
    planning: (wave) => `Хвиля ${wave} · Планування`,
    turn: (wave, turn, enemy) =>
      `Хвиля ${wave} · Хід ${turn} · ${enemy ? 'Хід ворога' : 'Твій хід'}`,
    fragTurn: (turn) => `Хід ${turn} · спершу нові`,
    fragPlanning: (wave) => `Хвиля ${wave}, планування · спершу нові`,
    fragOver: 'Гру завершено · спершу нові',
    showAll: 'Показати все',
    showAllSub: 'також вантажівки, рухи й накази',
    empty: 'Важливого ще немає. «Показати все» відкриє кожен рядок.',
  },

  plan: {
    title: (wave) => `Накази, хвиля ${wave}`,
    info: 'Планування',
    orders: 'Накази',
    chip: (label, cost) => `${label}, ${cost} постачання`,
    ordered: (name, timing) => `${name}: заплановано · ${timing}`,
    returns: (name, timing) => `${name}: повернення на базу · ${timing}`,
    moves: (name, timing) => `${name}: переміщення · ${timing}`,
    tapFor: (kind) => `${names.unit[kind]}: торкнись виділеного гекса`,
    set: (n) => `${count(n, ['наказ', 'накази', 'наказів'])} · торкнись юніта, щоб змінити`,
    start: 'Обери юніт, потім виділений гекс',
    changeHex: 'Змінити гекс',
    changeDestination: 'Змінити місце',
    move: 'Перемістити',
    cancel: 'Скасувати наказ',
    return: 'Повернути на базу',
    ready: (terrain) => `готово · ${terrain}`,
    buyTitle: 'Купити юніти',
    buySub: 'виїдуть, коли завершиш хід',
    truckBack: (truck) => `${truck} поверне назад, коли юніт вирушить.`,
  },

  effect: {
    uav: (chance) => `Шанс виявлення крилом (${pct(chance)})`,
    cover: (points) => `Важче влучити (−${pct(points)})`,
    noCover: 'Немає захисту',
    coverOutposts: 'Захист діє лише для СП',
    blocksView: 'Закриває огляд із землі',
    viewBlocked: (n) => `Ліс закриває огляд (${hexes(n)})`,
    trucks: (cost) => `Сповільнює вантажівки (×${comma(cost)})`,
    vehicles: (cost) => `Сповільнює техніку (×${comma(cost)})`,
    everyone: (cost) => `Сповільнює всіх (×${comma(cost)})`,
    infantry: 'Зручно для інфільтрації',
    impassable: 'Наземні юніти не пройдуть',
    nothing: 'Місцевість не впливає',
  },

  target: {
    clearChance: (chance, terrain) => `шанс знищити ${pct(chance)} · ${terrain}`,
    ew: 'РЕБ',
    jammed: 'РЕБ поруч глушить удари',
    cover: (terrain, points) => `Захист: ${terrain.toLowerCase()}, шанс враження −${pct(points)}`,
    rank: (rank, points) => `${rank}: шанс враження ${points < 0 ? '−' : '+'}${Math.abs(points)}%`,
    inReach: 'Юніти, що дістають',
    launched: (name) => `${name}: цього ходу запуск уже був.`,
    strike: (chance) => `УДАР ${pct(chance)}`,
    attack: (chance) => `АТАКА ${pct(chance)}`,
    attackSub: (name) => `раптова атака · видасть ${name}`,
    strikeSub: (name, stock) => `${name} · витратить 1 дрон із ${stock}`,
    onlyOutpost: 'Готової позиції FPV поруч немає. Торкнись прихованого СП для раптової атаки.',
    none: 'Цього ходу більше немає позицій FPV, що дістають',
    pick: 'Торкнись позиції, щоб побачити її удар.',
    followWith: 'Стежити',
    used: (name) => `${name} · уже`,
    surprise: 'раптова',
    hitChance: (name, chance, jammed, chosen) =>
      `${name}: шанс враження ${chance}${jammed ? ', під РЕБ' : ''}${chosen ? ' (вибрано)' : ''}`,
  },
  fpv: {
    targets: (n) => `Цілі в межах дальності · ${n}`,
    notReady: 'Не готово: зможе бити, коли прибуде й окопається.',
    empty: 'Дрони закінчилися: потрібна вантажівка.',
    launched: 'Цього ходу запуск уже був.',
    noTarget: 'Немає виявлених ворогів чи мін у межах дальності.',
    search: 'Обшукати гекс',
    searchSub: 'знайти й ударити · 1 дрон',
    supply: (have, max, status) => `Дрони ${have}/${max} · ${status}`,
    frag: (stock, max, terrain) => `Дрони ${stock}/${max} · ${terrain}`,
    queue: (place) => `${place}-й у черзі вантажівок`,
    queueNone: 'вантажівки їдуть сюди спершу',
  },
  recon: {
    itsArea: 'свій район',
    point: (n, total) => `точка ${n} з ${total}`,
    waveStart: 'Старт хвилі',
    nextTurn: 'Наступний хід',
    launchOrdered: 'Запуск заплановано',
    spotOrdered: 'Нову точку задано',
    recallOrdered: 'Повернення заплановано',
    toRecharge: 'Летить заряджатися',
    lastTurn: 'Останній хід',
    launchesTo: (point) => `Запуск: ${point}`,
    ready: 'БпЛА готовий',
    waits: 'Чекає твого наказу',
    fliesTo: (point) => `Летить: ${point}`,
    staysPoint: 'Лишається на точці',
    follows: (enemy) => `Стежить: ${enemy}`,
    searches: (enemy) => `Шукає: ${enemy}`,
    targetLost: 'Ціль втрачено',
    followOrdered: (enemy) => `Стежитиме: ${enemy}`,
    paused: 'Пауза',
    staysSpot: 'Лишається на місці',
    noMission: 'Без місії',
    inAir: 'БпЛА в повітрі',
    recharging: 'БпЛА заряджається',
    down: 'БпЛА втрачено',
    waitsSupply: 'Чекає постачання',
    ordered: 'Новий замовлено',
    hintPoints: 'Обери точки на карті: БпЛА облітає їх по черзі, по ходу на кожну.',
    hintAuto: 'Злетить, щойно крило буде готове.',
    hintWait: 'Чекатиме твого наказу, коли крило буде готове.',
    skipped: (out, total) => `Поза дальністю ${out} з ${upToPoints(total)}: БпЛА їх пропустить`,
    dangerNow: (chance) => `БпЛА в небезпеці: зона перехоплення · ${pct(chance)} за хід`,
    dangerNext: (chance) => `Небезпека: далі зона перехоплення · ${pct(chance)} за хід`,
    turnsLeft: (n, total) => `Лишилося ${n} з ${count(total, ['ходу', 'ходів', 'ходів'])}`,
    recallReady: (n) => `Якщо повернути: готовий через ${turns(n)}`,
    launch: 'Запустити місію',
    resume: 'Продовжити місію',
    stopFollow: 'Припинити стеження',
    stay: 'Лишитися тут',
    cancel: 'Скасувати наказ',
    goTo: 'Летіти в точку',
    edit: 'Змінити місію',
    plan: 'Спланувати місію',
    recall: 'Повернути',
    recallSaves: (n) => `економить ${turns(n)}`,
    onContact: 'При контакті',
    follow: 'Стежити',
    through: 'Летіти далі',
    whenReady: 'Коли готовий',
    auto: 'Автозапуск',
    wait: 'Чекати наказу',
    ifLost: (cost) => `Якщо БпЛА втрачено, новий замовиться сам · ${cost} постачання`,
    newWaits: (cost) => `Новий БпЛА чекає, поки вистачить постачання (потрібно ${cost}).`,
    newOnTruck: 'Новий БпЛА привезе вантажівка.',
    newOrdered: (planning, cost) =>
      `Новий БпЛА буде замовлено ${planning ? 'на старті хвилі' : 'наприкінці ходу'} · ${cost} постачання.`,
  },
  rank: {
    progress: (xp, need, next) => `${xp}/${need} · далі ${next}`,
    top: 'найвищий ранг',
    fpv: (own, base) => `Шанс враження в полі ${pct(own)} (Ветеран ${pct(base)})`,
    recon: (own, base) => `Шанс виявлення в полі ${pct(own)} (Ветеран ${pct(base)})`,
    accident: (chance) => `аварія при посадці ${pct(chance)}`,
    gains: {
      fpv: ({ gain, thresholds: t }) =>
        `**Досвід:** ${gain.launchTurn} за хід із запуском, влучним чи ні, ${comma(gain.quietTurn)} за спокійний хід на позиції. Шанси вище вказано для Ветерана (досвід ${t.fpv.veteran}).`,
      recon: ({ gain, thresholds: t }) =>
        `**Досвід:** ${gain.airTurn} за кожен хід БпЛА у повітрі. Поки крило не Ветеран (досвід ${t.recon.veteran}), БпЛА може розбитися при посадці.`,
      outpost: ({ gain, thresholds: t }) =>
        `**Досвід:** ${gain.watchTurn} за кожен хід на позиції, ще ${gain.fight} за хід бою. Шанси вище вказано для Ветерана (досвід ${t.outpost.veteran}).`,
    },
    outpost: (own, risk, base, baseRisk) =>
      `У полі: влучає ${pct(own)}, по ньому ${pct(risk)} (Ветеран ${pct(base)} і ${pct(baseRisk)})`,
  },
  outpost: {
    holdFire: 'Тільки розвідка',
    holdRevealed: 'недоступно, поки СП виявлено · перемісти його, щоб приховати',
    holdOn: 'прихований, лише стежить · нікого не зупиняє',
    holdOff: 'зупиняє й обстрілює ворогів поруч · видає себе',
    revealed: 'виявлено',
    hidden: 'приховано',
    notReady: 'Не готово: стежитиме й стрілятиме, коли прибуде й окопається.',
    isRevealed: 'Ворог знає про цей СП',
    surprise: 'Раптова атака · видасть СП',
  },
  warehouse: {
    frag: (n, max, income) => `витримає ще ${n} з ${max} · +${income} за хід`,
    supply: (n, cap, bonus) =>
      `Постачання ${n}/${cap} · ${bonus === null ? 'поповнюється після кожної хвилі' : `+${bonus} за відбиту хвилю`}`,
    trucks: (idle, all) => `Вантажівки: вільних ${idle} з ${all}`,
  },
  hex: {
    search: (name) => `Пошук · ${name}`,
    seenHere: (enemy) => `тут бачили: ${enemy}`,
    byUav: 'Під наглядом БпЛА',
    byGround: 'Видно із землі',
    bySearch: 'Цього ходу тут шукав дрон FPV',
    unseen: 'Не видно',
    memory: (danger) => `Пам’ять ворога ${danger}: наступні хвилі обходитимуть`,
    sapperRisk: 'Ризик мін: тут нещодавно їздили вантажівки',
    lastSeen: (enemy, age) => `Бачили востаннє: ${enemy}, ${turns(age)} тому`,
    buildable: 'Можна розмістити юніт',
    notBuildable: 'Не можна розмістити юніт',
  },

  map: {
    lastTurn: 'останній хід',
    turnsLeft: (n) => `ще ${turns(n)}`,
    terrainDetails: (text) => `${text}: докладніше про місцевість`,
    watchers: 'БпЛА, що стежать за цим гексом',
    offScreen: (n, side) =>
      `Поза екраном ${EDGE[side]}: ${enemyUnits(n)}. Показати ${n === 1 ? 'його' : 'найближчий'}`,
    warehouseOff: (side) => `Склад поза екраном ${EDGE[side]}: показати`,
    tag: {
      aa: (range) => `ЗОНА ПЕРЕХОПЛЕННЯ · ${range}`,
      ew: (range) => `ЗОНА РЕБ · ${range}`,
      lastTurn: 'ОСТАННІЙ ХІД',
      follows: (enemy) => `СТЕЖИТЬ: ${enemy.toUpperCase()}`,
      targetLost: 'ЦІЛЬ ВТРАЧЕНО',
      waveStart: 'СТАРТ ХВИЛІ',
      nextTurn: 'НАСТУПНИЙ ХІД',
      recall: 'ПОВЕРНЕННЯ · НАСТУПНИЙ ХІД',
    },
    fx: {
      kill: 'ЗНИЩЕНО',
      hit: 'ВЛУЧАННЯ',
      miss: 'ПРОМАХ',
      lost: 'ВТРАЧЕНО',
      contact: 'КОНТАКТ',
      uavDown: 'БпЛА ЗБИТО',
      uavLost: 'БпЛА ВТРАЧЕНО',
      targetLost: 'ЦІЛЬ ВТРАЧЕНО',
      warehouseHit: 'УДАР ПО СКЛАДУ',
      ambush: 'ЗАСІДКА',
      cleared: 'МІНУ ЗНИЩЕНО',
      mined: 'ПІДРИВ',
      scouted: 'ВИЯВЛЕНО',
      found: 'ЗНАЙДЕНО',
      nothing: 'ПУСТО',
      delivered: 'ДОСТАВЛЕНО',
    },
  },

  over: {
    won: 'Землю захищено',
    lost: 'Склад втрачено',
    wonText: (waves, kills) => `Відбито всі хвилі (${waves}). Знищено: ${enemyUnits(kills)}.`,
    lostText: (wave, waves, kills) =>
      `Оборона трималася до хвилі ${wave}${waves === null ? '' : ` з ${waves}`}. Знищено: ${enemyUnits(kills)}.`,
    goOn: 'Продовжити у «Виживанні»?',
    goOnText: (wave) =>
      `Починаючи з хвилі ${wave}, ворогів щоразу більшає. Склад відремонтують, а кожна відбита хвиля поповнить постачання й дрони та поверне втрачені БпЛА.`,
    goOnYes: 'Продовжити',
    kills: 'Знищено ворожих юнітів',
    strikes: 'Удари FPV',
    strikesValue: (n, missed) => `${n} (промахів ${missed})`,
    delivered: 'Доставлено дронів',
    unitsLost: 'Втрачено юнітів',
    trucksLost: 'Втрачено вантажівок',
    wasted: 'Постачання згоріло понад ліміт',
    log: 'Журнал',
    newGame: 'Нова гра',
  },
};
