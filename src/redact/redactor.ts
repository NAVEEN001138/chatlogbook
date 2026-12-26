import { personalRules, type Person } from './personal.js';
import { namedSecrets } from './named.js';
import { NUMBER_RULES } from './numbers.js';
import { marker, type HiddenCounts, type Rule, type Scanner, type Span } from './rule.js';
import { cookies, SECRET_RULES } from './secrets.js';

/** How much text before a match a rule may look at. */
const CONTEXT_CHARACTERS = 60;

export interface Redacted {
  text: string;
  hidden: HiddenCounts;
}

const scannerOf = (rule: Rule): Scanner =>
  function* (text): Generator<Span> {
    if (rule.onlyIf && !rule.onlyIf.test(text)) return;
    for (const match of text.matchAll(rule.regex)) {
      const before = text.slice(Math.max(0, match.index - CONTEXT_CHARACTERS), match.index);
      if (rule.accept && !rule.accept(match, before)) continue;
      const [start, end] = match.indices?.groups?.['secret'] ?? [
        match.index,
        match.index + match[0].length,
      ];
      yield { start, end, kind: rule.kind };
    }
  };

function hide(text: string, scanner: Scanner, hidden: HiddenCounts): string {
  let result = '';
  let position = 0;
  for (const { start, end, kind } of scanner(text)) {
    result += text.slice(position, start) + marker(kind);
    position = end;
    hidden[kind] = (hidden[kind] ?? 0) + 1;
  }
  return position === 0 ? text : result + text.slice(position);
}

/**
 * Hides private text and leaves a visible marker for each part. It finds known patterns only, so
 * it can miss things: the student still has to read the log.
 */
export class Redactor {
  private readonly scanners: readonly Scanner[];

  constructor(person: Person) {
    this.scanners = [
      ...SECRET_RULES.map(scannerOf),
      cookies,
      namedSecrets,
      ...NUMBER_RULES.map(scannerOf),
      ...personalRules(person).map(scannerOf),
    ];
  }

  redact(text: string): Redacted {
    const hidden: HiddenCounts = {};
    let result = text;
    for (const scanner of this.scanners) result = hide(result, scanner, hidden);
    return { text: result, hidden };
  }
}
