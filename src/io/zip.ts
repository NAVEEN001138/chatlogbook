import type { Readable } from 'node:stream';
import { promisify } from 'node:util';
import * as yauzl from 'yauzl';

const openZip = promisify<string, yauzl.Options, yauzl.ZipFile>(yauzl.open);

/**
 * Yields a stream for each entry whose name `accept` allows, one after the other. Nothing is written to disk,
 * so an entry name can never escape a folder, and other entries (photos, for example) are skipped
 * without being unpacked. yauzl checks that an entry is not larger than the zip says.
 */
export async function* streamZipEntries(
  file: string,
  accept: (name: string) => boolean,
): AsyncGenerator<{ name: string; stream: Readable }> {
  const zip = await openZip(file, { lazyEntries: true, autoClose: false });
  try {
    const names: yauzl.Entry[] = [];
    await new Promise<void>((resolve, reject) => {
      zip.on('entry', (entry: yauzl.Entry) => {
        if (accept(entry.fileName)) names.push(entry);
        zip.readEntry();
      });
      zip.on('end', resolve);
      zip.on('error', reject);
      zip.readEntry();
    });
    names.sort((a, b) => a.fileName.localeCompare(b.fileName, 'en'));
    for (const entry of names) {
      const stream = await new Promise<Readable>((resolve, reject) => {
        zip.openReadStream(entry, (error: Error | null, opened: Readable | undefined) => {
          if (opened) resolve(opened);
          else reject(error ?? new Error('the zip entry could not be opened'));
        });
      });
      yield { name: entry.fileName, stream };
      stream.destroy();
    }
  } finally {
    zip.close();
  }
}
