import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import type { TestContext } from 'node:test';
import type { Context } from '../../src/commands/context.js';
import type { Chat } from '../../src/model.js';
import { run } from '../../src/run.js';
import { newReport, type Source, type SourceReport } from '../../src/sources/source.js';

/** All data in these tests is invented. */

export const HOME = '/home/sam';

/** A folder that is removed after the test. */
export async function temporaryFolder(t: TestContext): Promise<string> {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'chatlogbook-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

export async function writeFiles(
  folder: string,
  files: Record<string, string | Buffer>,
): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(folder, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
}

export const jsonl = (...records: unknown[]): string =>
  records.map((record) => JSON.stringify(record)).join('\n') + '\n';

let nextUuid = 0;
const uuid = (): string => `u${String(++nextUuid)}`;

type Extra = Record<string, unknown>;

/** Claude Code records, as version 2 writes them. */
export const claude = {
  user: (text: unknown, extra: Extra = {}) => ({
    type: 'user',
    uuid: uuid(),
    parentUuid: null,
    isSidechain: false,
    cwd: `${HOME}/course/project`,
    version: '2.1.0',
    timestamp: '2026-11-02T10:00:00.000Z',
    message: { role: 'user', content: text },
    ...extra,
  }),
  assistant: (content: unknown[], extra: Extra = {}) => ({
    type: 'assistant',
    uuid: uuid(),
    isSidechain: false,
    timestamp: '2026-11-02T10:00:05.000Z',
    message: { role: 'assistant', model: 'claude-sonnet-5', content },
    ...extra,
  }),
  says: (text: string, extra: Extra = {}) => claude.assistant([{ type: 'text', text }], extra),
};

/** Codex rollout records. */
export const codexRecord = {
  meta: (payload: Extra = {}) => ({
    type: 'session_meta',
    timestamp: '2026-11-03T09:00:00.000Z',
    payload: {
      id: 'codex-1',
      cwd: `${HOME}/course/project`,
      cli_version: '0.99.0',
      source: 'vscode',
      ...payload,
    },
  }),
  turn: (model: string) => ({ type: 'turn_context', payload: { model } }),
  item: (payload: Extra, timestamp = '2026-11-03T09:01:00.000Z') => ({
    type: 'response_item',
    timestamp,
    payload,
  }),
  user: (texts: string[], timestamp?: string) =>
    codexRecord.item(
      {
        type: 'message',
        role: 'user',
        content: texts.map((text) => ({ type: 'input_text', text })),
      },
      timestamp,
    ),
  says: (text: string) =>
    codexRecord.item({
      type: 'message',
      role: 'assistant',
      content: [{ type: 'output_text', text }],
    }),
};

export async function readAll(
  source: Source,
  location: string,
  notBefore?: Date,
): Promise<{ chats: Chat[]; report: SourceReport }> {
  const report = newReport();
  const chats: Chat[] = [];
  for await (const chat of source.read({ location, report, notBefore })) chats.push(chat);
  return { chats, report };
}

/** Runs the program as the command line would, in `cwd`, with a home folder inside it. */
export async function runIn(
  cwd: string,
  args: string[],
  options: { answers?: string; username?: string; home?: string } = {},
): Promise<{ code: number; out: string; err: string }> {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const chunks = { out: '', err: '' };
  stdout.on('data', (chunk: Buffer) => (chunks.out += chunk.toString()));
  stderr.on('data', (chunk: Buffer) => (chunks.err += chunk.toString()));
  if (options.answers !== undefined) stdin.end(options.answers);
  const context: Context = {
    cwd,
    env: {},
    home: options.home ?? path.join(cwd, 'home'),
    username: options.username ?? 'samdoe42',
    stdin,
    stdout,
    stderr,
    isInteractive: options.answers !== undefined,
  };
  const code = await run(args, context);
  return { code, ...chunks };
}
