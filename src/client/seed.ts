/**
 * Seeds for new games. Only the client may use ambient randomness: the engine
 * stays pure and takes the seed as input (DESIGN.md section 4).
 *
 * @module
 */

/** Letters and digits without look-alikes (no i, l, o, 0, 1). */
export const SEED_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Fills a byte array with random values (defaults to `crypto.getRandomValues`). */
export type RandomBytes = (bytes: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>;

const cryptoBytes: RandomBytes = (bytes) => globalThis.crypto.getRandomValues(bytes);

/** A fresh readable seed such as `"k7fq-9xdm"`. */
export function randomSeed(random: RandomBytes = cryptoBytes): string {
  const bytes = random(new Uint8Array(8));
  let out = '';
  for (let i = 0; i < 8; i++) {
    if (i === 4) out += '-';
    out += SEED_ALPHABET.charAt((bytes[i] ?? 0) % SEED_ALPHABET.length);
  }
  return out;
}

/**
 * The `seed` query parameter of a URL search string, trimmed and limited to
 * 64 characters, or `null` if absent or empty.
 */
export function seedFromSearch(search: string): string | null {
  const raw = new URLSearchParams(search).get('seed');
  const seed = raw?.trim().slice(0, 64) ?? '';
  return seed === '' ? null : seed;
}
