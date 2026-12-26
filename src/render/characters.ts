/**
 * Characters that show nothing themselves but change what a reader sees: control characters, and
 * the marks that override or isolate the direction of text. With them a log could show something
 * else than what it contains, and Word refuses a file with control characters.
 *
 * Tabs and line breaks stay. So do the joiners in emoji and Indic or Persian words (U+200C and
 * U+200D) and the plain direction marks of Arabic and Hebrew (U+200E, U+200F, U+061C).
 */
const HIDDEN_CHARACTER =
  // eslint-disable-next-line no-control-regex -- these characters are the point
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069\uFFFE\uFFFF]/g;

/** Replaces each such character by its number, for example `[U+202E]`. */
export function showHiddenCharacters(text: string): string {
  return text
    .toWellFormed()
    .replace(
      HIDDEN_CHARACTER,
      (character) => `[U+${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}]`,
    );
}
