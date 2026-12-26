import { UserError } from './errors.js';

const pad = (n: number): string => String(n).padStart(2, '0');

/** `2026-12-27 14:05` in the computer's own time zone, or an empty string. */
export function formatLocal(date: Date | null): string {
  if (!date) return '';
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Reads `YYYY-MM-DD` as the first or the last millisecond of that local day.
 * `option` names the command line option in the error message.
 */
export function parseDay(text: string, edge: 'start' | 'end', option: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const [year, month, day] = [Number(match?.[1]), Number(match?.[2]), Number(match?.[3])];
  const date =
    edge === 'start'
      ? new Date(year, month - 1, day)
      : new Date(year, month - 1, day, 23, 59, 59, 999);
  // new Date() turns 31 February into March, so check that the day survived.
  if (!match || date.getMonth() !== month - 1 || date.getDate() !== day) {
    throw new UserError(`${option} needs a real date written as YYYY-MM-DD, but got "${text}".`);
  }
  return date;
}
