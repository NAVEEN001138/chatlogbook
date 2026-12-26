import { stripVTControlCharacters } from 'node:util';
import { formatLocal } from '../dates.js';
import type { Chat } from '../model.js';
import type { Redactor } from '../redact/redactor.js';
import { marker } from '../redact/rule.js';

/** What a list of chats shows. It holds no messages, so thousands of chats stay small. */
export interface ChatRow {
  id: string;
  date: string;
  time: number;
  tool: string;
  prompts: number;
  title: string;
  folder: string;
}

const MAX_TITLE = 48;
const MAX_FOLDER = 36;

/** One line without control characters: a chat must not be able to steer the terminal. */
const oneLine = (text: string): string =>
  stripVTControlCharacters(text)
    // eslint-disable-next-line no-control-regex -- removing them is the point
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069]+/g, ' ')
    .trim();

function shorten(text: string, length: number, keep: 'start' | 'end'): string {
  const characters = Array.from(text);
  if (characters.length <= length) return text;
  return keep === 'start'
    ? `${characters.slice(0, length - 3).join('')}...`
    : `...${characters.slice(3 - length).join('')}`;
}

export function toRow(chat: Chat, redactor: Redactor): ChatRow {
  const [first] = chat.exchanges;
  const folder = redactor.redact(chat.folders[0] ?? '').text.replace(marker('home folder'), '~');
  return {
    id: chat.id,
    date: formatLocal(first?.at ?? null),
    time: first?.at?.getTime() ?? 0,
    tool: chat.tool,
    prompts: chat.exchanges.length,
    title: shorten(oneLine(redactor.redact(chat.title).text), MAX_TITLE, 'start'),
    folder: shorten(oneLine(folder), MAX_FOLDER, 'end'),
  };
}

export function formatTable(rows: readonly ChatRow[], isNumbered = false): string[] {
  const headers = ['ID', 'Date', 'Tool', 'Prompts', 'First words or title', 'Folder'];
  const cells = rows.map((row, index) => {
    const values = [row.id, row.date, row.tool, String(row.prompts), row.title, row.folder || '-'];
    return isNumbered ? [String(index + 1), ...values] : values;
  });
  const table = [isNumbered ? ['No.', ...headers] : headers, ...cells];
  const widths = (table[0] ?? []).map((_, column) =>
    Math.max(...table.map((row) => row[column]?.length ?? 0)),
  );
  return table.map((row) =>
    row
      .map((cell, column) => cell.padEnd(widths[column] ?? 0))
      .join('  ')
      .trimEnd(),
  );
}
