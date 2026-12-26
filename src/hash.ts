import { createHash } from 'node:crypto';

/** The first `length` hex characters of a SHA-256 over the parts. */
export function shortHash(length: number, ...parts: string[]): string {
  // A NUL between parts keeps ("ab", "c") and ("a", "bc") apart.
  return createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, length);
}
