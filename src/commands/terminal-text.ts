import { stripVTControlCharacters } from 'node:util';

/** One line without control characters: a chat must not be able to steer the terminal. */
export const oneLine = (text: string): string =>
  stripVTControlCharacters(text)
    // eslint-disable-next-line no-control-regex -- removing them is the point
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069]+/g, ' ')
    .trim();

export function shorten(text: string, length: number, keep: 'start' | 'end' = 'start'): string {
  // Cutting first keeps this fast for an answer of many pages.
  const near = keep === 'start' ? text.slice(0, length * 2 + 2) : text.slice(-length * 2 - 2);
  const characters = Array.from(near);
  if (characters.length <= length) return text;
  return keep === 'start'
    ? `${characters.slice(0, length - 3).join('')}...`
    : `...${characters.slice(3 - length).join('')}`;
}
