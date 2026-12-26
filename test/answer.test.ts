import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it, type TestContext } from 'node:test';
import type { Draft } from '../src/draft/draft.js';
import { claude, converse, jsonl, runIn, temporaryFolder, writeFiles } from './helpers/history.js';

const DRAFT = 'ai-log.draft.json';

const readDraftIn = async (cwd: string): Promise<Draft> =>
  JSON.parse(await readFile(path.join(cwd, DRAFT), 'utf8')) as Draft;

/** A folder with a draft of three prompts, and a template with few questions. */
async function prepare(t: TestContext): Promise<string> {
  const cwd = await temporaryFolder(t);
  await writeFiles(cwd, {
    'home/.claude/projects/p/s.jsonl': jsonl(
      ...['first', 'second', 'third'].flatMap((word, index) => [
        claude.user(`${word} question \u001B[2J`, { timestamp: `2026-11-02T10:0${index}:00Z` }),
        claude.says(`${word} reply ${'and more '.repeat(200)}`),
      ]),
    ),
    'short.json': JSON.stringify({
      format: 'chatlogbook-template/1',
      name: 'short',
      title: 'Log',
      about: [
        { label: 'Name', key: 'name', required: true },
        { label: 'Group', key: 'group' },
      ],
      fields: [
        { label: 'Prompt', value: 'prompt' },
        { label: 'Output', value: 'output' },
        { label: 'Aim', value: 'student.aim', required: true, help: 'What did you want?' },
        { label: 'Verdict', value: 'student.verdict', required: true },
      ],
      closing: [{ label: 'Looking back', key: 'end', required: true }],
    }),
  });
  const { code, err } = await runIn(cwd, ['collect', '--all', '--template', 'short.json']);
  assert.equal(code, 0, err);
  return cwd;
}

const students = (draft: Draft): string[] =>
  draft.entries.map(({ student }) => `${student['aim'] ?? ''}|${student['verdict'] ?? ''}`);

describe('answer', () => {
  it('asks every question in the order of the log and saves each answer', async (t) => {
    const cwd = await prepare(t);
    const saved: string[] = [];
    const look = async (): Promise<void> => {
      saved.push(...students(await readDraftIn(cwd)).slice(0, 1));
    };
    const { code, out, err } = await converse(
      cwd,
      ['answer'],
      ['Sam\n', '\n', 'a1\n', look, 'v1\n', look, 'a2\n', 'v2\n', 'a3\n', 'v3\n', 'fine\n'],
    );
    assert.equal(code, 0, err);
    assert.deepEqual(saved, ['a1|', 'a1|v1']);
    const draft = await readDraftIn(cwd);
    assert.deepEqual(students(draft), ['a1|v1', 'a2|v2', 'a3|v3']);
    assert.deepEqual(draft.about, { name: 'Sam', group: '', end: 'fine' });
    assert.match(out, /8 empty answers and 1 optional one/);
    assert.match(out, /Group \(optional\)/);
    assert.match(out, /Prompt 2 of 3, 2026-11-02 1\d:01|Prompt 2 of 3, 2026-11-0\d \d\d:\d1/);
    assert.match(out, /Prompt: second question\nOutput: second reply and more/);
    assert.match(out, /Aim: What did you want\?/);
    assert.match(out, /Everything required has an answer/);
    assert.ok(!out.includes('\u001B'), 'a chat must not steer the terminal');
    assert.ok(Math.max(...out.split('\n').map((line) => line.length)) < 400);
    assert.deepEqual((await readdir(cwd)).sort(), [DRAFT, 'home', 'short.json']);
  });

  it('never writes an answer of its own', async (t) => {
    const cwd = await prepare(t);
    const before = await readFile(path.join(cwd, DRAFT), 'utf8');
    const { code, out } = await converse(cwd, ['answer'], Array<string>(12).fill('\n'));
    assert.equal(code, 0);
    assert.match(out, /Still open: 8 empty answers/);
    assert.equal(await readFile(path.join(cwd, DRAFT), 'utf8'), before);
  });

  it('stops at /quit or closed input and goes on where it was', async (t) => {
    const cwd = await prepare(t);
    await converse(cwd, ['answer'], ['Sam\n', 'B\n', 'a1\n', '/quit\n']);
    const closed = await converse(cwd, ['answer'], ['v1\n']);
    assert.equal(closed.code, 0);
    assert.match(closed.out, /Still open/);
    assert.deepEqual(students(await readDraftIn(cwd)), ['a1|v1', '|', '|']);
  });

  it('goes back, shows the answer and keeps or replaces it', async (t) => {
    const cwd = await prepare(t);
    const { out } = await converse(
      cwd,
      ['answer'],
      ['Sam\n', '\n', 'a1\n', '/back\n', 'better\n', 'v1\n', '/back\n', '\n', '/quit\n'],
    );
    assert.match(out, /Your answer now: a1/);
    assert.deepEqual(students(await readDraftIn(cwd)), ['better|v1', '|', '|']);
  });

  it('repeats an answer only when told to, and never over another answer', async (t) => {
    const cwd = await prepare(t);
    const { out } = await converse(
      cwd,
      ['answer'],
      ['S\n', '\n', '/same\n', 'mine\n', 'v1\n', '/same x\n', '/same 5\n', '/quit\n'],
    );
    assert.match(out, /no earlier answer of yours/);
    assert.match(out, /\/same uses your answer from prompt 1/);
    assert.match(out, /Write a number after \/same/);
    assert.match(out, /Used for 2 prompts: mine/);
    assert.deepEqual(students(await readDraftIn(cwd)), ['mine|v1', 'mine|', 'mine|']);
  });

  it('leaves a prompt out and takes it back', async (t) => {
    const cwd = await prepare(t);
    await converse(cwd, ['answer'], ['S\n', '\n', '/out\n', 'a2\n', '/quit\n']);
    let draft = await readDraftIn(cwd);
    assert.deepEqual(
      draft.entries.map((entry) => entry.include),
      [false, true, true],
    );
    assert.deepEqual(students(draft), ['|', 'a2|', '|']);
    // The first open question is now the verdict of prompt 2; the question before the aim is about prompt 1.
    const { out } = await converse(
      cwd,
      ['answer'],
      ['\n', '/back\n', '/back\n', '/in\n', 'a1\n', '/quit\n'],
    );
    assert.match(out, /Prompt 1 of 3 \(left out\)/);
    draft = await readDraftIn(cwd);
    assert.equal(draft.entries[0]?.include, true);
  });

  it('takes pasted lines as one answer', async (t) => {
    const cwd = await prepare(t);
    await converse(cwd, ['answer'], ['S\n', '\n', 'one\ntwo\n\nthree\n', '//slash\n', '/quit\n']);
    assert.deepEqual(students(await readDraftIn(cwd))[0], 'one\ntwo\n\nthree|/slash');
  });

  it('works with the editing keys of a real terminal', async (t) => {
    const cwd = await prepare(t);
    // Backspace, and a paste whose last line still waits for Enter.
    const { code } = await converse(
      cwd,
      ['answer'],
      ['Samx\u007F\r', '\r', ['one\rtwo', ' and more\r'], '/quit\r'],
      { isTerminal: true },
    );
    assert.equal(code, 0);
    const draft = await readDraftIn(cwd);
    assert.equal(draft.about['name'], 'Sam');
    assert.equal(draft.entries[0]?.student['aim'], 'one\ntwo and more');
  });

  it('shows a whole message, and explains itself', async (t) => {
    const cwd = await prepare(t);
    const { out } = await converse(
      cwd,
      ['answer'],
      ['/show\n', '/help\n', '/what\n', 'me@uni.nl\n', '\n', '/show\n', '/quit\n'],
    );
    assert.match(out, /not about a prompt/);
    assert.match(out, /Unknown command \/what/);
    assert.match(out, /may contain private text \(email\)/);
    assert.match(out, /first question \[U\+001B\]\[2J/);
    assert.ok(out.includes('and more '.repeat(200).trim()));
  });

  it('does not overwrite a draft that another program changed', async (t) => {
    const cwd = await prepare(t);
    const edit = (): Promise<void> => writeFile(path.join(cwd, DRAFT), 'edited elsewhere');
    const { code, err } = await converse(cwd, ['answer'], ['S\n', edit, 'my group\n']);
    assert.equal(code, 2);
    assert.match(err, /another program changed it/);
    assert.match(err, /not saved: my group/);
    assert.equal(await readFile(path.join(cwd, DRAFT), 'utf8'), 'edited elsewhere');
  });

  it('needs a terminal', async (t) => {
    const cwd = await prepare(t);
    const { code, err } = await runIn(cwd, ['answer']);
    assert.equal(code, 2);
    assert.match(err, /needs a terminal/);
  });
});
