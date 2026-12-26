import { copyFile } from 'node:fs/promises';
import path from 'node:path';
import { serializeDraft, type Draft } from '../draft/draft.js';
import { mergeIntoDraft, type FoundChat, type MergeSummary } from '../draft/merge.js';
import { UserError } from '../errors.js';
import { exists, writeFileSafely } from '../io/files.js';
import { addCounts, type Chat } from '../model.js';
import { plural } from '../plural.js';
import { isEverydayWord } from '../redact/personal.js';
import { Redactor } from '../redact/redactor.js';
import { HIDDEN_KINDS, type HiddenCounts } from '../redact/rule.js';
import { aboutKeys, studentFields } from '../template/template.js';
import { toRow, type ChatRow } from './chat-table.js';
import { print, warn, type Context } from './context.js';
import { DEFAULT_DRAFT, loadTemplate, readDraft, readWords, templateReference } from './files.js';
import { readArguments, readSearch, SEARCH_OPTIONS, type Search } from './options.js';
import { pickChats } from './picker.js';
import { scan } from './scan.js';

export const COLLECT_HELP = `Usage: chatlogbook collect [chat ids] [filters] [options]

Copies the chats you choose into a draft file that you can edit. Without ids it shows a list to
choose from. Run it again to add more: everything you wrote stays.

Options:
  --all                     Take every chat that matches the filters
  --out <file>              Draft file (default: ${DEFAULT_DRAFT})
  --template <name|file>    general, utrecht-style, maastricht-style, or a course template file
  --hide <words>            Also hide this word or phrase (can be repeated)
  --hide-file <file>        Also hide the words in this file, one per line
  --forget-own-words        Collect again without the --hide words used before
  --no-redact               Do not hide anything. The log will say so

Filters: --project, --from, --to, --source, --export, --data (see: chatlogbook list --help)`;

const OPTIONS = {
  ...SEARCH_OPTIONS,
  all: { type: 'boolean' },
  out: { type: 'string' },
  template: { type: 'string' },
  hide: { type: 'string', multiple: true },
  'hide-file': { type: 'string' },
  'forget-own-words': { type: 'boolean' },
  'no-redact': { type: 'boolean' },
} as const;

interface Selection {
  found: FoundChat[];
  selected: Chat[];
  searches: Draft['searches'];
}

const toFound = ({ id, tool, omitted }: Chat): FoundChat => ({ id, tool, omitted });

/** Finds the chat each typed id stands for. The start of an id is enough when it is unique. */
function resolveIds(typed: readonly string[], known: readonly string[]): Set<string> {
  return new Set(
    typed.map((text) => {
      const matches = known.filter((id) => id.startsWith(text.toLowerCase()));
      const [only] = matches;
      if (matches.length === 1 && only) return only;
      const problem = matches.length === 0 ? 'No chat found' : `${matches.length} chats found`;
      throw new UserError(`${problem} for the id "${text}". See the ids with: chatlogbook list`);
    }),
  );
}

async function selectChats(
  context: Context,
  search: Search,
  ids: readonly string[],
  isAll: boolean,
  redactor: Redactor,
): Promise<Selection> {
  const found: FoundChat[] = [];
  const selected: Chat[] = [];

  if (isAll) {
    let unknownFolder = 0;
    const { searches } = await scan(context, search, (chat) => {
      found.push(toFound(chat));
      // A web chat has no folder. With --project it may be about anything, even private things,
      // so it has to be chosen by id.
      if (search.filter.project !== undefined && chat.folders.length === 0) unknownFolder++;
      else selected.push(chat);
    });
    if (unknownFolder > 0) {
      warn(
        context,
        `Note: ${plural(unknownFolder, 'chat')} left out: no folder is recorded, so --project cannot ` +
          'check them. Add them by id if they belong here.',
      );
    }
    return { found, selected, searches };
  }

  // Two passes keep only the chosen chats in memory, however long the history is.
  const rows: ChatRow[] = [];
  const { searches } = await scan(context, search, (chat) => {
    found.push(toFound(chat));
    rows.push(toRow(chat, redactor));
  });
  if (rows.length === 0) return { found, selected, searches };
  rows.sort((a, b) => a.time - b.time);
  const chosen = resolveIds(
    ids.length > 0 ? ids : await pickChats(rows, context),
    rows.map((row) => row.id),
  );
  const options = { wanted: (id: string): boolean => chosen.has(id), quiet: true };
  await scan(context, search, (chat) => selected.push(chat), options);
  return { found, selected, searches };
}

function report(context: Context, draft: Draft, summary: MergeSummary, file: string): void {
  const chats = draft.chats.filter((chat) => chat.status === 'included').length;
  print(
    context,
    `${file}: ${plural(draft.entries.length, 'prompt')} from ${plural(chats, 'chat')}.`,
  );
  const lines: [number, string][] = [
    [summary.added, 'added'],
    [summary.updated, 'updated, because the chat went on'],
    [summary.keptEdits, 'not updated, because you edited the text'],
    [summary.notFound, 'kept, although this search did not find them'],
    [summary.copies, 'skipped as copies (forked or imported chats)'],
    [summary.restored, 'back after you deleted them. Use "include": false instead'],
  ];
  for (const [count, text] of lines)
    if (count > 0) print(context, `  ${plural(count, 'prompt')} ${text}`);

  const hidden: HiddenCounts = {};
  for (const entry of draft.entries) addCounts(hidden, entry.record.hidden);
  const kinds = HIDDEN_KINDS.filter((kind) => hidden[kind]);
  const counts = kinds.map((kind) => `${kind}: ${hidden[kind] ?? 0}`).join(', ');
  print(context, `  Hidden private parts: ${counts || 'none found'}`);
  print(context, '\nHiding can miss things. Read the draft before you share anything.');
  print(context, 'Next: write your answers in the draft, then run: chatlogbook check');
}

export async function collect(args: string[], context: Context): Promise<number> {
  const { values, positionals } = readArguments('collect', args, OPTIONS);
  if (values.all && positionals.length > 0) {
    throw new UserError('Use either chat ids or --all, not both.');
  }
  const search = readSearch(values, context);
  const file = path.resolve(context.cwd, values.out ?? DEFAULT_DRAFT);
  const previous = (await exists(file)) ? await readDraft(file) : null;

  const words = [
    ...(values.hide ?? []),
    ...(values['hide-file'] ? await readWords(path.resolve(context.cwd, values['hide-file'])) : []),
  ];
  const ownWords = new Set(words.map((word) => word.trim().toLowerCase()).filter(Boolean)).size;
  const usedBefore = previous?.redaction.ownWords ?? 0;
  if (ownWords < usedBefore && !values['forget-own-words'] && !values['no-redact']) {
    // The words are not stored in the draft, because it would reveal them. Collecting without
    // them would quietly bring hidden text back.
    throw new UserError(
      `This draft was made with ${usedBefore} own words to hide, and now there are ${ownWords}. ` +
        'Pass the same --hide or --hide-file again, or --forget-own-words to go on without them.',
    );
  }
  const template = await (values.template === undefined && previous
    ? loadTemplate(previous.template, path.dirname(file))
    : loadTemplate(values.template ?? 'general', context.cwd));

  if (!values.all && positionals.length === 0 && !context.isInteractive) {
    throw new UserError('Name the chats to collect (see: chatlogbook list), or use --all.');
  }
  const redactor = new Redactor({ ...context, words });
  const { found, selected, searches } = await selectChats(
    context,
    search,
    positionals,
    values.all ?? false,
    redactor,
  );
  if (selected.length === 0) {
    throw new UserError('No matching chats found, so no file was written. Try fewer filters.');
  }

  const { draft, summary } = mergeIntoDraft({
    previous,
    found,
    selected,
    searches,
    redact: values['no-redact']
      ? (text) => ({ text, hidden: {} })
      : (text) => redactor.redact(text),
    redaction: { on: !values['no-redact'], ownWords },
    template:
      values.template === undefined
        ? (previous?.template ?? 'general')
        : templateReference(values.template, context.cwd, file),
    studentKeys: studentFields(template).map((field) => field.key),
    aboutKeys: aboutKeys(template),
  });
  if (previous) await copyFile(file, `${file}.bak`);
  await writeFileSafely(file, serializeDraft(draft));

  report(context, draft, summary, path.basename(file));
  if (!values['no-redact'] && isEverydayWord(context.username)) {
    warn(
      context,
      'Note: your username is also an everyday word, so it was only hidden inside folder paths. ' +
        'Use --hide to hide it everywhere.',
    );
  }
  return 0;
}
