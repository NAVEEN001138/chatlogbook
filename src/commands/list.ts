import { plural } from '../plural.js';
import { Redactor } from '../redact/redactor.js';
import { formatTable, toRow, type ChatRow } from './chat-table.js';
import { print, type Context } from './context.js';
import { readArguments, readSearch, SEARCH_OPTIONS } from './options.js';
import { scan } from './scan.js';

export const LIST_HELP = `Usage: chatlogbook list [filters]

Shows the chats found on this computer. Nothing is written.

Filters:
  --project <folder>        Chats that worked in this folder or below it
  --from <YYYY-MM-DD>       Prompts from this day on
  --to <YYYY-MM-DD>         Prompts up to and including this day
  --source <name>           claude-code, codex or chatgpt (repeat or separate with commas)
  --export <file>           ChatGPT export: the zip file, its folder, or conversations.json
  --data <source>=<folder>  Read a tool's history from another folder`;

export async function list(args: string[], context: Context): Promise<number> {
  const { values } = readArguments('list', args, SEARCH_OPTIONS);
  const search = readSearch(values, context);
  const redactor = new Redactor({ ...context, words: [] });
  const rows: ChatRow[] = [];
  await scan(context, search, (chat) => rows.push(toRow(chat, redactor)));

  if (rows.length === 0) {
    print(context, 'No chats found. Try fewer filters, or see: chatlogbook list --help');
    return 0;
  }
  rows.sort((a, b) => a.time - b.time);
  for (const line of formatTable(rows)) print(context, line);
  const prompts = rows.reduce((sum, row) => sum + row.prompts, 0);
  print(context, `\n${plural(rows.length, 'chat')} with ${plural(prompts, 'prompt')}.`);
  return 0;
}
