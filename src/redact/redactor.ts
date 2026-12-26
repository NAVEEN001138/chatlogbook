import { personalRules, type Person } from './personal.js';
import { marker, type HiddenCounts, type Rule } from './rule.js';
import { SECRET_RULES } from './secrets.js';

/** How much text before a match a rule may look at. */
const CONTEXT_CHARACTERS = 60;

export interface Redacted {
  text: string;
  hidden: HiddenCounts;
}

function applyRule(text: string, rule: Rule, hidden: HiddenCounts): string {
  if (rule.onlyIf && !rule.onlyIf.test(text)) return text;
  let result = '';
  let position = 0;
  let count = 0;
  for (const match of text.matchAll(rule.regex)) {
    const before = text.slice(Math.max(0, match.index - CONTEXT_CHARACTERS), match.index);
    if (rule.accept && !rule.accept(match, before)) continue;
    const [start, end] = match.indices?.groups?.['secret'] ?? [
      match.index,
      match.index + match[0].length,
    ];
    result += text.slice(position, start) + marker(rule.kind);
    position = end;
    count++;
  }
  if (count === 0) return text;
  hidden[rule.kind] = (hidden[rule.kind] ?? 0) + count;
  return result + text.slice(position);
}

/**
 * Hides private text and leaves a visible marker for each part. It finds known patterns only, so
 * it can miss things: the student still has to read the log.
 */
export class Redactor {
  private readonly rules: readonly Rule[];

  constructor(person: Person) {
    this.rules = [...SECRET_RULES, ...personalRules(person)];
  }

  redact(text: string): Redacted {
    const hidden: HiddenCounts = {};
    let result = text;
    for (const rule of this.rules) result = applyRule(result, rule, hidden);
    return { text: result, hidden };
  }
}
