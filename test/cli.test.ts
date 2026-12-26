import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DEFAULT_DRAFT } from '../src/commands/files.js';
import type { Draft } from '../src/draft/draft.js';
import { SOURCES } from '../src/sources/index.js';
import { readDocx } from './helpers/docx.js';
import { claude, jsonl, runIn, temporaryFolder, writeFiles } from './helpers/history.js';

// The sample log shows times in UTC, and this test must give the same log everywhere.
process.env['TZ'] = 'UTC';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const EXAMPLES = path.join(REPO, 'examples');
const example = (name: string): string => path.join(EXAMPLES, name);
const SAMPLE = [
  `--data=claude-code=${example('history/claude')}`,
  `--data=codex=${example('history/codex')}`,
  `--export=${example('chatgpt-export')}`,
];
const PROJECT = '--project=/home/sam/courses/cs101';

const readDraftIn = async (folder: string): Promise<Draft> =>
  JSON.parse(await readFile(path.join(folder, DEFAULT_DRAFT), 'utf8')) as Draft;

describe('the example in the README', () => {
  it('gives the draft and the log that ship in examples/', async (t) => {
    const cwd = await temporaryFolder(t);
    const first = await runIn(cwd, ['collect', '--all', PROJECT, ...SAMPLE]);
    assert.equal(first.code, 0, first.err);
    assert.match(first.err, /2 chats left out: no folder is recorded/);
    const second = await runIn(cwd, ['collect', '1add', ...SAMPLE]);
    assert.equal(second.code, 0, second.err);
    assert.equal((await runIn(cwd, ['check'])).code, 1);

    // Everything but the student's own words has to match the example.
    const collected = await readDraftIn(cwd);
    const shipped = JSON.parse(await readFile(example('ai-log.draft.json'), 'utf8')) as Draft;
    const withoutStudent = (draft: Draft): unknown => ({
      ...draft,
      about: Object.keys(draft.about),
      entries: draft.entries.map((entry) => ({ ...entry, include: null, student: null })),
    });
    assert.deepEqual(withoutStudent(collected), withoutStudent(shipped));
    assert.ok(collected.entries.every(({ student }) => Object.values(student).every((a) => !a)));

    await writeFile(path.join(cwd, DEFAULT_DRAFT), JSON.stringify(shipped));
    assert.equal((await runIn(cwd, ['check'])).code, 0);
    assert.equal((await runIn(cwd, ['render'])).code, 0);
    const read = (folder: string, name: string) => readFile(path.join(folder, name));
    assert.equal(
      (await read(cwd, 'ai-log.md')).toString(),
      (await read(EXAMPLES, 'ai-log.md')).toString().replaceAll('\r\n', '\n'),
    );
    const [mine, theirs] = await Promise.all(
      [cwd, EXAMPLES].map(async (folder) => readDocx(await read(folder, 'ai-log.docx'))),
    );
    assert.deepEqual(mine, theirs);
    const log = mine?.paragraphs.join('\n') ?? '';
    for (const secret of [
      'winter-Rose-42',
      'uni-city.nl',
      '/home/sam',
      'Birthday',
      'not something Sam',
    ]) {
      assert.ok(!log.includes(secret), secret);
    }
  });

  it('works with every template, also the course template', async (t) => {
    const cwd = await temporaryFolder(t);
    const draft = example('ai-log.draft.json');
    for (const template of ['utrecht-style', 'maastricht-style', example('course-template.json')]) {
      const args = [
        'render',
        draft,
        '--template',
        template,
        '--out',
        path.join(cwd, 'log'),
        '--force',
      ];
      const result = await runIn(cwd, args);
      assert.equal(result.code, 0, result.err);
    }
    const log = await readFile(path.join(cwd, 'log.md'), 'utf8');
    assert.match(log, /# CS101 AI-use log/);
    assert.match(log, /\*\*Verdict\*\*\n\n\*\\\[to complete\\\]\*/);
  });
});

describe('list', () => {
  it('shows matching chats and never their secrets', async (t) => {
    const cwd = await temporaryFolder(t);
    const all = await runIn(cwd, ['list', ...SAMPLE]);
    assert.equal(all.code, 0);
    assert.match(all.out, /4 chats with 7 prompts\./);
    assert.match(all.out, /Birthday cake/);
    assert.ok(!all.out.includes('/home/sam'));
    const some = await runIn(cwd, ['list', '--from=2026-11-04', '--to=2026-11-04', ...SAMPLE]);
    assert.match(some.out, /1 chat with 1 prompt\./);
    const codex = await runIn(cwd, ['list', '--source=codex', ...SAMPLE.slice(0, 2)]);
    assert.match(codex.out, /1 chat with 1 prompt\./);
    assert.deepEqual(await readdir(cwd), []);
  });

  it('cannot be made to steer the terminal by a chat', async (t) => {
    const cwd = await temporaryFolder(t);
    await writeFiles(cwd, {
      'home/.claude/projects/p/s.jsonl': jsonl(
        claude.user('\u001B[2J\u001B]0;evil\u0007hi\u202E!'),
      ),
    });
    const { out } = await runIn(cwd, ['list']);
    // eslint-disable-next-line no-control-regex -- looking for exactly these
    assert.ok(!/[\u0000-\u0009\u000B-\u001F\u202E]/.test(out), JSON.stringify(out));
    assert.match(out, /hi/);
  });

  it('says so when there is nothing', async (t) => {
    const { code, out } = await runIn(await temporaryFolder(t), ['list']);
    assert.equal(code, 0);
    assert.match(out, /No chats found/);
  });
});

describe('collect', () => {
  const history = {
    'home/.claude/projects/p/one.jsonl': jsonl(
      claude.user('ask Kim about sorting'),
      claude.says('ok'),
    ),
    'home/.claude/projects/p/two.jsonl': jsonl(
      claude.user('another subject', { timestamp: '2026-11-05T10:00:00Z' }),
    ),
  };

  it('lets the student pick from a list', async (t) => {
    const cwd = await temporaryFolder(t);
    await writeFiles(cwd, history);
    const { code, out, err } = await runIn(cwd, ['collect'], { answers: '9\n2\n' });
    assert.equal(code, 0, err);
    assert.match(out, /Please use numbers from 1 to 2/);
    const draft = await readDraftIn(cwd);
    assert.deepEqual(
      draft.entries.map((entry) => entry.prompt),
      ['another subject'],
    );
    assert.deepEqual(draft.chats.map((chat) => chat.status).sort(), ['included', 'left out']);
    for (const answers of ['\n', '']) {
      const stopped = await runIn(cwd, ['collect', '--out', 'x.json'], { answers });
      assert.equal(stopped.code, 2);
      assert.match(stopped.err, /Nothing chosen/);
    }
    assert.ok(!(await readdir(cwd)).includes('x.json'));
  });

  it('does not bring back own hidden words when they are forgotten', async (t) => {
    const cwd = await temporaryFolder(t);
    await writeFiles(cwd, { ...history, 'words.txt': '\uFEFFKim\r\n\r\n' });
    assert.equal((await runIn(cwd, ['collect', '--all', '--hide-file', 'words.txt'])).code, 0);
    assert.equal((await readDraftIn(cwd)).entries[0]?.prompt, 'ask [hidden: word] about sorting');
    const again = await runIn(cwd, ['collect', '--all']);
    assert.equal(again.code, 2);
    assert.match(again.err, /made with 1 own word/);
    assert.equal((await readDraftIn(cwd)).entries[0]?.prompt, 'ask [hidden: word] about sorting');
    assert.equal((await runIn(cwd, ['collect', '--all', '--forget-own-words'])).code, 0);
    assert.equal((await readDraftIn(cwd)).entries[0]?.prompt, 'ask Kim about sorting');
    assert.ok((await readdir(cwd)).includes(`${DEFAULT_DRAFT}.bak`));
  });

  it('remembers the template, also a course file in another folder', async (t) => {
    const cwd = await temporaryFolder(t);
    await writeFiles(cwd, {
      ...history,
      'course/cs101.json': await readFile(example('course-template.json')),
    });
    const args = ['collect', '--all', '--template', 'course/cs101.json', '--out', 'home/log.json'];
    assert.equal((await runIn(cwd, args)).code, 0);
    const { code, out } = await runIn(cwd, ['check', 'home/log.json']);
    assert.equal(code, 1);
    assert.match(out, /still empty: aim, verdict, evidence/);
  });

  it('needs a choice when nobody can answer', async (t) => {
    const cwd = await temporaryFolder(t);
    await writeFiles(cwd, history);
    const { code, err } = await runIn(cwd, ['collect']);
    assert.equal(code, 2);
    assert.match(err, /Name the chats to collect/);
  });
});

describe('render', () => {
  it('does not replace a log unless asked', async (t) => {
    const cwd = await temporaryFolder(t);
    await writeFiles(cwd, { 'ai-log.docx': 'my edited log' });
    const args = ['render', example('ai-log.draft.json'), '--out', 'ai-log.docx'];
    const refused = await runIn(cwd, args);
    assert.equal(refused.code, 2);
    assert.match(refused.err, /ai-log\.docx already exists/);
    assert.deepEqual(await readdir(cwd), ['ai-log.docx']);
    assert.equal((await runIn(cwd, [...args, '--force'])).code, 0);
    assert.deepEqual((await readdir(cwd)).sort(), ['ai-log.docx', 'ai-log.md']);
  });
});

describe('wrong use', () => {
  const cases: [string[], RegExp][] = [
    [['colect'], /Unknown command "colect"/],
    [['list', '--form', '2026-01-01'], /Unknown option '--form'[\s\S]*list --help/],
    [['list', '--from', '1 May'], /--from needs a real date/],
    [['list', '--from=2026-02-01', '--to=2026-01-01'], /must not be later/],
    [['list', '--source', 'gemini'], /Unknown source "gemini"/],
    [['list', '--source', 'chatgpt'], /needs --export/],
    [['list', '--export', 'nope.zip'], /not found/],
    [['list', '--data', 'codex'], /--data needs/],
    [['collect', 'abc', '--all'], /not both/],
    [['check', 'nope.json'], /does not exist/],
    [['render', '--format', 'pdf'], /Unknown format "pdf"/],
  ];
  for (const [args, message] of cases) {
    it(args.join(' '), async (t) => {
      const { code, err } = await runIn(await temporaryFolder(t), args);
      assert.equal(code, 2);
      assert.match(err, message);
    });
  }

  it('shows help for every command', async (t) => {
    const cwd = await temporaryFolder(t);
    for (const command of ['list', 'collect', 'check', 'render']) {
      const { code, out } = await runIn(cwd, [command, '--help']);
      assert.equal(code, 0);
      assert.match(out, new RegExp(`^Usage: chatlogbook ${command}`));
    }
    const { out } = await runIn(cwd, ['list', '--help']);
    for (const { id } of SOURCES) assert.ok(out.includes(id), id);
  });
});

it('contains no code that could use the network', async () => {
  const files = await readdir(path.join(REPO, 'src'), { recursive: true });
  for (const file of files.filter((name) => name.endsWith('.ts'))) {
    const code = await readFile(path.join(REPO, 'src', file), 'utf8');
    const network = /node:(?:https?|http2|net|tls|dgram|dns|child_process)|\bfetch\(|WebSocket/;
    assert.ok(!network.test(code), file);
  }
});
