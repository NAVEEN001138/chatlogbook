import { UserError } from './errors.js';

/** Turns `line 12, column 5` out of the position in a JSON error, where Node gives one. */
function explainJsonError(text: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const position = /position (\d+)/.exec(message)?.[1];
  if (position === undefined || /line \d+/.test(message)) return message;
  const before = text.slice(0, Number(position)).split('\n');
  return `${message} (line ${before.length}, column ${(before.at(-1)?.length ?? 0) + 1})`;
}

/**
 * Parses a file the student may have edited by hand, as JSON with a name for error messages.
 * A byte order mark, which some Windows editors add, is allowed.
 */
export function parseEditedJson(text: string, file: string): unknown {
  const clean = text.replace(/^\uFEFF/, '');
  try {
    return JSON.parse(clean);
  } catch (error) {
    throw new UserError(
      `${file} is not valid JSON: ${explainJsonError(clean, error)}. ` +
        'A missing quotation mark or comma near that place is the usual cause.',
    );
  }
}
