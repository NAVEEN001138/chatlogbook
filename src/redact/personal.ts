import type { Rule } from './rule.js';

/** Emails, phone numbers, home folders, usernames and the student's own list of words. */

const digitsIn = (text: string): number => text.replace(/\D/g, '').length;

/** Addresses that belong to nobody, and code that only looks like an address. */
const NOT_AN_EMAIL =
  /^(?:(?:no-?reply|git|this|return|super|break|continue)@|[^@]+@(?:[a-z0-9-]+\.)*(?:example\.[a-z]+|test|invalid|localhost)$|[^@]+@[0-9]+x\.[a-z]+$)/i;

const PHONE_WORD =
  /(?:phone|mobile|\bmob|\bcell|(?<!\b(?:the|a|an|api|function|method|this|each|every|per|first|last|next|system|recursive) )\bcall\b|\btel|whats ?app|contact|\bsms|\bring|\bdial|landline|\bfax|text me|reach me|\b(?:my|his|her|your|their|our|contact|emergency|home|work)[ _]number)\W{0,6}(?:\w+\W{1,3}){0,3}$/i;

const PERSONAL_RULES: Rule[] = [
  {
    kind: 'email',
    onlyIf: /@/,
    regex:
      /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9-]{1,63}\.){1,5}[A-Za-z]{2,24}(?![A-Za-z0-9-])/g,
    accept: (match) => !NOT_AN_EMAIL.test(match[0]),
  },
  {
    // +31 6 12345678, +1 (555) 010-9999, +919876543210
    kind: 'phone number',
    regex:
      /(?<![\w+/.#$-])\+[1-9][0-9]{0,2}[ .-]?(?:\([0-9]{1,4}\)[ .-]?)?[0-9]{1,12}(?:[ .-][0-9]{2,8}){0,4}(?![\w/:-])/g,
    accept: (match, before) => {
      // "y = +1 234 567 890" is arithmetic unless the name says otherwise.
      if (/(?:[=*/^<>]\s*|:|\w\()$/.test(before) && !PHONE_WORD.test(before)) return false;
      const digits = digitsIn(match[0]);
      return digits >= 9 && digits <= 15 && !/^\+\d{4}-\d{2}-\d{2}/.test(match[0]);
    },
  },
  {
    // (555) 010-9999, 555-010-9999, 06-12345678, 98765 43210
    kind: 'phone number',
    regex:
      /(?<![\w+/.:=#$-])(?:\([0-9]{3}\) ?[0-9]{3}-[0-9]{4}|[0-9]{3}([-.])[0-9]{3}\1[0-9]{4}|06[- ][0-9]{8}|[6-9][0-9]{4}[ -][0-9]{5})(?![\w/:%-])/g,
  },
  {
    // Ten or eleven digits in a row are usually an id. They count as a phone number only after
    // a word such as "call" or "mobile".
    kind: 'phone number',
    regex:
      /(?<![\w+/.#$-])(?:\(0[0-9]{1,4}\)[ -]?[1-9](?:[ -]?[0-9]){5,9}|0?[1-9](?:[ -]?[0-9]){8,10})(?![\w/:%-])/g,
    accept: (_match, before) => PHONE_WORD.test(before),
  },
];

/** Folder names below Users or home that are not a person. */
const SHARED_FOLDER =
  /^(?:user|users|username|you|yourname|your-?name|your_name|name|public|shared|default|node|ubuntu|runner|vscode|app)$/i;

const NAME = String.raw`(?<name>[^\s\\/:*?"'\x60<>|,;()\[\]{}$%]{1,64})`;
/** "Jane Doe" is only read as one name when a backslash follows, as in C:\Users\Jane Doe\file. */
const SPACED_NAME = String.raw`(?<name>[^\s\\/:*?"'\x60<>|,;()\[\]{}$%]{1,32}(?: [^\s\\/:*?"'\x60<>|,;()\[\]{}$%]{1,32}){1,3})(?=\\)`;
const START = String.raw`(?<![\w.~/-])`;

const homeRule = (source: string, flags = 'g'): Rule => ({
  kind: 'home folder',
  regex: new RegExp(source, flags),
  accept: (match) => !SHARED_FOLDER.test((match.groups?.['name'] ?? '').replace(/\.$/, '')),
});

const HOME_RULES: Rule[] = [
  // C:\Users\name, C:/Users/name and the doubled backslashes of JSON and source code
  homeRule(String.raw`(?<![A-Za-z0-9])[A-Za-z]:[\\/]{1,4}[Uu]sers[\\/]{1,4}${SPACED_NAME}`),
  homeRule(String.raw`(?<![A-Za-z0-9])[A-Za-z]:[\\/]{1,4}[Uu]sers[\\/]{1,4}${NAME}`),
  // C%3A%5CUsers%5Cname
  homeRule(
    String.raw`(?<![A-Za-z0-9])[A-Za-z]%3A(?:%5C|%2F)Users(?:%5C|%2F)(?<name>[\w.-]{1,64})`,
    'gi',
  ),
  // /home/name, /Users/name, and the Windows drive in Git Bash (/c/) or WSL (/mnt/c/)
  homeRule(String.raw`${START}(?:(?:/mnt)?/[a-z])?/Users/${NAME}`),
  homeRule(String.raw`${START}/home/${NAME}`),
  // C--Users-name-project, how Claude Code names a project folder
  homeRule(String.raw`(?<![A-Za-z0-9])[A-Za-z]--Users-(?<name>[A-Za-z0-9]{1,64})`),
];

/**
 * Usernames that are also everyday words. Hiding them everywhere would ruin normal sentences, so
 * they are only hidden inside home folder paths. The command line tells the student.
 */
const EVERYDAY_WORD =
  /^(?:admin|administrator|user|users|username|owner|student|teacher|guest|home|root|test|tester|dev|developer|default|public|laptop|computer|desktop|office|work|school|windows|linux|ubuntu|mac|macbook|pc|me|you|my|the|and|for|not|new|code|data|main|node|python|java|will|mark|grace|art|bill|rose|may|june|april|joy|hope|faith|dawn|frank|jack|rich|pat|sue|drew|chase|hunter|max|rob|guy|ray|miles|grant|lance|summer|autumn|sky|angel|king|young|long|brown|green|white|black|ivy|lily|daisy|robin|jay|cliff|glen|gene|dean|earl|duke|penny|ruby|amber|crystal|melody|violet|christian)$/i;

export function isEverydayWord(username: string): boolean {
  return username.length < 3 || EVERYDAY_WORD.test(username);
}

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** Scripts written without spaces between words, where a word boundary does not exist. */
const NO_WORD_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const WORD_CHARACTER = /[\p{L}\p{N}]/u;

/** Matches a word or phrase as a whole, in any capitals: "Ann" does not match "planning". */
function wholeWord(phrase: string): RegExp {
  const body = phrase
    .trim()
    .split(/\s+/)
    .map(escapeRegex)
    .join(String.raw`\s+`);
  const needsEdge = (character: string | undefined): boolean =>
    character !== undefined && WORD_CHARACTER.test(character) && !NO_WORD_SPACES.test(character);
  const characters = Array.from(phrase.trim());
  const before = needsEdge(characters[0]) ? String.raw`(?<![\p{L}\p{N}])` : '';
  const after = needsEdge(characters.at(-1)) ? String.raw`(?![\p{L}\p{N}])` : '';
  return new RegExp(before + body + after, 'giu');
}

export interface Person {
  /** The student's own home folder, which may be in an unusual place. */
  home: string;
  username: string;
  /** Extra words the student wants hidden: names, a client, a street. */
  words: readonly string[];
}

/** Rules for personal data. The student's own words come first, because they know best. */
export function personalRules({ home, username, words }: Person): Rule[] {
  const rules: Rule[] = words
    .filter((word) => word.trim() !== '')
    // Longest first, so that "Ann Smith" is hidden as a whole before "Ann".
    .sort((a, b) => b.length - a.length)
    .map((word) => ({ kind: 'word', regex: wholeWord(word) }));
  rules.push(...PERSONAL_RULES);

  const parts = home.split(/[\\/]+/).filter(Boolean);
  if (parts.length >= 2) {
    const body = parts.map(escapeRegex).join(String.raw`[\\/]{1,4}`);
    const lead = /^[\\/]/.test(home) ? String.raw`${START}[\\/]` : String.raw`(?<![A-Za-z0-9])`;
    const regex = new RegExp(String.raw`${lead}${body}(?![\w-])`, 'gi');
    rules.push({ kind: 'home folder', regex });
  }
  rules.push(...HOME_RULES);
  if (!isEverydayWord(username)) rules.push({ kind: 'username', regex: wholeWord(username) });
  return rules;
}
