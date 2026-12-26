import { asArray, asObject, asString, isObject, type JsonObject } from '../json.js';
import { parseEditedJson } from '../edited-json.js';
import { isTimeZone } from '../dates.js';
import { UserError } from '../errors.js';
import { OMISSIONS, type OmissionCounts } from '../model.js';
import { HIDDEN_KINDS, type HiddenCounts } from '../redact/rule.js';

export const DRAFT_FORMAT = 'chatlogbook-draft/1';

/** One prompt in the draft. The student may edit anything; only `record` belongs to the tool. */
export interface DraftEntry {
  id: string;
  /** Local date and time, as it will appear in the log. */
  date: string;
  tool: string;
  model: string;
  /** Set to false to leave the prompt out. The log still counts it. */
  include: boolean;
  /** Written by the student. The tool only ever creates these empty. */
  student: Record<string, string>;
  prompt: string;
  output: string;
  record: {
    chat: string;
    source: string;
    /** Recognises the same message in a forked chat. */
    origin: string;
    /** ISO time, used for sorting. */
    at: string;
    /** Fingerprint of prompt and output as collected; a difference means the student edited them. */
    textHash: string;
    hidden: HiddenCounts;
    omitted: OmissionCounts;
  };
}

export interface DraftChat {
  id: string;
  tool: string;
  /** `copy` means that every prompt was already in the draft through another chat. */
  status: 'included' | 'left out' | 'copy';
  /** Prompts collected from this chat, so that a prompt deleted by hand can be counted. */
  prompts: number;
  omitted: OmissionCounts;
}

/** One place that was searched, so that the log can say what the counts are based on. */
export interface DraftSearch {
  source: string;
  tool: string;
  result: 'searched' | 'nothing found' | 'not searched';
  from: string;
  to: string;
  oneProject: boolean;
  damaged: number;
}

export interface Draft {
  format: typeof DRAFT_FORMAT;
  help: string[];
  /** A built-in template, or the path of a course template as seen from the draft. */
  template: string;
  /** Time zone of every `date` in the draft, such as `Europe/Amsterdam`. */
  timeZone: string;
  /** Details for the top of the log, written by the student. */
  about: Record<string, string>;
  redaction: { on: boolean; ownWords: number };
  searches: DraftSearch[];
  chats: DraftChat[];
  entries: DraftEntry[];
}

export const DRAFT_HELP = [
  'The easiest way to fill this in is the command: chatlogbook answer',
  'You can also edit this file.',
  'Write your answers between the quotes under "about" and in the "student" part of each entry.',
  'Inside the quotes, write \\n for a new line and \\" for a quotation mark.',
  'Set "include" to false to leave a prompt out. The log will say how many were left out.',
  'Read every prompt and output. Automatic hiding can miss private text.',
];

/** Reads numbers under known names and ignores anything else. */
function readCounts<K extends string>(
  value: unknown,
  keys: readonly K[],
): Partial<Record<K, number>> {
  const counts: Partial<Record<K, number>> = {};
  const source = asObject(value);
  for (const key of keys) {
    const count = source[key];
    if (typeof count === 'number' && Number.isSafeInteger(count) && count > 0) counts[key] = count;
  }
  return counts;
}

class DraftReader {
  readonly errors: string[] = [];

  fail(where: string, message: string): void {
    this.errors.push(`${where}: ${message}`);
  }

  text(source: JsonObject, key: string, where: string): string {
    const value = source[key];
    if (typeof value === 'string') return value;
    this.fail(where, `"${key}" must be text in quotes`);
    return '';
  }

  timeZone(source: JsonObject): string {
    const name = this.text(source, 'timeZone', 'The draft');
    if (name && !isTimeZone(name)) {
      this.fail(
        'The draft',
        `has the unknown "timeZone" "${name}". Use a name such as "Europe/Amsterdam"`,
      );
    }
    return name;
  }

  texts(value: unknown, where: string): Record<string, string> {
    if (!isObject(value)) {
      this.fail(where, 'must be a group of "name": "text" pairs');
      return {};
    }
    return Object.fromEntries(Object.keys(value).map((key) => [key, this.text(value, key, where)]));
  }

  entry(value: unknown, index: number): DraftEntry {
    const source = asObject(value);
    const where = `entry ${index + 1}`;
    const record = asObject(source['record']);
    if (typeof source['include'] !== 'boolean') {
      this.fail(where, '"include" must be true or false, without quotes');
    }
    return {
      id: this.text(source, 'id', where),
      date: this.text(source, 'date', where),
      tool: this.text(source, 'tool', where),
      model: this.text(source, 'model', where),
      include: source['include'] === true,
      student: this.texts(source['student'], `${where}, "student"`),
      prompt: this.text(source, 'prompt', where),
      output: this.text(source, 'output', where),
      record: {
        chat: this.text(record, 'chat', `${where}, "record"`),
        source: asString(record['source']),
        origin: asString(record['origin']),
        at: this.text(record, 'at', `${where}, "record"`),
        textHash: this.text(record, 'textHash', `${where}, "record"`),
        hidden: readCounts(record['hidden'], HIDDEN_KINDS),
        omitted: readCounts(record['omitted'], OMISSIONS),
      },
    };
  }

  chat(value: unknown, index: number): DraftChat {
    const source = asObject(value);
    const where = `chat ${index + 1}`;
    const status = source['status'];
    if (status !== 'included' && status !== 'left out' && status !== 'copy') {
      this.fail(where, '"status" must be "included", "left out" or "copy"');
    }
    return {
      id: this.text(source, 'id', where),
      tool: this.text(source, 'tool', where),
      status: status === 'included' || status === 'copy' ? status : 'left out',
      prompts: Number(source['prompts']) || 0,
      omitted: readCounts(source['omitted'], OMISSIONS),
    };
  }

  search(value: unknown): DraftSearch {
    const source = asObject(value);
    const result = source['result'];
    return {
      source: asString(source['source']),
      tool: asString(source['tool']),
      result: result === 'searched' || result === 'nothing found' ? result : 'not searched',
      from: asString(source['from']),
      to: asString(source['to']),
      oneProject: source['oneProject'] === true,
      damaged: Number(source['damaged']) || 0,
    };
  }
}

/** Reads a draft and reports every mistake at once, not only the first. */
export function parseDraft(text: string, file: string): Draft {
  const source = parseEditedJson(text, file);
  if (!isObject(source) || source['format'] !== DRAFT_FORMAT) {
    throw new UserError(
      `${file} is not a draft this version can read ("format" must be "${DRAFT_FORMAT}"). ` +
        'Create one with: chatlogbook collect',
    );
  }
  const reader = new DraftReader();
  const redaction = asObject(source['redaction']);
  const draft: Draft = {
    format: DRAFT_FORMAT,
    help: DRAFT_HELP,
    template: asString(source['template']) || 'general',
    timeZone: reader.timeZone(source),
    about: reader.texts(source['about'], '"about"'),
    redaction: {
      on: redaction['on'] !== false,
      ownWords: Number(redaction['ownWords']) || 0,
    },
    searches: asArray(source['searches']).map((search) => reader.search(search)),
    chats: asArray(source['chats']).map((chat, index) => reader.chat(chat, index)),
    entries: asArray(source['entries']).map((entry, index) => reader.entry(entry, index)),
  };
  const ids = new Set<string>();
  draft.entries.forEach((entry, index) => {
    if (ids.has(entry.id))
      reader.fail(`entry ${index + 1}`, 'has the same "id" as an earlier entry');
    ids.add(entry.id);
  });
  if (reader.errors.length > 0) {
    const shown = reader.errors.slice(0, 20).map((error) => `  - ${error}`);
    const more = reader.errors.length - shown.length;
    if (more > 0) shown.push(`  - and ${more} more`);
    throw new UserError(`${file} has mistakes:\n${shown.join('\n')}`);
  }
  return draft;
}

export const serializeDraft = (draft: Draft): string => `${JSON.stringify(draft, null, 2)}\n`;
