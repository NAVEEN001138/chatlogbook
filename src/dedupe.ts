/**
 * Finds prompts that exist twice because a chat was forked, moved, or imported by another tool.
 * Asking two tools the same question is not a copy, so equal prompts are never enough: the answers
 * have to show the same origin as well.
 */

export interface Item {
  id: string;
  chat: string;
  source: string;
  /** Equal for the same message in a forked chat of the same tool. */
  origin: string;
  /** Milliseconds, or Infinity when the time is unknown. */
  time: number;
  prompt: string;
  output: string;
  /** Already in the draft: never reported as a copy. */
  pinned: boolean;
}

/** Shorter texts ("continue", "Done.") are often equal by chance. */
const MIN_LENGTH = 40;
/** Prompts in a row that must match before a shortened answer is accepted as evidence. */
const RUN = 3;
const SAME_MOMENT_MS = 5000;

/** Tools join the parts of a message in different ways, so white space does not count. */
const squash = (text: string): string => text.replace(/\s+/g, '');

interface Prepared extends Item {
  promptText: string;
  outputText: string;
}

/** Disjoint sets with path halving: copies of copies end up in one group. */
class Groups {
  private readonly parents = new Map<string, string>();

  find(id: string): string {
    let current = id;
    for (;;) {
      const parent = this.parents.get(current) ?? current;
      if (parent === current) return current;
      const grandparent = this.parents.get(parent) ?? parent;
      this.parents.set(current, grandparent);
      current = grandparent;
    }
  }

  join(a: string, b: string): void {
    this.parents.set(this.find(a), this.find(b));
  }
}

/** One answer holds the whole other answer, which must be long enough to mean something. */
function containsAnswer(a: Prepared, b: Prepared): boolean {
  const [short, long] =
    a.outputText.length <= b.outputText.length
      ? [a.outputText, b.outputText]
      : [b.outputText, a.outputText];
  return short.length >= MIN_LENGTH && long.includes(short);
}

/** The answers have a long line in common, as when an import kept only some parts of an answer. */
function sharesLine(a: Prepared, b: Prepared): boolean {
  const lines = new Set(a.output.split('\n').map(squash));
  return b.output.split('\n').some((line) => {
    const text = squash(line);
    return text.length >= MIN_LENGTH && lines.has(text);
  });
}

function pairs<T>(list: readonly T[], visit: (a: T, b: T) => void): void {
  list.forEach((a, index) => {
    for (const b of list.slice(index + 1)) visit(a, b);
  });
}

function groupBy<T>(list: readonly T[], keyOf: (item: T) => string): T[][] {
  return [...Map.groupBy(list, keyOf).values()].filter((group) => group.length > 1);
}

/** Joins single prompts: forks, exact copies, and messages stored twice in one chat. */
function joinSingles(items: readonly Prepared[], groups: Groups): void {
  for (const sameOrigin of groupBy(items, (item) => `${item.origin}\0${item.promptText}`)) {
    pairs(sameOrigin, (a, b) => {
      // A chat forked in the middle of an answer continues it; a retry gives a different one.
      if (a.outputText.startsWith(b.outputText) || b.outputText.startsWith(a.outputText)) {
        groups.join(a.id, b.id);
      }
    });
  }
  const long = items.filter(
    (item) => item.promptText.length + item.outputText.length >= MIN_LENGTH,
  );
  for (const samePrompt of groupBy(long, (item) => item.promptText)) {
    pairs(samePrompt, (a, b) => {
      const isCopy =
        a.chat === b.chat
          ? Math.abs(a.time - b.time) < SAME_MOMENT_MS && (!a.outputText || !b.outputText)
          : (a.outputText !== '' && a.outputText === b.outputText) ||
            (a.promptText.length >= MIN_LENGTH && containsAnswer(a, b));
      if (isCopy) groups.join(a.id, b.id);
    });
  }
}

/** Joins stretches of a chat that another chat repeats prompt for prompt. */
function joinRuns(items: readonly Prepared[], groups: Groups): void {
  const runs: Prepared[][] = [];
  for (const chat of Map.groupBy(items, (item) => item.chat).values()) {
    for (let i = 0; i + RUN <= chat.length; i++) runs.push(chat.slice(i, i + RUN));
  }
  const keyOf = (run: Prepared[]): string => run.map((item) => item.promptText).join('\0');
  const longRuns = runs.filter((run) => keyOf(run).length >= MIN_LENGTH);
  for (const sameRun of groupBy(longRuns, keyOf)) {
    pairs(sameRun, (first, second) => {
      if (first[0]?.chat === second[0]?.chat) return;
      const both = first.flatMap((a, i): [Prepared, Prepared][] => {
        const b = second[i];
        return b ? [[a, b]] : [];
      });
      const answered = both.filter(([a, b]) => a.outputText && b.outputText);
      const related = answered.filter(([a, b]) => containsAnswer(a, b) || sharesLine(a, b));
      if (related.length === 0 || related.length * 2 < answered.length) return;
      for (const [a, b] of both) groups.join(a.id, b.id);
    });
  }
}

/**
 * Which of the equal prompts stays. A copy cannot be older than its original, so the tool that
 * holds the earliest one is the real tool; within that tool the longest answer is the fullest.
 */
function chooseOriginal(group: readonly Prepared[]): Prepared | undefined {
  const earliest = group.toSorted((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0))[0];
  return group
    .filter((item) => item.source === earliest?.source)
    .reduce((best, item) => (item.output.length > best.output.length ? item : best));
}

/** Ids of the items that repeat another one. Items of a chat must be in the order they happened. */
export function findCopies(items: readonly Item[]): Set<string> {
  const prepared = items.map((item) => ({
    ...item,
    promptText: squash(item.prompt),
    outputText: squash(item.output),
  }));
  const groups = new Groups();
  joinSingles(prepared, groups);
  joinRuns(prepared, groups);

  const copies = new Set<string>();
  for (const group of groupBy(prepared, (item) => groups.find(item.id))) {
    const original = group.some((item) => item.pinned) ? undefined : chooseOriginal(group);
    for (const item of group) if (!item.pinned && item !== original) copies.add(item.id);
  }
  return copies;
}
