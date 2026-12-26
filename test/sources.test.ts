import assert from 'node:assert/strict';
import { utimes } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import * as zlib from 'node:zlib';
import { canReadZstd } from '../src/io/files.js';
import type { Chat } from '../src/model.js';
import { readUserText } from '../src/sources/app-text.js';
import { chatgpt } from '../src/sources/chatgpt.js';
import { claudeCode } from '../src/sources/claude-code.js';
import { codex } from '../src/sources/codex.js';
import {
  claude,
  codexRecord,
  jsonl,
  readAll,
  temporaryFolder,
  writeFiles,
} from './helpers/history.js';
import { makeZip } from './helpers/zip.js';

const talk = (chat: Chat | undefined): [string, string][] =>
  (chat?.exchanges ?? []).map(({ prompt, output }) => [prompt, output]);

const SESSION = 'projects/-home-sam-course-project/session-1.jsonl';

describe('Claude Code reader', () => {
  it('joins the parts of an answer and counts what is left out', async (t) => {
    const folder = await temporaryFolder(t);
    await writeFiles(folder, {
      [SESSION]: jsonl(
        claude.user('Sort this list'),
        claude.assistant([{ type: 'thinking', thinking: 'secret plan' }]),
        claude.says('First part.'),
        claude.assistant([{ type: 'tool_use', name: 'Bash', input: {} }]),
        claude.user([{ type: 'tool_result', content: 'tool output' }], { toolUseResult: {} }),
        claude.says('Second part.'),
        claude.user([{ type: 'text', text: 'And this image?' }, { type: 'image' }]),
        claude.says('A cat.'),
        { type: 'custom-title', customTitle: 'Sorting' },
      ),
    });
    const { chats, report } = await readAll(claudeCode, folder);
    assert.equal(chats.length, 1);
    const [chat] = chats;
    assert.deepEqual(talk(chat), [
      ['Sort this list', 'First part.\n\nSecond part.'],
      ['And this image?', 'A cat.'],
    ]);
    assert.equal(chat?.title, 'Sorting');
    assert.deepEqual(chat.folders, ['/home/sam/course/project']);
    assert.deepEqual(chat.exchanges[0]?.omitted, { thinking: 1, toolCalls: 1 });
    assert.deepEqual(chat.exchanges[1]?.omitted, { attachments: 1 });
    assert.equal(chat.exchanges[0].model, 'claude-sonnet-5');
    assert.equal(chat.exchanges[0].toolVersion, '2.1.0');
    assert.equal(report.damaged, 0);
  });

  it('never logs text the app wrote as a prompt', async (t) => {
    const folder = await temporaryFolder(t);
    const human = { origin: { kind: 'human' }, promptSource: 'typed' };
    await writeFiles(folder, {
      [SESSION]: jsonl(
        claude.user('real question', human),
        claude.user('meta', { isMeta: true }),
        claude.user('This session is being continued from a previous conversation', {
          isCompactSummary: true,
        }),
        claude.user('<task-notification>done</task-notification>', {
          origin: { kind: 'task-notification' },
        }),
        claude.user('from another agent', { origin: { kind: 'peer' } }),
        claude.user('system prompt', { promptSource: 'system' }),
        claude.user('button text', { ...human, textNotTyped: true }),
        claude.user('[Request interrupted by user]'),
        claude.says('Answer.'),
        claude.assistant([{ type: 'text', text: 'API Error: 500' }], { isApiErrorMessage: true }),
      ),
    });
    const { chats } = await readAll(claudeCode, folder);
    assert.deepEqual(talk(chats[0]), [['real question', 'Answer.']]);
    assert.deepEqual(chats[0]?.exchanges[0]?.omitted, { automaticMessages: 7, errors: 1 });
  });

  it('finds prompts typed while the AI was busy, which are stored as attachments', async (t) => {
    const folder = await temporaryFolder(t);
    const queued = (prompt: string, extra: object): object => ({
      type: 'attachment',
      uuid: `q-${prompt}`,
      version: '2.1.0',
      timestamp: '2026-11-02T10:01:00.000Z',
      attachment: { type: 'queued_command', prompt, commandMode: 'prompt', ...extra },
    });
    const human = { origin: { kind: 'human' }, source_uuid: 's1' };
    await writeFiles(folder, {
      [SESSION]: jsonl(
        claude.user('start'),
        claude.says('Working.'),
        queued('also do this', human),
        queued('also do this', human),
        queued('agent text', { origin: { kind: 'peer' }, isMeta: true }),
        queued('<task-notification>x</task-notification>', { commandMode: 'task-notification' }),
        claude.says('Both done.'),
      ),
    });
    const { chats } = await readAll(claudeCode, folder);
    assert.deepEqual(talk(chats[0]), [
      ['start', 'Working.'],
      ['also do this', 'Both done.'],
    ]);
    assert.equal(chats[0]?.exchanges[1]?.omitted.automaticMessages, 2);
  });

  it('counts sub-agent chats but does not read them', async (t) => {
    const folder = await temporaryFolder(t);
    await writeFiles(folder, {
      [SESSION]: jsonl(
        claude.user('go'),
        claude.user('old style sub-agent', { isSidechain: true }),
        claude.assistant([{ type: 'text', text: 'side' }], { isSidechain: true }),
        claude.says('ok'),
      ),
      'projects/-home-sam-course-project/session-1/subagents/agent-1.jsonl': jsonl(
        claude.user('agent task'),
      ),
    });
    const { chats } = await readAll(claudeCode, folder);
    assert.deepEqual(chats.map(talk), [[['go', 'ok']]]);
    assert.equal(chats[0]?.omitted.subagentChats, 2);
  });

  it('keeps a slash command only when the AI answered it', async (t) => {
    const folder = await temporaryFolder(t);
    const command = (name: string, args: string): string =>
      `<command-name>/${name}</command-name>\n<command-message>${name}</command-message>\n` +
      `<command-args>${args}</command-args>`;
    await writeFiles(folder, {
      [SESSION]: jsonl(
        claude.user(command('model', 'opus')),
        claude.user('<local-command-stdout>Set model</local-command-stdout>'),
        claude.user(command('review', 'my essay')),
        claude.says('Looks fine.'),
        claude.user('<bash-input>ls</bash-input>'),
      ),
    });
    const { chats } = await readAll(claudeCode, folder);
    assert.deepEqual(talk(chats[0]), [['/review my essay', 'Looks fine.']]);
    const commands = [chats[0]?.omitted.commands, chats[0]?.exchanges[0]?.omitted.commands];
    assert.deepEqual(commands, [1, 1]);
  });

  it('ignores a message that is stored twice with the same uuid', async (t) => {
    const folder = await temporaryFolder(t);
    const question = claude.user('once');
    const answer = claude.says('yes');
    await writeFiles(folder, { [SESSION]: jsonl(question, answer, question, answer) });
    const { chats } = await readAll(claudeCode, folder);
    assert.deepEqual(talk(chats[0]), [['once', 'yes']]);
  });

  it('counts damaged lines and reads the rest', async (t) => {
    const folder = await temporaryFolder(t);
    const cutToolResult = '{"type":"user","toolUseResult":{"stdout":"cut o';
    await writeFiles(folder, {
      [SESSION]: `${jsonl(claude.user('q'))}{"type":"assis\n${jsonl(claude.says('a'))}${cutToolResult}`,
      'projects/-home-sam-course-project/empty.jsonl': '',
    });
    const { chats, report } = await readAll(claudeCode, folder);
    assert.deepEqual(chats.map(talk), [[['q', 'a']]]);
    assert.equal(report.damaged, 2);
    assert.equal(report.chatsWithoutPrompts, 1);
  });

  it('never shortens a long message', async (t) => {
    const folder = await temporaryFolder(t);
    const long = 'word '.repeat(400_000).trim();
    await writeFiles(folder, { [SESSION]: jsonl(claude.user(long), claude.says(long)) });
    const { chats } = await readAll(claudeCode, folder);
    assert.deepEqual(talk(chats[0]), [[long, long]]);
  });

  it('gives an entry the same id after the chat went on', async (t) => {
    const folder = await temporaryFolder(t);
    const records = [claude.user('q'), claude.says('a')];
    await writeFiles(folder, { [SESSION]: jsonl(...records) });
    const before = await readAll(claudeCode, folder);
    await writeFiles(folder, { [SESSION]: jsonl(...records, claude.user('q2')) });
    const after = await readAll(claudeCode, folder);
    assert.equal(before.chats[0]?.exchanges[0]?.id, after.chats[0]?.exchanges[0]?.id);
    assert.equal(before.chats[0]?.id, after.chats[0]?.id);
  });

  it('skips files that did not change since the first day', async (t) => {
    const folder = await temporaryFolder(t);
    await writeFiles(folder, { [SESSION]: jsonl(claude.user('q')) });
    const old = new Date('2026-01-01');
    await utimes(path.join(folder, SESSION), old, old);
    const { chats, report } = await readAll(claudeCode, folder, new Date('2026-06-01'));
    assert.equal(chats.length, 0);
    assert.equal(report.olderFiles, 1);
  });

  it('reports a missing history instead of failing', async (t) => {
    const { chats, report } = await readAll(claudeCode, await temporaryFolder(t));
    assert.equal(chats.length, 0);
    assert.equal(report.found, false);
  });
});

describe('Codex reader', () => {
  const session = jsonl(
    codexRecord.meta(),
    codexRecord.turn('gpt-5-codex'),
    codexRecord.user([
      '# AGENTS.md instructions for /x',
      '<environment_context>x</environment_context>',
    ]),
    codexRecord.user(['<environment_context>x</environment_context>', 'Fix the bug']),
    codexRecord.item({ type: 'reasoning' }),
    codexRecord.item({ type: 'function_call', name: 'shell' }),
    codexRecord.item({ type: 'function_call_output' }),
    codexRecord.says('Fixed.'),
    codexRecord.user(['<heartbeat>tick</heartbeat>']),
  );
  const expected = [['Fix the bug', 'Fixed.']];

  it('reads prompts and leaves out what Codex added', async (t) => {
    const folder = await temporaryFolder(t);
    await writeFiles(folder, { 'sessions/2026/11/03/rollout-1.jsonl': session });
    const { chats } = await readAll(codex, folder);
    assert.deepEqual(chats.map(talk), [expected]);
    const [exchange] = chats[0]?.exchanges ?? [];
    assert.equal(exchange?.model, 'gpt-5-codex');
    assert.equal(exchange.toolVersion, '0.99.0');
    assert.deepEqual(exchange.omitted, { thinking: 1, toolCalls: 1, automaticMessages: 1 });
    assert.equal(chats[0]?.omitted.automaticMessages, 1);
  });

  it('reads chats that Codex has compressed', { skip: !canReadZstd }, async (t) => {
    const folder = await temporaryFolder(t);
    await writeFiles(folder, {
      'sessions/rollout-1.jsonl.zst': zlib.zstdCompressSync(Buffer.from(session)),
      'archived_sessions/rollout-1.jsonl': session,
      'sessions/broken.jsonl.zst': Buffer.from('not zstd'),
    });
    const { chats, report } = await readAll(codex, folder);
    assert.deepEqual(chats.map(talk), [expected]);
    assert.equal(report.problems.length, 1);
  });

  it('leaves out chats that another chat started, and counts them', async (t) => {
    const folder = await temporaryFolder(t);
    await writeFiles(folder, {
      'sessions/a.jsonl': session,
      'sessions/b.jsonl': jsonl(
        codexRecord.meta({ id: 'child', parent_thread_id: 'codex-1', source: { subagent: 'x' } }),
        codexRecord.user(['do a part']),
      ),
    });
    const { chats } = await readAll(codex, folder);
    assert.deepEqual(chats.map(talk), [expected]);
    assert.equal(chats[0]?.omitted.subagentChats, 1);
  });

  it('separates the request from the list of files', async (t) => {
    const folder = await temporaryFolder(t);
    const text =
      '# Files mentioned by the user:\n\n## a.pdf: /tmp/a.pdf\n\n## My request for Codex:\nSummarise\n';
    await writeFiles(folder, {
      'sessions/a.jsonl': jsonl(codexRecord.meta(), codexRecord.user([text])),
    });
    const { chats } = await readAll(codex, folder);
    assert.deepEqual(talk(chats[0]), [['Summarise', '']]);
    assert.equal(chats[0]?.exchanges[0]?.omitted.attachments, 1);
  });

  it('gives different ids to prompts with the same time', async (t) => {
    const folder = await temporaryFolder(t);
    await writeFiles(folder, {
      'sessions/a.jsonl': jsonl(
        codexRecord.meta(),
        codexRecord.user(['one'], '2026-11-03T09:01:00Z'),
        codexRecord.user(['two'], '2026-11-03T09:01:00Z'),
      ),
    });
    const { chats } = await readAll(codex, folder);
    assert.equal(new Set(chats[0]?.exchanges.map((exchange) => exchange.id)).size, 2);
  });
});

describe('ChatGPT reader', () => {
  const message = (role: string, parts: unknown[], extra: object = {}): object => ({
    author: { role },
    create_time: 1_793_600_000,
    content: { content_type: 'text', parts },
    metadata: role === 'assistant' ? { model_slug: 'gpt-5' } : {},
    ...extra,
  });
  const conversation = {
    conversation_id: 'c1',
    title: 'Graphs',
    create_time: 1_793_600_000,
    current_node: 'a2',
    mapping: {
      root: { parent: null, message: null },
      sys: { parent: 'root', message: message('system', ['']) },
      q1: { parent: 'sys', message: message('user', ['What is BFS?']) },
      a1: { parent: 'q1', message: message('assistant', ['An old answer.']) },
      think: {
        parent: 'q1',
        message: message('assistant', [], { content: { content_type: 'thoughts', thoughts: [] } }),
      },
      call: { parent: 'think', message: message('assistant', ['code'], { recipient: 'python' }) },
      result: { parent: 'call', message: message('tool', ['42']) },
      a1b: { parent: 'result', message: message('assistant', ['Breadth-first search.']) },
      q2old: { parent: 'a1b', message: message('user', ['first wording']) },
      q2: {
        parent: 'a1b',
        message: message('user', [{ content_type: 'image_asset_pointer' }, 'And this?'], {
          metadata: { attachments: [{ name: 'x.png' }] },
        }),
      },
      a2: { parent: 'q2', message: message('assistant', ['A tree.']) },
    },
  };
  const expected = [
    ['What is BFS?', 'Breadth-first search.'],
    ['And this?', 'A tree.'],
  ];

  it('follows the branch that is shown and counts the others', async (t) => {
    const folder = await temporaryFolder(t);
    await writeFiles(folder, { 'conversations.json': JSON.stringify([conversation]) });
    const { chats } = await readAll(chatgpt, path.join(folder, 'conversations.json'));
    assert.deepEqual(chats.map(talk), [expected]);
    assert.deepEqual(chats[0]?.omitted, { abandonedBranches: 2, abandonedPrompts: 1 });
    assert.deepEqual(chats[0].exchanges[0]?.omitted, { thinking: 1, toolCalls: 1 });
    assert.deepEqual(chats[0].exchanges[1]?.omitted, { attachments: 1 });
    assert.equal(chats[0].exchanges[0].model, 'gpt-5');
    assert.equal(chats[0].title, 'Graphs');
  });

  it('reads a zip with split files and skips damaged chats', async (t) => {
    const folder = await temporaryFolder(t);
    const second = { ...conversation, conversation_id: 'c2', current_node: 'missing' };
    await writeFiles(folder, {
      'export.zip': makeZip({
        'photo.png': 'not a chat',
        'conversations-000.json': JSON.stringify([conversation, 7]),
        'conversations-001.json': `[${JSON.stringify(second)},{"cut":`,
      }),
    });
    const { chats, report } = await readAll(chatgpt, path.join(folder, 'export.zip'));
    assert.equal(chats.length, 2);
    // Without a usable pointer the newest message decides.
    assert.deepEqual(talk(chats[1]), expected);
    assert.equal(report.damaged, 2);
    assert.equal(report.files, 2);
  });

  it('explains what is wrong with the file', async (t) => {
    const folder = await temporaryFolder(t);
    await writeFiles(folder, {
      'other.zip': makeZip({ 'a.txt': 'x' }),
      'broken.zip': 'not a zip',
      'object.json': '{}',
    });
    const read = (name: string) => readAll(chatgpt, path.join(folder, name));
    await assert.rejects(read('other.zip'), /No conversations.json in other.zip/);
    await assert.rejects(read('broken.zip'), /Could not read the ChatGPT export/);
    await assert.rejects(read('object.json'), /not a chat export/);
    await assert.rejects(read('missing.zip'), /not found/);
  });
});

describe('readUserText', () => {
  const prompt = (text: string) => ({ kind: 'prompt', text, isCommand: false, files: 0 });

  it('removes added blocks at the ends only', () => {
    const added = '<system-reminder>a</system-reminder>';
    assert.deepEqual(readUserText(`${added}\n${added}\nHello\n${added}`), prompt('Hello'));
    const middle = `Why does ${added} appear here?`;
    assert.deepEqual(readUserText(middle), prompt(middle));
    assert.deepEqual(readUserText(added), { kind: 'app' });
  });

  it('keeps code and tags the person typed', () => {
    for (const text of ['<div>why?</div>', '<system-reminder> what is this?', '# My title\ntext']) {
      assert.deepEqual(readUserText(text), prompt(text));
    }
  });

  it('believes the tool when it says that a person typed the text', () => {
    const pasted = '<task-notification>what does this mean?</task-notification>';
    assert.deepEqual(readUserText(pasted, true), prompt(pasted));
    assert.deepEqual(readUserText(pasted), { kind: 'app' });
  });
});
