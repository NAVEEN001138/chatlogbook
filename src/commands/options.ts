import path from 'node:path';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { parseDay } from '../dates.js';
import { messageOf, UserError } from '../errors.js';
import type { Filter } from '../select.js';
import { SOURCES } from '../sources/index.js';
import type { Context } from './context.js';

/** Options that `list` and `collect` share. */
export const SEARCH_OPTIONS = {
  project: { type: 'string' },
  from: { type: 'string' },
  to: { type: 'string' },
  source: { type: 'string', multiple: true },
  export: { type: 'string' },
  data: { type: 'string', multiple: true },
} as const satisfies ParseArgsOptionsConfig;

export interface SearchValues {
  project?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  source?: string[] | undefined;
  export?: string | undefined;
  data?: string[] | undefined;
}

export interface Search {
  filter: Filter;
  /** The dates as typed, for the log. */
  from: string;
  to: string;
  /** Folder or file to read for each source, or null when it will not be searched. */
  locations: Map<string, string | null>;
}

/** Parses arguments and turns Node's error for a wrong option into one with a next step. */
export function readArguments<T extends ParseArgsOptionsConfig>(
  command: string,
  args: string[],
  options: T,
) {
  try {
    return parseArgs({ args, options, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UserError(`${messageOf(error)}\nSee: chatlogbook ${command} --help`);
  }
}

function sourceIds(names: readonly string[]): Set<string> {
  const known = SOURCES.map((source) => source.id);
  const ids = names.flatMap((name) => name.split(',')).map((name) => name.trim());
  for (const id of ids) {
    if (!known.includes(id)) {
      throw new UserError(`Unknown source "${id}". Known sources: ${known.join(', ')}.`);
    }
  }
  return new Set(ids.length > 0 ? ids : known);
}

/** `--data codex=D:\backup\.codex` */
function dataFolders(values: readonly string[], cwd: string): Map<string, string> {
  return new Map(
    values.map((value): [string, string] => {
      const [id = '', ...rest] = value.split('=');
      const folder = rest.join('=');
      if (!folder) throw new UserError(`--data needs <source>=<folder>, but got "${value}".`);
      sourceIds([id]);
      return [id, path.resolve(cwd, folder)];
    }),
  );
}

export function readSearch(values: SearchValues, { cwd, env, home }: Context): Search {
  const from = values.from ? parseDay(values.from, 'start', '--from') : undefined;
  const to = values.to ? parseDay(values.to, 'end', '--to') : undefined;
  if (from && to && from > to) throw new UserError('--from must not be later than --to.');

  const wanted = sourceIds(values.source ?? []);
  const folders = dataFolders(values.data ?? [], cwd);
  if (values.export) folders.set('chatgpt', path.resolve(cwd, values.export));
  const locations = new Map<string, string | null>();
  for (const source of SOURCES) {
    const location = folders.get(source.id) ?? source.defaultLocation(env, home);
    if (values.source?.length && wanted.has(source.id) && !location) {
      throw new UserError(`--source ${source.id} also needs --export <file>.`);
    }
    // Naming an export file is a request to read it, whatever --source says.
    const isNamed = source.id === 'chatgpt' && values.export !== undefined;
    locations.set(source.id, wanted.has(source.id) || isNamed ? location : null);
  }
  const project = values.project && [path.resolve(cwd, values.project), values.project];
  return {
    filter: { project: project || undefined, from, to },
    from: values.from ?? '',
    to: values.to ?? '',
    locations,
  };
}
