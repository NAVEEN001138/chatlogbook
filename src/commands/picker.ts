import { createInterface } from 'node:readline';
import { UserError } from '../errors.js';
import { formatTable, type ChatRow } from './chat-table.js';
import { print, type Context } from './context.js';

/** Reads `1,3-5` as positions in a list of `count` items. Returns null when it makes no sense. */
export function parseSelection(answer: string, count: number): number[] | null {
  const chosen = new Set<number>();
  for (const part of answer.split(/[\s,]+/).filter(Boolean)) {
    const match = /^(\d{1,6})(?:-(\d{1,6}))?$/.exec(part);
    const first = Number(match?.[1]);
    const last = Number(match?.[2] ?? match?.[1]);
    if (!match || first < 1 || last > count || first > last) return null;
    for (let number = first; number <= last; number++) chosen.add(number);
  }
  return chosen.size > 0 ? [...chosen].sort((a, b) => a - b) : null;
}

const QUESTION = '\nWhich chats belong to this assignment? Numbers such as 1,3-5 (empty to stop): ';

/** Lets the student choose chats by number. Returns the ids of the chosen chats. */
export async function pickChats(rows: readonly ChatRow[], context: Context): Promise<string[]> {
  for (const line of formatTable(rows, true)) print(context, line);
  const terminal = createInterface({ input: context.stdin });
  context.stdout.write(QUESTION);
  // The loop also ends when the input is closed (Ctrl+D), which means "stop".
  for await (const answer of terminal) {
    if (answer.trim() === '') break;
    const numbers = parseSelection(answer, rows.length);
    if (numbers) return numbers.flatMap((number) => rows[number - 1]?.id ?? []);
    print(context, `Please use numbers from 1 to ${rows.length}.`);
    context.stdout.write(QUESTION);
  }
  throw new UserError('Nothing chosen. No file was written.');
}
