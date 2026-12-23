/**
 * Small helpers of the text files. {@link pct}, {@link capitalize} and
 * {@link sizeText} work in every language; {@link plural}, {@link inSentence}
 * and {@link article} are English grammar and used by `en.ts` only.
 *
 * @module
 */
import type { CustomMapSize } from '../../core/index.ts';

/** A probability as a whole percentage, e.g. `0.75` -> `"75%"`. */
export function pct(p: number): string {
  return `${Math.round(p * 100)}%`;
}

/** Capitalises the first letter. */
export function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** A map size in hexes, e.g. `11 × 15`. */
export function sizeText(size: CustomMapSize): string {
  return `${size.width} × ${size.height}`;
}

/** English: `"1 turn"`, `"3 turns"`. */
export function plural(n: number, word: string, many = `${word}s`): string {
  return `${n} ${n === 1 ? word : many}`;
}

/**
 * English: lower-cases a display name for use inside a sentence, keeping
 * acronyms: "Infantry" -> "infantry", "AA team" -> "AA team".
 */
export function inSentence(name: string): string {
  const second = name.charAt(1);
  if (second !== '' && second === second.toUpperCase() && second !== second.toLowerCase()) {
    return name;
  }
  return name.charAt(0).toLowerCase() + name.slice(1);
}

/** English: "a raider", "an AA team". */
export function article(noun: string): string {
  return /^[aeiou]/i.test(noun) ? `an ${noun}` : `a ${noun}`;
}
