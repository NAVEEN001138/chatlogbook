import assert from 'node:assert/strict';
import { readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
import { findFiles, writeFileSafely } from '../src/io/files.js';
import { readJsonArray } from '../src/io/json-array.js';
import { readLines } from '../src/io/lines.js';
import { temporaryFolder, writeFiles } from './helpers/history.js';

/** A stream that cuts the text into pieces of `size` bytes, to hit every possible border. */
const pieces = (text: string, size: number): Readable => {
  const bytes = Buffer.from(text);
  const parts: Buffer[] = [];
  for (let i = 0; i < bytes.length; i += size) parts.push(bytes.subarray(i, i + size));
  return Readable.from(parts);
};

async function collect<T>(source: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of source) items.push(item);
  return items;
}

const texts = (items: (Buffer | null)[]): (string | null)[] =>
  items.map((item) => item?.toString() ?? null);

describe('readLines', () => {
  it('gives the same lines wherever the stream is cut', async () => {
    const text = 'one\r\ntwo é 漢字 🎓\n\nlast without newline';
    for (let size = 1; size <= 12; size++) {
      const lines = texts(await collect(readLines(pieces(text, size), 1000)));
      assert.deepEqual(lines, ['one', 'two é 漢字 🎓', '', 'last without newline']);
    }
  });

  it('does not split at a Unicode line separator, which is legal inside JSON', async () => {
    const line = JSON.stringify({ text: 'a\u2028b\u2029c' });
    assert.deepEqual(texts(await collect(readLines(pieces(line, 5), 1000))), [line]);
  });

  it('reports a line over the limit and goes on with the next one', async () => {
    for (const size of [3, 1000]) {
      const lines = await collect(readLines(pieces(`ok\n${'x'.repeat(50)}\nfine`, size), 20));
      assert.deepEqual(texts(lines), ['ok', null, 'fine']);
    }
  });
});

describe('readJsonArray', () => {
  const elements = ['{"a":"]},[\\"{"}', '[1,[2]]', '"x,y\\\\"', '3', 'null'];

  it('splits at top-level commas only, wherever the stream is cut', async () => {
    const text = `\uFEFF [ ${elements.join(' , ')} ] `;
    for (let size = 1; size <= 9; size++) {
      const found = texts(await collect(readJsonArray(pieces(text, size), 1000)));
      assert.deepEqual(
        found.map((item) => item?.trim()),
        elements,
      );
    }
  });

  it('reads an empty array', async () => {
    assert.deepEqual(await collect(readJsonArray(pieces('[ ]', 1), 10)), []);
  });

  it('hands over the last piece of a file that was cut off', async () => {
    const found = texts(await collect(readJsonArray(pieces('[{"a":1},{"b":', 4), 100)));
    assert.deepEqual(found, ['{"a":1}', '{"b":']);
  });

  it('skips an element over the limit', async () => {
    const text = `[1,"${'x'.repeat(50)}",2]`;
    assert.deepEqual(texts(await collect(readJsonArray(pieces(text, 7), 20))), ['1', null, '2']);
  });

  it('refuses a file that is not an array', async () => {
    await assert.rejects(collect(readJsonArray(pieces('{"a":1}', 3), 100)), /not a chat export/);
    await assert.rejects(collect(readJsonArray(pieces('', 3), 100)), /empty/);
  });
});

describe('files', () => {
  it('finds files in all folders in a stable order', async (t) => {
    const folder = await temporaryFolder(t);
    await writeFiles(folder, { 'b/2.jsonl': '', 'a/deep/1.jsonl': '', 'a/skip.txt': '' });
    const found = await findFiles(folder, (name) => name.endsWith('.jsonl'));
    assert.deepEqual(
      found.map((file) => path.relative(folder, file).replaceAll('\\', '/')),
      ['a/deep/1.jsonl', 'b/2.jsonl'],
    );
  });

  it('leaves no temporary file behind when writing fails', async (t) => {
    const folder = await temporaryFolder(t);
    await writeFiles(folder, { 'taken/file.txt': '' });
    await assert.rejects(writeFileSafely(path.join(folder, 'taken'), 'x'));
    assert.deepEqual(await readdir(folder), ['taken']);
    await writeFile(path.join(folder, 'old.txt'), 'old');
    await writeFileSafely(path.join(folder, 'old.txt'), 'new');
    assert.deepEqual(await readdir(folder), ['old.txt', 'taken']);
  });
});
