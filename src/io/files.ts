import { createReadStream } from 'node:fs';
import { readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import * as zlib from 'node:zlib';

/** Every file below `folder` whose name `accept` allows, in a stable order. Links are not followed. */
export async function findFiles(
  folder: string,
  accept: (name: string) => boolean,
): Promise<string[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && accept(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
}

export async function isFolder(target: string): Promise<boolean> {
  return stat(target).then(
    (info) => info.isDirectory(),
    () => false,
  );
}

export async function exists(target: string): Promise<boolean> {
  return stat(target).then(
    () => true,
    () => false,
  );
}

/** True when this version of Node can open `.zst` files (22.15 and later). */
export const canReadZstd = typeof zlib.createZstdDecompress === 'function';

/** Opens a file for streaming and unpacks it when the name ends in `.zst`. */
export function openStream(file: string): AsyncIterable<Buffer> {
  const raw = createReadStream(file, { highWaterMark: 256 * 1024 });
  if (!file.endsWith('.zst')) return raw as AsyncIterable<Buffer>;
  const unpacked = raw.pipe(zlib.createZstdDecompress());
  // pipe() does not pass errors on; without this a read error would never reach the caller.
  raw.on('error', (error) => unpacked.destroy(error));
  unpacked.on('close', () => raw.destroy());
  return unpacked as AsyncIterable<Buffer>;
}

/** On Windows a virus scanner or editor can hold the old file for a moment, so try again. */
async function replaceFile(from: string, to: string, attempts = 5): Promise<void> {
  try {
    await rename(from, to);
  } catch (error) {
    const { code = '' } = error as NodeJS.ErrnoException;
    if (attempts <= 1 || !['EPERM', 'EACCES', 'EBUSY'].includes(code)) throw error;
    await setTimeout(60);
    await replaceFile(from, to, attempts - 1);
  }
}

/**
 * Writes the whole file or nothing: a crash or a full disk never leaves half a draft behind.
 * The file is readable only by its owner where the system supports that.
 */
export async function writeFileSafely(file: string, content: string | Buffer): Promise<void> {
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, content, { mode: 0o600 });
    await replaceFile(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}
