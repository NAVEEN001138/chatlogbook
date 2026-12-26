import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SaxesParser } from 'saxes';
import { streamZipEntries } from '../../src/io/zip.js';

/**
 * Opens a Word file the way another program would: unzips it, checks every XML part with a strict
 * parser, and returns the text of each paragraph.
 */
export async function readDocx(
  content: Buffer,
): Promise<{ paragraphs: string[]; landscape: boolean; parts: string[] }> {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'chatlogbook-docx-'));
  try {
    const file = path.join(folder, 'log.docx');
    await writeFile(file, content);
    const paragraphs: string[] = [];
    const parts: string[] = [];
    let landscape = false;
    for await (const { name, stream } of streamZipEntries(file, (n) => /\.(xml|rels)$/.test(n))) {
      parts.push(name);
      const isBody = name === 'word/document.xml';
      let inText = false;
      const parser = new SaxesParser();
      parser.on('error', (error) => {
        throw new Error(`${name}: ${error.message}`);
      });
      parser.on('opentag', ({ name: tag, attributes }) => {
        if (!isBody) return;
        if (tag === 'w:p') paragraphs.push('');
        if (tag === 'w:t') inText = true;
        if (tag === 'w:pgSz') {
          landscape = Number(attributes['w:w']) > Number(attributes['w:h']);
        }
      });
      parser.on('closetag', ({ name: tag }) => {
        if (tag === 'w:t') inText = false;
      });
      parser.on('text', (text) => {
        if (isBody && inText) paragraphs.push(`${paragraphs.pop() ?? ''}${text}`);
      });
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(chunk as Buffer);
      parser.write(Buffer.concat(chunks).toString('utf8')).close();
    }
    return { paragraphs, landscape, parts };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
