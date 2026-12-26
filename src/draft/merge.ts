import { formatTime, localTimeZone } from '../dates.js';
import { findCopies, type Item } from '../dedupe.js';
import { shortHash } from '../hash.js';
import type { Chat, Exchange, OmissionCounts } from '../model.js';
import type { Redacted } from '../redact/redactor.js';
import {
  DRAFT_FORMAT,
  DRAFT_HELP,
  type Draft,
  type DraftChat,
  type DraftEntry,
  type DraftSearch,
} from './draft.js';

/** A chat that matched the search, whether or not the student chose it. */
export interface FoundChat {
  id: string;
  tool: string;
  omitted: OmissionCounts;
}

export interface MergeInput {
  previous: Draft | null;
  found: readonly FoundChat[];
  selected: readonly Chat[];
  searches: readonly DraftSearch[];
  redact: (text: string) => Redacted;
  redaction: Draft['redaction'];
  template: string;
  studentKeys: readonly string[];
  aboutKeys: readonly string[];
}

export interface MergeSummary {
  added: number;
  /** Entries whose text was collected again because the chat went on. */
  updated: number;
  /** Entries whose prompt or output the student had edited; their text was kept. */
  keptEdits: number;
  /** Entries of the chosen chats that this run did not find. They were kept. */
  notFound: number;
  /** Entries the student had deleted from the file and that are back now. */
  restored: number;
  copies: number;
}

export const textHash = (prompt: string, output: string): string => shortHash(16, prompt, output);

export const isEdited = (entry: DraftEntry): boolean =>
  textHash(entry.prompt, entry.output) !== entry.record.textHash;

const emptyAnswers = (keys: readonly string[]): Record<string, string> =>
  Object.fromEntries(keys.map((key) => [key, '']));

function toEntry(chat: Chat, exchange: Exchange, input: MergeInput, timeZone: string): DraftEntry {
  const prompt = input.redact(exchange.prompt);
  const output = input.redact(exchange.output);
  const hidden = { ...prompt.hidden };
  for (const kind of Object.keys(output.hidden) as (keyof typeof hidden)[]) {
    hidden[kind] = (hidden[kind] ?? 0) + (output.hidden[kind] ?? 0);
  }
  return {
    id: exchange.id,
    date: formatTime(exchange.at, timeZone),
    tool: `${chat.tool} ${exchange.toolVersion}`.trim(),
    model: exchange.model,
    include: true,
    student: emptyAnswers(input.studentKeys),
    prompt: prompt.text,
    output: output.text,
    record: {
      chat: chat.id,
      source: chat.source,
      origin: exchange.origin,
      at: exchange.at?.toISOString() ?? '',
      textHash: textHash(prompt.text, output.text),
      hidden,
      omitted: exchange.omitted,
    },
  };
}

const toItem = (entry: DraftEntry, pinned: boolean): Item => ({
  id: entry.id,
  chat: entry.record.chat,
  source: entry.record.source,
  // Drafts edited by hand may have lost it; the id keeps such entries apart.
  origin: entry.record.origin || entry.id,
  time: entry.record.at ? Date.parse(entry.record.at) : Infinity,
  prompt: entry.prompt,
  output: entry.output,
  pinned,
});

/** Entries by time; those without a time stay in their old order at the end. */
function byTime(a: DraftEntry, b: DraftEntry): number {
  const [left, right] = [a.record.at || '\uffff', b.record.at || '\uffff'];
  return left < right ? -1 : left > right ? 1 : 0;
}

function mergeSearches(
  previous: readonly DraftSearch[],
  current: readonly DraftSearch[],
): DraftSearch[] {
  const key = (s: DraftSearch): string => [s.source, s.from, s.to, s.oneProject].join('|');
  const merged = new Map([...previous, ...current].map((search) => [key(search), search]));
  const all = [...merged.values()];
  // "Not searched" is only worth saying while no run has searched that tool.
  const searched = new Set(all.filter((s) => s.result === 'searched').map((s) => s.source));
  return all.filter((s) => s.result === 'searched' || !searched.has(s.source));
}

/**
 * Adds the selected chats to a draft. Nothing the student wrote is changed and no entry is ever
 * deleted: entries are matched by their stable id, and edited prompts or outputs keep the edit.
 */
export function mergeIntoDraft(input: MergeInput): { draft: Draft; summary: MergeSummary } {
  const { previous, selected } = input;
  // One draft uses one time zone, also when the student collects again while travelling.
  const timeZone = previous?.timeZone ?? localTimeZone();
  const summary: MergeSummary = {
    added: 0,
    updated: 0,
    keptEdits: 0,
    notFound: 0,
    restored: 0,
    copies: 0,
  };
  const entries = new Map((previous?.entries ?? []).map((entry) => [entry.id, entry]));
  const chats = new Map((previous?.chats ?? []).map((chat) => [chat.id, chat]));

  for (const { id, tool, omitted } of input.found) {
    if (!chats.has(id)) chats.set(id, { id, tool, status: 'left out', prompts: 0, omitted });
  }

  const collected = selected.map((chat) => ({
    chat,
    fresh: chat.exchanges.map((exchange) => toEntry(chat, exchange, input, timeZone)),
  }));
  const copies = findCopies([
    ...[...entries.values()].map((entry) => toItem(entry, true)),
    ...collected
      .flatMap(({ fresh }) => fresh)
      .filter((entry) => !entries.has(entry.id))
      .map((entry) => toItem(entry, false)),
  ]);
  for (const { chat, fresh: freshEntries } of collected) {
    const known = chats.get(chat.id);
    const oldIds = new Set(
      [...entries.values()].filter((e) => e.record.chat === chat.id).map((e) => e.id),
    );
    const deletedByHand = Math.max(0, (known?.prompts ?? 0) - oldIds.size);
    const currentIds = new Set<string>();
    let added = 0;
    for (const fresh of freshEntries) {
      if (copies.has(fresh.id)) {
        summary.copies++;
        continue;
      }
      const old = entries.get(fresh.id);
      currentIds.add(fresh.id);
      if (!old) {
        entries.set(fresh.id, fresh);
        added++;
      } else if (isEdited(old)) {
        summary.keptEdits++;
      } else {
        if (old.record.textHash !== fresh.record.textHash) summary.updated++;
        entries.set(old.id, {
          ...fresh,
          date: old.date,
          include: old.include,
          student: old.student,
        });
      }
    }
    summary.added += added;
    summary.restored += Math.min(added, deletedByHand);
    summary.notFound += [...oldIds].filter((id) => !currentIds.has(id)).length;
    const prompts = new Set([...oldIds, ...currentIds]).size;
    const next: DraftChat = {
      id: chat.id,
      tool: chat.tool,
      status: prompts > 0 ? 'included' : 'copy',
      prompts: Math.max(prompts, (known?.prompts ?? 0) - Math.min(added, deletedByHand)),
      omitted: chat.omitted,
    };
    chats.set(chat.id, next);
  }

  const draft: Draft = {
    format: DRAFT_FORMAT,
    help: DRAFT_HELP,
    template: input.template,
    timeZone,
    about: { ...emptyAnswers(input.aboutKeys), ...previous?.about },
    redaction: {
      on: input.redaction.on && (previous?.redaction.on ?? true),
      ownWords: Math.max(input.redaction.ownWords, previous?.redaction.ownWords ?? 0),
    },
    searches: mergeSearches(previous?.searches ?? [], input.searches),
    chats: [...chats.values()],
    entries: [...entries.values()].sort(byTime).map((entry) => ({
      ...entry,
      student: { ...emptyAnswers(input.studentKeys), ...entry.student },
    })),
  };
  return { draft, summary };
}
