import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { Redactor } from '../src/redact/redactor.js';
import { marker, type HiddenKind } from '../src/redact/rule.js';

/** Runs every line of `corpus/hide.txt` and `corpus/keep.txt`. To add a case, add a line. */

const redactor = new Redactor({ home: '/home/samdoe42', username: 'samdoe42', words: [] });
const redact = (text: string): string => redactor.redact(text).text;

const casesIn = (name: string): string[] =>
  readFileSync(new URL(`../../test/corpus/${name}`, import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '' && !/^##? /.test(line))
    .map((line) => line.replaceAll('⏎', '\n'));

const SECRET = /⟦([^|⟧]+)\|([^⟧]*)⟧/g;

/** Reports every wrong line at once, because one change often affects many. */
function check(cases: { input: string; expected: string }[]): void {
  const wrong = cases
    .map(({ input, expected }) => ({ expected, actual: redact(input) }))
    .filter(({ expected, actual }) => expected !== actual)
    .map(({ expected, actual }) => `expected ${expected}\n  actual ${actual}`);
  assert.equal(wrong.length, 0, `${wrong.length} of ${cases.length}\n${wrong.join('\n')}`);
}

describe('redaction corpus', () => {
  const hide = casesIn('hide.txt').map((line) => ({
    input: line.replace(SECRET, '$2'),
    expected: line.replace(SECRET, (_all, kind: string) => marker(kind as HiddenKind)),
  }));
  const keep = casesIn('keep.txt').map((line) => ({ input: line, expected: line }));

  it(`hides ${hide.length} secrets and nothing around them`, () => {
    assert.ok(hide.every(({ input, expected }) => input !== expected));
    check(hide);
  });

  it(`leaves ${keep.length} harmless lines alone`, () => {
    check(keep);
  });

  const missed = casesIn('missed.txt').map((line) => ({ input: line, expected: line }));

  it(`still misses ${missed.length} documented cases`, () => {
    check(missed);
  });

  it('changes nothing when it runs again on its own result', () => {
    check(hide.map(({ expected }) => ({ input: expected, expected })));
  });

  it('gives the same result for a line in the middle of a text', () => {
    // Look-behind and line starts must not depend on being at the start of the text.
    check(
      hide.map(({ input, expected }) => ({
        input: `First line\n${input}\nLast line`,
        expected: `First line\n${expected}\nLast line`,
      })),
    );
  });
});
