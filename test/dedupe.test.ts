import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findCopies, type Item } from '../src/dedupe.js';

const LONG = 'Explain step by step how a hash table handles two keys in one bucket';

const item = (id: string, prompt: string, output: string, more: Partial<Item> = {}): Item => ({
  id,
  chat: id.charAt(0),
  source: `tool-${id.charAt(0)}`,
  origin: id,
  time: Number(id.slice(1)) * 60_000,
  prompt,
  output,
  pinned: false,
  ...more,
});

const copies = (...items: Item[]): string[] => [...findCopies(items)].sort();

describe('findCopies', () => {
  it('finds the same prompt with the same answer, whatever the white space', () => {
    assert.deepEqual(
      copies(item('a1', LONG, 'It keeps\n\na list.'), item('b2', LONG, 'It keeps a list.')),
      ['b2'],
    );
  });

  it('keeps the same question asked to two tools that answered differently', () => {
    const questions = ['What is a stack?', 'And what is a queue?', LONG];
    const ask = (chat: string, answer: string): Item[] =>
      questions.map((question, i) =>
        item(`${chat}${i + 1}`, question, `${answer} number ${i}, in quite a few different words.`),
      );
    assert.deepEqual(copies(...ask('a', 'First tool'), ...ask('b', 'Another view')), []);
  });

  it('keeps short repeated messages', () => {
    assert.deepEqual(copies(item('a1', 'continue', 'Done.'), item('b2', 'continue', 'Done.')), []);
  });

  it('keeps a question that was asked again in the same chat', () => {
    const again = { chat: 'a', source: 'tool-a' };
    assert.deepEqual(copies(item('a1', LONG, ''), item('a2', LONG, 'Now an answer.', again)), []);
  });

  it('keeps the longer answer of a message in a forked chat', () => {
    const shared = { origin: 'same', source: 'tool', time: 5 };
    assert.deepEqual(
      copies(item('a1', 'q', 'Half of', shared), item('b1', 'q', 'Half of the answer', shared)),
      ['a1'],
    );
    // A retry after the fork is a different answer and stays.
    assert.deepEqual(copies(item('a1', 'q', 'One', shared), item('b1', 'q', 'Two', shared)), []);
  });

  it('finds an imported chat with shortened answers and keeps the original tool', () => {
    const line = 'This sentence is long enough to be a reliable sign of a copy.';
    const original = [1, 2, 3].map((n) =>
      item(`a${n}`, `question ${n} of my homework`, `${line}\nMore ${n}`),
    );
    const imported = [1, 2, 3].map((n) =>
      item(`b${n + 10}`, `question ${n} of my homework`, n === 3 ? '' : `Intro ${n}\n${line}`),
    );
    const extra = item('b20', 'a new question', 'a new answer');
    assert.deepEqual(copies(...imported, extra, ...original), ['b11', 'b12', 'b13']);
  });

  it('never drops every version, and never one that is already in the draft', () => {
    const versions = ['a1', 'b2', 'c3'].map((id) => item(id, LONG, 'The same answer everywhere.'));
    assert.deepEqual(copies(...versions), ['b2', 'c3']);
    const pinned = versions.map((version) => ({ ...version, pinned: version.id === 'c3' }));
    assert.deepEqual(copies(...pinned), ['a1', 'b2']);
  });
});
