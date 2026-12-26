import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Lexer, type Token, type Tokens } from 'marked';
import { DRAFT_FORMAT, type Draft, type DraftEntry } from '../src/draft/draft.js';
import { textHash } from '../src/draft/merge.js';
import { renderDocx } from '../src/render/docx.js';
import { buildLog, SELF_REPORT } from '../src/render/log.js';
import { renderMarkdown } from '../src/render/markdown.js';
import { BUILTIN_TEMPLATES } from '../src/template/builtin.js';
import type { Template } from '../src/template/template.js';
import { readDocx } from './helpers/docx.js';

const entry = (prompt: string, output: string, more: Partial<DraftEntry> = {}): DraftEntry => ({
  id: `${prompt.slice(0, 5)}${output.length}${Math.random()}`,
  date: '2026-11-02 10:00',
  tool: 'Codex 1',
  model: 'm',
  include: true,
  student: {},
  prompt,
  output,
  record: {
    chat: 'c1',
    source: 'codex',
    origin: '',
    at: '',
    textHash: textHash(prompt, output),
    hidden: {},
    omitted: {},
  },
  ...more,
});

const draftOf = (entries: DraftEntry[], more: Partial<Draft> = {}): Draft => ({
  format: DRAFT_FORMAT,
  help: [],
  template: 'general',
  timeZone: 'Europe/Amsterdam',
  about: {},
  redaction: { on: true, ownWords: 0 },
  searches: [],
  chats: [
    { id: 'c1', tool: 'Codex', status: 'included', prompts: entries.length, omitted: {} },
    { id: 'c2', tool: 'Codex', status: 'left out', prompts: 0, omitted: { subagentChats: 9 } },
    { id: 'c3', tool: 'Codex', status: 'copy', prompts: 0, omitted: {} },
  ],
  entries,
  ...more,
});

const template = (name: string): Template => {
  const found = BUILTIN_TEMPLATES.find((candidate) => candidate.name === name);
  assert.ok(found);
  return found;
};
const markdown = (draft: Draft, name = 'general'): string =>
  renderMarkdown(buildLog(draft, template(name)));

/** Text that tries to break out of whatever surrounds it. */
const HOSTILE = [
  '# Heading',
  '| a | b |',
  '| --- | --- |',
  '```js',
  'code',
  '```',
  '`````',
  '</td></table><script>alert(1)</script><!--',
  '[link](javascript:alert(1)) ![img](http://x/y.png)',
  '- list',
  '1. number',
  '> quote',
  'Title',
  '=====',
  '---',
  '    indented',
  '\\| back\\slash \\',
  '&lt; &amp; $x$ ~~no~~ **bold** _it_ <b>',
  '~~~',
].join('\n');

const walk = (tokens: Token[]): Token[] =>
  tokens.flatMap((token) => {
    const inner: Token[] = ('tokens' in token && token.tokens) || [];
    if (token.type !== 'table') return [token, ...walk(inner)];
    const { header, rows } = token as Tokens.Table;
    const cells = [header, ...rows].flat();
    return [token, ...walk(cells.flatMap((cell) => cell.tokens))];
  });

/** What a reader sees: text of all inline tokens, with line breaks and entities resolved. */
const visible = (tokens: Token[]): string =>
  tokens
    .map((token) => {
      if (token.type === 'br' || (token.type === 'html' && token.raw === '<br>')) return '\n';
      const inner: Token[] = ('tokens' in token && token.tokens) || [];
      if (inner.length > 0) return visible(inner);
      return 'text' in token && typeof token.text === 'string' ? token.text : '';
    })
    .join('')
    .replaceAll('\n\n', '\n')
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&lt;', '<')
    .replaceAll('&amp;', '&');

describe('what every log says', () => {
  it('contains the fixed sentence, the counts and the omissions', () => {
    const shown = entry('q', 'a');
    shown.record.omitted = { toolCalls: 3, attachments: 1 };
    shown.record.hidden = { email: 2 };
    const edited = entry('q2', 'a2', { output: 'changed by the student' });
    const draft = draftOf([shown, entry('x', 'y', { include: false }), edited]);
    const [chat] = draft.chats;
    if (chat) chat.prompts = 5;
    for (const { name } of BUILTIN_TEMPLATES) {
      const log = markdown(draft, name);
      for (const part of [
        SELF_REPORT,
        'Chats found: 3. Included: 1. Left out: 2 (1 copy of an included chat).',
        // One switched off and two deleted from the file.
        'Prompts in this log: 2. Left out by the student: 3.',
        'tool calls and their results: 3',
        'thinking (hidden reasoning) blocks: 0',
        'abandoned branches (edited or regenerated messages): 0',
        'attachments and images: 1',
        'email: 2',
        'edited after it was collected: 1',
      ]) {
        assert.ok(log.includes(part), `${name} misses: ${part}\n${log}`);
      }
      // Omissions of a chat that is not in the log say nothing about the log.
      assert.ok(!log.includes('sub-agent'));
    }
    assert.equal(
      SELF_REPORT,
      'This is a self-report. It does not prove authorship or completeness.',
    );
  });

  it('counts what belongs to a prompt that was switched off', () => {
    const off = entry('x', 'y', { include: false });
    off.record.omitted = { attachments: 1, toolCalls: 4 };
    const draft = draftOf([entry('q', 'a'), off]);
    assert.match(markdown(draft), /attachments and images: 1\n/);
    assert.match(markdown(draft), /tool calls and their results: 4\n/);
    assert.doesNotMatch(markdown(draft), /not counted here/);
    // What a deleted prompt had is unknown, and the log has to say so.
    const [chat] = draft.chats;
    if (chat) chat.prompts = 3;
    assert.match(markdown(draft), /not counted here: what belonged to prompts deleted/);
  });

  it('names the time zone once', () => {
    const log = markdown(draftOf([entry('q', 'a')]));
    assert.equal(log.split('Europe/Amsterdam').length, 2);
  });

  it('says what was searched, once for each tool', () => {
    const search = { from: '', to: '', oneProject: false, damaged: 0, result: 'searched' as const };
    const log = markdown(
      draftOf([entry('q', 'a')], {
        redaction: { on: false, ownWords: 0 },
        searches: [
          { ...search, source: 'a', tool: 'A', from: '2026-11-01', damaged: 2 },
          { ...search, source: 'a', tool: 'A', oneProject: true },
          { ...search, source: 'b', tool: 'B', result: 'not searched' },
          { ...search, source: 'd', tool: 'D', oneProject: true },
          { ...search, source: 'd', tool: 'D' },
          { ...search, source: 'c', tool: 'C', result: 'nothing found' },
        ],
      }),
    );
    assert.match(log, /A: searched \(from 2026-11-01; all dates, one project folder\)\. 2 damaged/);
    assert.match(log, /D: searched \(all dates\)\./);
    assert.match(log, /B: not searched\./);
    assert.match(log, /C: no history found\./);
    assert.match(log, /hiding of private text was switched off/);
  });

  it('marks what the student has not written', () => {
    assert.equal(markdown(draftOf([entry('q', 'a')])).split('to complete').length - 1, 6);
    assert.match(markdown(draftOf([])), /contains no prompts/);
  });
});

describe('characters that hide something', () => {
  const attack = 'gpj.\u202Eexe\u0000 \u0007bell \u2067isolate\u2069 \u001B[31mred';
  const shown = 'gpj.[U+202E]exe[U+0000] [U+0007]bell [U+2067]isolate[U+2069] [U+001B][31mred';
  const harmless = '👩‍💻 👨‍👩‍👧 مرحبا\u200F! שלום\u200E می‌خواهم क्‍ष\ttab';

  it('are visible in Markdown, in code blocks, tables and answers', () => {
    const student = { aim: attack, changes: 'x', reflection: harmless };
    for (const { name } of BUILTIN_TEMPLATES) {
      const log = markdown(
        draftOf([entry(attack, harmless, { student })], { about: { name: attack } }),
        name,
      );
      // eslint-disable-next-line no-control-regex -- looking for exactly these
      assert.ok(!/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/.test(log));
      const tokens = walk(new Lexer().lex(log));
      const tables = tokens.filter((token) => token.type === 'table') as Tokens.Table[];
      const codes = tokens.filter((token) => token.type === 'code') as Tokens.Code[];
      // The Utrecht layout shows short messages inside its table.
      const cells = tables.at(-1)?.rows[0]?.slice(3, 5) ?? [];
      const messages =
        name === 'utrecht-style'
          ? cells.map((cell) => visible(cell.tokens))
          : codes.map((token) => token.text);
      assert.deepEqual(messages, [shown, harmless]);
      const [about] = tables;
      assert.equal(visible(about?.rows[0]?.[1]?.tokens ?? []), shown);
      assert.ok(log.includes(harmless.trimEnd()));
    }
  });

  it('are visible in Word', async () => {
    const log = buildLog(draftOf([entry(attack, harmless)]), template('general'));
    const { paragraphs } = await readDocx(await renderDocx(log));
    assert.ok(paragraphs.includes(shown));
    assert.ok(paragraphs.includes(harmless));
  });
});

describe('Markdown', () => {
  it('shows hostile text unchanged and creates no markup from it', () => {
    const student = { aim: HOSTILE, changes: HOSTILE, reflection: HOSTILE };
    const draft = draftOf([entry(HOSTILE, HOSTILE, { student })], { about: { name: HOSTILE } });
    for (const { name } of BUILTIN_TEMPLATES) {
      const tokens = new Lexer().lex(markdown(draft, name));
      const all = walk(tokens);
      const headings = all.filter((token) => token.type === 'heading').map(({ raw }) => raw.trim());
      assert.ok(
        headings.every((heading) => !/Heading|Title|Label/.test(heading)),
        headings.join('\n'),
      );
      // A bare web address may become clickable. It must still show where it goes.
      const links = all.filter((token) => token.type === 'link') as Tokens.Link[];
      assert.ok(links.every(({ text, href }) => text === href));
      for (const type of ['image', 'blockquote', 'del', 'hr']) {
        assert.equal(all.filter((token) => token.type === type).length, 0, `${name}: ${type}`);
      }
      const html = all.filter((token) => token.type === 'html').map(({ raw }) => raw.trim());
      assert.ok(
        html.every((raw) => raw === '<br>'),
        html.join('\n'),
      );

      const messages = all
        .filter((token) => token.type === 'code')
        .map((token) => (token as Tokens.Code).text);
      assert.deepEqual(messages, [HOSTILE, HOSTILE], name);
      const [about] = all.filter((token) => token.type === 'table') as Tokens.Table[];
      assert.equal(visible(about?.rows[0]?.[1]?.tokens ?? []), HOSTILE, name);
    }
  });

  it('keeps short messages in the table and moves long ones to the end in full', () => {
    const long = 'A long answer. '.repeat(200).trim();
    const log = markdown(draftOf([entry('short | one', long)]), 'utrecht-style');
    const tokens = new Lexer().lex(log);
    const table = tokens.filter((token) => token.type === 'table').at(-1) as Tokens.Table;
    assert.equal(table.rows[0]?.length, 6);
    assert.equal(visible(table.rows[0][3]?.tokens ?? []), 'short | one');
    assert.equal(
      visible(table.rows[0][4]?.tokens ?? []),
      'See "Output, prompt 1" under "Full texts"',
    );
    const code = tokens.find((token) => token.type === 'code');
    assert.equal((code as Tokens.Code).text, long);
  });
});

describe('Word', () => {
  it('is a valid file that holds every character of very long messages', async () => {
    const long = Array.from({ length: 5000 }, (_, i) => `line ${i} <&> "x" 漢字 🎓`).join('\n');
    const oneLine = 'x'.repeat(300_000);
    for (const name of ['general', 'utrecht-style']) {
      const log = buildLog(draftOf([entry(long, oneLine)]), template(name));
      const { paragraphs, landscape } = await readDocx(await renderDocx(log));
      const text = paragraphs.join('\n');
      assert.ok(text.includes(long), name);
      assert.ok(paragraphs.includes(oneLine), name);
      assert.ok(text.includes(SELF_REPORT), name);
      assert.equal(landscape, name === 'utrecht-style');
    }
  });

  it('shows characters that XML cannot hold', async () => {
    const draft = draftOf([entry('a\u0000b\u001Bc\uD800d\uFFFFe', HOSTILE)]);
    const { paragraphs } = await readDocx(await renderDocx(buildLog(draft, template('general'))));
    assert.ok(paragraphs.includes('a[U+0000]b[U+001B]c\uFFFDd[U+FFFF]e'));
    assert.ok(paragraphs.join('\n').includes(HOSTILE));
  });
});
