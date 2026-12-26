import type { Draft, DraftChat, DraftEntry, DraftSearch } from '../draft/draft.js';
import { isEdited } from '../draft/merge.js';
import { addCounts, OMISSION_LABELS, OMISSIONS, type OmissionCounts } from '../model.js';
import { plural } from '../plural.js';
import { HIDDEN_KINDS, type HiddenCounts } from '../redact/rule.js';
import type { AboutField, EntryValue, Template, TemplateField } from '../template/template.js';
import { note, text, type Block, type Cell, type LogDocument } from './blocks.js';

/** Printed in every log. The wording is fixed; a test checks it. */
export const SELF_REPORT = 'This is a self-report. It does not prove authorship or completeness.';

const TO_COMPLETE = note('[to complete]');

/** In a table, a longer text moves to the end of the log, in full, with a reference to it. */
const MAX_CELL_CHARACTERS = 600;
const MAX_CELL_LINES = 12;

/** These are always named in the log, even when there were none. */
const ALWAYS_LISTED = new Set(['toolCalls', 'thinking', 'abandonedBranches', 'attachments']);

interface NumberedEntry {
  number: number;
  entry: DraftEntry;
}

function studentCell(value: string | undefined, required: boolean): Cell {
  if (value?.trim()) return text(value);
  return required ? TO_COMPLETE : note('-');
}

function attachmentNote(entry: DraftEntry): string {
  const count = entry.record.omitted.attachments ?? 0;
  return count > 0 ? `${plural(count, 'attachment')} not included` : '';
}

function valueCell({ number, entry }: NumberedEntry, value: EntryValue, required = false): Cell {
  if (value.startsWith('student.')) {
    return studentCell(entry.student[value.slice('student.'.length)], required);
  }
  switch (value as Exclude<EntryValue, `student.${string}`>) {
    case 'number':
      return text(String(number));
    case 'date':
      return entry.date ? text(entry.date) : note('not recorded');
    case 'tool':
      return text(entry.tool);
    case 'model':
      return entry.model ? text(entry.model) : note('not recorded');
    case 'toolAndModel':
      return text(entry.model ? `${entry.tool} (${entry.model})` : entry.tool);
    case 'prompt':
      return entry.prompt
        ? text(entry.prompt)
        : note(`no text; ${attachmentNote(entry) || 'nothing was recorded'}`);
    case 'output':
      return entry.output ? text(entry.output) : note('no answer recorded');
  }
}

function aboutBlocks(draft: Draft, fields: readonly AboutField[]): Block[] {
  if (fields.length === 0) return [];
  const rows = fields.map(({ label, key, required }): [string, Cell] => [
    label,
    studentCell(draft.about[key], required),
  ]);
  return [{ type: 'pairs', rows }];
}

function describeScope({ from, to, oneProject }: DraftSearch): string {
  const dates =
    from && to ? `${from} to ${to}` : from ? `from ${from}` : to ? `up to ${to}` : 'all dates';
  return oneProject ? `${dates}, one project folder` : dates;
}

/** One line for each tool, however often it was searched. */
function describeSearches(searches: readonly DraftSearch[]): string[] {
  return [...Map.groupBy(searches, (search) => search.tool)].map(([tool, runs]) => {
    const done = runs.filter((run) => run.result === 'searched');
    if (done.length === 0) {
      const wasTried = runs.some((run) => run.result === 'nothing found');
      return `${tool}: ${wasTried ? 'no history found' : 'not searched'}.`;
    }
    const isFull = done.some((run) => !run.from && !run.to && !run.oneProject);
    // A full search covers the narrower ones, so only that one is worth a mention.
    const scopes = isFull ? ['all dates'] : done.map(describeScope);
    const damaged = Math.max(...done.map((run) => run.damaged));
    const unread = damaged ? ` ${plural(damaged, 'damaged record')} could not be read.` : '';
    return `${tool}: searched (${scopes.join('; ')}).${unread}`;
  });
}

function describeHidden(draft: Draft, entries: readonly DraftEntry[]): string {
  const counts: HiddenCounts = {};
  for (const entry of entries) addCounts(counts, entry.record.hidden);
  const parts = HIDDEN_KINDS.filter((kind) => counts[kind]).map(
    (kind) => `${kind}: ${counts[kind] ?? 0}`,
  );
  const found = parts.length > 0 ? `${parts.join(', ')}.` : 'none found.';
  return draft.redaction.on
    ? `Private parts hidden and marked in the text: ${found}`
    : `Automatic hiding of private text was switched off for some or all prompts. Hidden: ${found}`;
}

/** What the log covers and what it leaves out, in numbers. */
function coverageBlocks(draft: Draft, shown: readonly DraftEntry[]): Block[] {
  const shownChats = new Set(shown.map((entry) => entry.record.chat));
  const included = draft.chats.filter((chat) => shownChats.has(chat.id));
  const copies = draft.chats.filter((chat) => chat.status === 'copy').length;
  const leftOut = draft.chats.length - included.length;

  const perChat = new Map<string, number>();
  for (const { record } of draft.entries) {
    perChat.set(record.chat, (perChat.get(record.chat) ?? 0) + 1);
  }
  const deletedFrom = (chat: DraftChat): number =>
    chat.status === 'included' ? Math.max(0, chat.prompts - (perChat.get(chat.id) ?? 0)) : 0;
  const deleted = draft.chats.reduce((sum, chat) => sum + deletedFrom(chat), 0);
  const excluded = draft.entries.length - shown.length;
  const edited = shown.filter(isEdited).length;

  const items = [
    `Chats found: ${draft.chats.length}. Included: ${included.length}. Left out: ${leftOut}` +
      (copies > 0 ? ` (${plural(copies, 'copy', 'copies')} of an included chat).` : '.'),
    `Prompts in this log: ${shown.length}. Left out by the student: ${excluded + deleted}.`,
    `Dates and times are in the time zone ${draft.timeZone}.`,
    ...describeSearches(draft.searches),
    'Chats that were deleted, or that are in other tools, accounts or computers, are not counted.',
    describeHidden(draft, shown),
  ];
  if (edited > 0) {
    items.push(`Prompts whose text the student edited after it was collected: ${edited}.`);
  }

  // Prompts that the student switched off count too: they belong to a chat in this log.
  const omitted: OmissionCounts = {};
  for (const chat of included) addCounts(omitted, chat.omitted);
  for (const { record } of draft.entries) {
    if (shownChats.has(record.chat)) addCounts(omitted, record.omitted);
  }
  const omissions = OMISSIONS.filter((kind) => omitted[kind] || ALWAYS_LISTED.has(kind)).map(
    (kind) => `${OMISSION_LABELS[kind]}: ${omitted[kind] ?? 0}`,
  );
  const limits: string[] = [];
  if (included.some((chat) => deletedFrom(chat) > 0)) limits.push('prompts deleted from the draft');
  if (draft.searches.some(({ from, to }) => from || to))
    limits.push('prompts outside the dates searched');
  if (limits.length > 0)
    omissions.push(`not counted here: what belonged to ${limits.join(' and ')}`);
  return [
    { type: 'heading', level: 2, text: 'What this log covers' },
    { type: 'paragraph', cell: text(SELF_REPORT), strong: true },
    { type: 'list', items },
    { type: 'paragraph', cell: text('Not included from the chats in this log:') },
    { type: 'list', items: omissions },
  ];
}

const isLong = (value: string): boolean =>
  value.length > MAX_CELL_CHARACTERS ||
  value.split('\n', MAX_CELL_LINES + 1).length > MAX_CELL_LINES;

function tableBlocks(template: Template, entries: readonly NumberedEntry[]): Block[] {
  const appendix: Block[] = [];
  const rows = entries.map((numbered) => {
    const place = (field: TemplateField): Cell => {
      const cell = valueCell(numbered, field.value, field.required);
      if ((field.value !== 'prompt' && field.value !== 'output') || !isLong(cell.text)) return cell;
      const title = `${field.label}, prompt ${numbered.number}`;
      appendix.push(
        { type: 'heading', level: 3, text: title },
        { type: 'verbatim', text: cell.text },
      );
      return note(`See "${title}" under "Full texts"`);
    };
    return template.fields.map(place);
  });
  const headers = template.fields.map((field) => field.label);
  if (appendix.length > 0) appendix.unshift({ type: 'heading', level: 2, text: 'Full texts' });
  return [
    { type: 'heading', level: 2, text: 'Prompts' },
    { type: 'table', headers, rows },
    ...appendix,
  ];
}

function formBlocks(template: Template, numbered: NumberedEntry): Block[] {
  const blocks: Block[] = [{ type: 'heading', level: 3, text: `Prompt ${numbered.number}` }];
  for (const field of template.fields) {
    const cell = valueCell(numbered, field.value, field.required);
    const isMessage = field.value === 'prompt' || field.value === 'output';
    if (isMessage || field.value.startsWith('student.')) {
      const isVerbatim = isMessage && cell.tone === 'text';
      blocks.push(
        { type: 'label', text: field.label },
        isVerbatim ? { type: 'verbatim', text: cell.text } : { type: 'paragraph', cell },
      );
      continue;
    }
    // Short values that follow each other share one small table.
    const last = blocks.at(-1);
    if (last?.type === 'pairs') last.rows.push([field.label, cell]);
    else blocks.push({ type: 'pairs', rows: [[field.label, cell]] });
  }
  return blocks;
}

/** Builds the whole log from a draft. Pure: the same draft and template give the same log. */
export function buildLog(draft: Draft, template: Template): LogDocument {
  const shown = draft.entries.filter((entry) => entry.include);
  const numbered = shown.map((entry, index) => ({ number: index + 1, entry }));
  const blocks: Block[] = [{ type: 'heading', level: 1, text: template.title }];
  if (template.intro) blocks.push({ type: 'paragraph', cell: text(template.intro) });
  blocks.push(...aboutBlocks(draft, template.about), ...coverageBlocks(draft, shown));

  if (numbered.length === 0) {
    blocks.push({ type: 'paragraph', cell: note('This log contains no prompts.') });
  } else if (template.layout === 'table') {
    blocks.push(...tableBlocks(template, numbered));
  } else {
    blocks.push({ type: 'heading', level: 2, text: 'Prompts' });
    for (const entry of numbered) blocks.push(...formBlocks(template, entry));
  }

  for (const { label, key, required } of template.closing) {
    blocks.push(
      { type: 'heading', level: 2, text: label },
      { type: 'paragraph', cell: studentCell(draft.about[key], required) },
    );
  }
  return { title: template.title, page: template.page, blocks };
}
