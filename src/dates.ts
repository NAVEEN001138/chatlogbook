import { UserError } from './errors.js';

/** The name of this computer's time zone, such as `Europe/Amsterdam`. */
export const localTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

const formatters = new Map<string, Intl.DateTimeFormat>();

/** `2026-12-27 14:05` in the given time zone, or an empty string. */
export function formatTime(date: Date | null, timeZone = localTimeZone()): string {
  if (!date) return '';
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    // Swedish writes dates in this order.
    formatter = new Intl.DateTimeFormat('sv-SE', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter.format(date);
}

export function isTimeZone(name: string): boolean {
  try {
    Intl.DateTimeFormat('en', { timeZone: name });
    return name !== '';
  } catch {
    return false;
  }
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
