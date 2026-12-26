const NEWLINE = 0x0a;
const CARRIAGE_RETURN = 0x0d;

/** A line without its line ending, or `null` for a line that was longer than the limit. */
export type Line = Buffer | null;

/**
 * Splits a byte stream into lines without decoding them, so callers can look at the raw bytes and
 * only pay for the lines they need. At most one line is held in memory, and never more than
 * `maxBytes` of it: a file without line breaks cannot fill the memory.
 */
export async function* readLines(
  stream: AsyncIterable<Buffer>,
  maxBytes: number,
): AsyncGenerator<Line> {
  let pending: Buffer[] = [];
  let pendingBytes = 0;
  let tooLong = false;

  const finish = (tail: Buffer): Line => {
    const oversize = tooLong || pendingBytes + tail.length > maxBytes;
    const line = pending.length ? Buffer.concat([...pending, tail]) : tail;
    pending = [];
    pendingBytes = 0;
    tooLong = false;
    if (oversize) return null;
    return line.at(-1) === CARRIAGE_RETURN ? line.subarray(0, -1) : line;
  };

  for await (const chunk of stream) {
    let start = 0;
    for (;;) {
      const end = chunk.indexOf(NEWLINE, start);
      if (end < 0) break;
      yield finish(chunk.subarray(start, end));
      start = end + 1;
    }
    const rest = chunk.subarray(start);
    if (rest.length === 0) continue;
    if (tooLong || pendingBytes + rest.length > maxBytes) {
      tooLong = true;
      pending = [];
      pendingBytes = 0;
    } else {
      pending.push(rest);
      pendingBytes += rest.length;
    }
  }
  if (tooLong || pendingBytes > 0) yield finish(Buffer.alloc(0));
}
