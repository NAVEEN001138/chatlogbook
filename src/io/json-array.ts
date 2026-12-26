import { UserError } from '../errors.js';

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const OPEN_ARRAY = 0x5b;
const CLOSE_ARRAY = 0x5d;
const OPEN_OBJECT = 0x7b;
const CLOSE_OBJECT = 0x7d;
const COMMA = 0x2c;
const BYTE_ORDER_MARK = [0xef, 0xbb, 0xbf];

const isSpace = (byte: number): boolean =>
  byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09;

/**
 * Yields the raw bytes of each element of a top-level JSON array, one at a time. A chat export is
 * one array that can be hundreds of megabytes; this keeps only one element in memory. An element
 * larger than `maxBytes` comes back as `null`. Elements are not parsed here, so one damaged
 * element does not stop the rest.
 */
export async function* readJsonArray(
  stream: AsyncIterable<Buffer>,
  maxBytes: number,
): AsyncGenerator<Buffer | null> {
  let started = false;
  let ended = false;
  let depth = 0;
  let inString = false;
  let escaped = false;
  let parts: Buffer[] = [];
  let size = 0;
  let tooLong = false;

  const add = (bytes: Buffer): void => {
    size += bytes.length;
    if (size > maxBytes) {
      tooLong = true;
      parts = [];
    } else {
      parts.push(bytes);
    }
  };
  const take = (): Buffer | null | undefined => {
    const element = tooLong ? null : Buffer.concat(parts);
    parts = [];
    size = 0;
    tooLong = false;
    return element?.every(isSpace) ? undefined : element;
  };

  for await (const chunk of stream) {
    let i = 0;
    if (!started) {
      while (
        i < chunk.length &&
        (isSpace(chunk[i] ?? 0) || BYTE_ORDER_MARK.includes(chunk[i] ?? 0))
      )
        i++;
      if (i === chunk.length) continue;
      if (chunk[i] !== OPEN_ARRAY) {
        throw new UserError('this is not a chat export: the file should start with "["');
      }
      started = true;
      i++;
    }
    let from = i;
    for (; i < chunk.length && !ended; i++) {
      const byte = chunk[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (byte === BACKSLASH) escaped = true;
        else if (byte === QUOTE) inString = false;
      } else if (byte === QUOTE) {
        inString = true;
      } else if (byte === OPEN_OBJECT || byte === OPEN_ARRAY) {
        depth++;
      } else if (byte === CLOSE_OBJECT || (byte === CLOSE_ARRAY && depth > 0)) {
        depth--;
      } else if (depth === 0 && (byte === COMMA || byte === CLOSE_ARRAY)) {
        add(chunk.subarray(from, i));
        from = i + 1;
        const element = take();
        if (element !== undefined) yield element;
        if (byte === CLOSE_ARRAY) ended = true;
      }
    }
    if (ended) return;
    add(chunk.subarray(from));
  }
  if (!started) throw new UserError('the file is empty');
  // The array never closed: the download was cut off. Hand over the last piece, which will not
  // parse, so that the caller counts it as damaged.
  yield take() ?? null;
}
