/**
 * Shapes shared by the text files (`en.ts`, `uk.ts`) and the code that uses
 * them.
 *
 * @module
 */
import type { EventOfType, GameEventType } from '../../core/index.ts';

/** Names the log lines need; build one with `textContext` (`text.ts`). */
export interface TextContext {
  /** Display name of a unit by id, e.g. "FPV 4". */
  unit(id: number): string;
  /** Display name of a truck by id, e.g. "Truck 2". */
  truck(id: number): string;
  /** Display name of an enemy kind, e.g. "Infantry"; unknown kinds fall back to the id. */
  enemy(kind: string): string;
  /** Display name of a unit kind, e.g. "Recon wing". */
  unitKind(kind: string): string;
  /** Drones per crate, to turn delivered crates into drones. */
  readonly dronesPerCrate: number;
  /** The game is in planning (UAV orders then fly when the wave starts). */
  readonly planning: boolean;
}

/** Events with no log line in any case: the map or the top bar shows them. */
export type SilentEvent = 'unitMoved' | 'enemySpawned' | 'enemyMoved' | 'income' | 'truckMoved';

/** Events that can have a log line. */
export type LoggedEvent = Exclude<GameEventType, SilentEvent>;

/** The log line of every event that can have one. */
export type EventTexts = {
  readonly [K in LoggedEvent]: (e: EventOfType<K>, c: TextContext) => string;
};

/** One entry of the briefing: the kind it describes, its heading and what it does. */
export interface BriefingEntry {
  readonly kind: 'outpost' | 'recon' | 'fpv' | 'truck' | 'infantry' | 'raider' | 'armor';
  readonly name: string;
  readonly text: string;
}

/** The texts of the briefing a new game opens with (DESIGN.md 6.16). */
export interface Briefing {
  readonly ribbon: string;
  readonly title: string;
  readonly subtitle: string;
  readonly ownTitle: string;
  readonly own: readonly BriefingEntry[];
  readonly enemyTitle: string;
  readonly enemies: readonly BriefingEntry[];
  readonly strategyTitle: string;
  readonly strategy: string;
  readonly start: string;
}

/**
 * One line of the Rules tab. Texts of How to play carry light markup, drawn by
 * `rich` in `ui/widgets.ts`: **strong**, *the name of a control*, `key`.
 */
export interface HelpItem {
  readonly term: string;
  readonly text: string;
}

/** A part of the Rules tab; the first has no heading. */
export interface HelpSection {
  readonly title: string | null;
  readonly items: readonly HelpItem[];
}

/** A question with Yes and No (DESIGN.md 6.19). */
export interface QuestionText {
  readonly title: string;
  readonly lines: readonly string[];
}

/** Topics of the (i) popovers. */
export type RuleTopic =
  | 'strike'
  | 'recon'
  | 'outpost'
  | 'deploy'
  | 'planning'
  | 'waveOrders'
  | 'trucks'
  | 'wave'
  | 'mine'
  | 'warehouse';
