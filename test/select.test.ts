import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseSelection } from '../src/commands/picker.js';
import { formatLocal, parseDay } from '../src/dates.js';
import type { Chat } from '../src/model.js';
import { filterChat } from '../src/select.js';

const chat = (folder: string | null, ...days: number[]): Chat => ({
  id: 'x',
  source: 's',
  tool: 't',
  title: '',
  folders: folder === null ? [] : [folder],
  omitted: {},
  exchanges: days.map((day) => ({
    id: String(day),
    origin: String(day),
    at: new Date(2026, 10, day, 12),
    model: '',
    toolVersion: '',
    prompt: 'p',
    output: 'o',
    omitted: {},
  })),
});

describe('filterChat', () => {
  it('matches the project folder and folders below it', () => {
    const matches = (folder: string, project: string, platform: NodeJS.Platform): boolean =>
      filterChat(chat(folder, 1), { project: [project] }, platform) !== null;
    assert.ok(matches('/home/sam/cs', '/home/sam/cs', 'linux'));
    assert.ok(matches('/home/sam/cs/a/b', '/home/sam/cs/', 'linux'));
    assert.ok(!matches('/home/sam/cs2', '/home/sam/cs', 'linux'));
    assert.ok(!matches('/home/sam/CS', '/home/sam/cs', 'linux'));
    assert.ok(matches('c:\\Work\\CS\\x', 'C:/work/cs', 'win32'));
    assert.ok(matches('C:\\Work', 'C:\\', 'win32'));
    assert.ok(matches('/any/where', '/', 'linux'));
  });

  it('lets chats without a folder pass, for the caller to judge', () => {
    assert.notEqual(filterChat(chat(null, 1), { project: ['/x'] }), null);
  });

  it('keeps only prompts of the chosen days, both days included', () => {
    const from = parseDay('2026-11-02', 'start', '--from');
    const to = parseDay('2026-11-03', 'end', '--to');
    const kept = filterChat(chat(null, 1, 2, 3, 4), { from, to });
    assert.deepEqual(
      kept?.exchanges.map((exchange) => exchange.id),
      ['2', '3'],
    );
    assert.equal(filterChat(chat(null, 1, 4), { from, to }), null);
  });
});

describe('dates', () => {
  it('refuses days that do not exist and other notations', () => {
    for (const text of ['2026-02-30', '2026-13-01', '02-11-2026', 'yesterday', '']) {
      assert.throws(() => parseDay(text, 'start', '--from'), /--from needs a real date/);
    }
  });

  it('writes local time', () => {
    assert.equal(formatLocal(new Date(2026, 0, 5, 9, 7)), '2026-01-05 09:07');
    assert.equal(formatLocal(null), '');
  });
});

describe('parseSelection', () => {
  it('reads numbers and ranges', () => {
    assert.deepEqual(parseSelection('3, 1-2 2', 5), [1, 2, 3]);
  });
  it('refuses anything else', () => {
    for (const answer of ['0', '6', '4-2', 'all', '1-', '', '1;2', '1-9999999']) {
      assert.equal(parseSelection(answer, 5), null, answer);
    }
  });
});
