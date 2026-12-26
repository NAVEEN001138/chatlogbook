import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkDraft } from '../src/check.js';
import { parseDraft, serializeDraft, type Draft } from '../src/draft/draft.js';
import { mergeIntoDraft, type MergeInput } from '../src/draft/merge.js';
import type { Chat } from '../src/model.js';
import { Redactor } from '../src/redact/redactor.js';
import { BUILTIN_TEMPLATES } from '../src/template/builtin.js';

const chat = (id: string, ...talk: [string, string][]): Chat => ({
  id,
  source: 'codex',
  tool: 'Codex',
  title: '',
  folders: [],
  omitted: {},
  exchanges: talk.map(([prompt, output], index) => ({
    id: `${id}-${index}`,
    origin: `${id}-${index}`,
    at: new Date(Date.UTC(2026, 10, 1, 10, index)),
    model: 'm',
    toolVersion: '1',
    prompt,
    output,
    omitted: {},
  })),
});

const redactor = new Redactor({ home: '', username: '', words: [] });

function merge(previous: Draft | null, selected: Chat[], more: Partial<MergeInput> = {}) {
  return mergeIntoDraft({
    previous,
    found: selected.map(({ id, tool, omitted }) => ({ id, tool, omitted })),
    selected,
    searches: [],
    redact: (text) => redactor.redact(text),
    redaction: { on: true, ownWords: 0 },
    template: 'general',
    studentKeys: ['aim', 'reflection'],
    aboutKeys: ['name'],
    ...more,
  });
}

describe('collecting again', () => {
  it('creates student fields empty, always', () => {
    const { draft } = merge(null, [chat('a', ['q', 'long answer about my aim and reflection'])]);
    assert.deepEqual(draft.entries[0]?.student, { aim: '', reflection: '' });
    assert.deepEqual(draft.about, { name: '' });
  });

  it('keeps what the student wrote and adds the rest of the chat', () => {
    const { draft } = merge(null, [chat('a', ['q1', 'half'])]);
    const [entry] = draft.entries;
    assert.ok(entry);
    entry.student['aim'] = 'my own words';
    entry.include = false;
    draft.about['name'] = 'Sam';
    const next = merge(draft, [chat('a', ['q1', 'half and the rest'], ['q2', 'a2'])], {
      studentKeys: ['aim', 'reflection', 'verdict'],
    });
    assert.equal(next.draft.entries.length, 2);
    assert.equal(next.draft.entries[0]?.output, 'half and the rest');
    assert.deepEqual(next.draft.entries[0].student, {
      aim: 'my own words',
      reflection: '',
      verdict: '',
    });
    assert.equal(next.draft.entries[0].include, false);
    assert.equal(next.draft.about['name'], 'Sam');
    assert.deepEqual([next.summary.added, next.summary.updated], [1, 1]);
  });

  it('does not bring back text the student removed from a prompt', () => {
    const { draft } = merge(null, [chat('a', ['my friend Kim said', 'ok'])]);
    if (draft.entries[0]) draft.entries[0].prompt = 'my friend [hidden] said';
    const next = merge(draft, [chat('a', ['my friend Kim said', 'ok, and more'])]);
    assert.equal(next.draft.entries[0]?.prompt, 'my friend [hidden] said');
    assert.equal(next.summary.keptEdits, 1);
  });

  it('never deletes an entry, even when its chat is gone or shorter', () => {
    const { draft } = merge(null, [chat('a', ['q1', 'a1'], ['q2', 'a2']), chat('b', ['q3', 'a3'])]);
    const next = merge(draft, [chat('a', ['q1', 'a1'])]);
    assert.equal(next.draft.entries.length, 3);
    assert.equal(next.summary.notFound, 1);
    assert.deepEqual(next.draft, draft);
  });

  it('says so when entries deleted by hand come back', () => {
    const { draft } = merge(null, [chat('a', ['q1', 'a1'], ['q2', 'a2'])]);
    draft.entries.pop();
    const next = merge(draft, [chat('a', ['q1', 'a1'], ['q2', 'a2'])]);
    assert.equal(next.summary.restored, 1);
    assert.equal(next.draft.chats[0]?.prompts, 2);
  });

  it('skips a chat that is a copy of one collected earlier', () => {
    const answer = 'An answer that is long enough to recognise as the same one.';
    const { draft } = merge(null, [chat('a', ['question', answer])]);
    const next = merge(draft, [chat('b', ['question', answer])]);
    assert.equal(next.draft.entries.length, 1);
    assert.equal(next.draft.chats.find(({ id }) => id === 'b')?.status, 'copy');
  });

  it('hides private text and counts it for each entry', () => {
    const { draft } = merge(null, [chat('a', ['mail kim@uni.nl', 'wrote to kim@uni.nl'])]);
    assert.equal(draft.entries[0]?.prompt, 'mail [hidden: email]');
    assert.deepEqual(draft.entries[0].record.hidden, { email: 2 });
  });

  it('survives writing and reading, with a byte order mark', () => {
    const { draft } = merge(null, [chat('a', ['q "quoted" \\ \n 漢字', 'a1'])]);
    assert.deepEqual(parseDraft(`\uFEFF${serializeDraft(draft)}`, 'd.json'), draft);
  });
});

describe('time zones', () => {
  it('keeps the time zone of the draft when the computer has another one', () => {
    const { draft } = merge(null, [chat('a', ['q1', 'a1'])]);
    draft.timeZone = 'Asia/Kolkata';
    const next = merge(draft, [chat('a', ['q1', 'a1'], ['q2', 'a2'])]);
    assert.equal(next.draft.timeZone, 'Asia/Kolkata');
    assert.equal(next.draft.entries[1]?.date, '2026-11-01 15:31');
  });
});

describe('reading a draft edited by hand', () => {
  const { draft } = merge(null, [chat('a', ['q1', 'a1'], ['q2', 'a2'])]);

  it('names each mistake with its place', () => {
    const broken = structuredClone(draft) as unknown as { entries: Record<string, unknown>[] };
    Object.assign(broken.entries[0] ?? {}, { include: 'yes', prompt: 5, student: 'text' });
    Object.assign(broken, { timeZone: 'Amsterdam' });
    Object.assign(broken.entries[1] ?? {}, { id: draft.entries[0]?.id });
    assert.throws(
      () => parseDraft(JSON.stringify(broken), 'd.json'),
      (error: Error) =>
        [
          'entry 1: "include" must be true or false',
          'entry 1: "prompt" must be text',
          'entry 1, "student": must be a group',
          'entry 2: has the same "id"',
          'unknown "timeZone" "Amsterdam"',
        ].every((part) => error.message.includes(part)),
    );
  });

  it('refuses other files', () => {
    assert.throws(() => parseDraft('{}', 'd.json'), /not a draft/);
    assert.throws(() => parseDraft('{"format": ', 'd.json'), /not valid JSON/);
  });

  it('is not fooled by special key names', () => {
    const text = serializeDraft(draft).replace('"aim": ""', '"__proto__": "x", "aim": ""');
    assert.equal(({} as Record<string, unknown>)['x'], undefined);
    assert.equal(parseDraft(text, 'd.json').entries.length, 2);
  });
});

describe('checkDraft', () => {
  const [general] = BUILTIN_TEMPLATES;
  assert.ok(general);
  const messages = (draft: Draft): string[] =>
    checkDraft(draft, general, redactor).map(
      ({ level, where, message }) => `${level} ${where}: ${message}`,
    );

  it('lists empty fields, private text, unknown fields and edits', () => {
    const { draft } = merge(null, [chat('a', ['q1', 'a1'], ['q2', ''], ['q3', 'a3'])]);
    const [first, second, third] = draft.entries;
    assert.ok(first && second && third);
    first.include = false;
    second.student = { aim: 'ask kim@uni.nl', changes: 'none', reflection: 'good', extra: 'x' };
    third.output = 'changed';
    const found = messages(draft).join('\n');
    for (const part of [
      'fix about: still empty: name, course, assignment',
      'prompt 1 (',
      'entry 2 in the file), "aim": may contain private text (email)',
      '"extra" is filled in, but the template has no such field',
      'no answer was recorded',
      'still empty: aim, changes, reflection',
      'you edited the prompt or output',
      'note entries: 1 prompt left out',
    ]) {
      assert.ok(found.includes(part), `missing: ${part}\n${found}`);
    }
  });

  it('is satisfied with a complete draft', () => {
    const { draft } = merge(null, [chat('a', ['q1', 'a1'])]);
    draft.about = { name: 'S', course: 'C', assignment: 'A' };
    if (draft.entries[0]) draft.entries[0].student = { aim: 'a', changes: 'b', reflection: 'c' };
    assert.deepEqual(messages(draft), []);
  });
});
