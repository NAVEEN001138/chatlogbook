import { isVariableName, secretKind } from './names.js';
import type { HiddenKind, Scanner, Span } from './rule.js';

/**
 * Finds the value that belongs to a secret name: `DB_PASSWORD=...`, `"token": "..."`,
 * `my password is ...`. It looks at each name once and reads a bounded number of characters around
 * it, so the time grows with the length of the text and nothing else.
 *
 * A missed password is worse than a false alarm. When in doubt, a password is hidden; a key has
 * to look like one, because "key" and "token" are common words in code.
 */

const NAME = /[A-Za-z][A-Za-z0-9_-]{0,80}/g;
const MAY_BE_SECRET = /pass|pw|psw|key|token|secret|credential|wachtwoord|contrasena|senha/i;

const MAX_BEFORE = 200;
const MAX_VALUE = 300;

/** Values that only stand for a secret. */
const PLACEHOLDER =
  /^(?:<[^>]*>?|\$\{.*|\$\(.*|\$[A-Z_][A-Z0-9_]*|\$[a-z_]+|\$[0-9]|\$env:.*|\{.*|\[.*|%[sdv]|%\(.*|%[A-Z_]+%|@[A-Za-z]+[/{(].*|#\{.*|[.*•xX_#?-]+|!(?:vault|secret|ref|sub|getatt)\b.*|your[ _-].*|https?:\/\/.*|\/\^.*)$/s;
const NOT_A_VALUE =
  /^(?:none|null|nil|true|false|undefined|required|optional|str|string|text|varchar|char|int|integer|number|bool|boolean|bytes?|any|object|unknown|void|secretstr|redacted|placeholder|hidden|masked|empty|todo|tbd|n\/a|yes|no|type|self|this|new|await|function|lambda|if|or|and|not|in|is|return|echo|read)$/i;

/** Plain words that can follow "the password is". Everything else is taken for the password. */
const DESCRIPTION =
  /^(?:a|an|the|my|your|his|her|its|our|their|this|that|these|those|what|which|who|where|when|why|how|because|since|as|if|in|on|at|of|to|for|from|by|with|without|within|inside|under|over|below|above|up|down|out|off|about|between|per|via|not|never|always|only|just|also|still|now|then|already|again|too|very|so|more|less|most|even|really|actually|probably|usually|often|currently|sometimes|yet|here|there|and|or|but|wrong|right|correct|incorrect|valid|invalid|missing|weak|strong|stronger|safe|unsafe|secure|insecure|visible|invisible|ok|okay|reset|broken|back|next|first|last|second|similar|common|simple|meant|fine|good|bad|better|bigger|smaller|same|different|equal|identical|long|longer|short|shorter|enough|new|old|easy|hard|important|necessary|optional|mandatory|unique|random|public|private|plain|plaintext|cleartext|hash|known|unknown|gone|lost|kept|sent|set|put|held|shown|hidden|written|given|read|built|made|found|left|lowercase|uppercase|case|text|data|part|one|two|three|all|both|either|neither|nothing|something|anything|unavailable|available|unsafe|sensitive|exactly|at least|must|should|can|cannot|will|would|has|have|had|does|do|did|be|been|being|passed|used|stored|compared|checked|required|empty|null|none|true|false|undefined|no|yes|it|i|we|you|they)$/i;
const DESCRIPTION_ENDING = /(?:ed|ing|ly|able|ible|less|ful|ous|ive)$/i;

/** Names of methods, which look like a password with a digit. */
const METHOD_NAME =
  /^(?:sha-?\d+|md5|base64|bcrypt\d*|scrypt|argon2\w*|pbkdf2\w*|oauth2?|utf-?8|aes-?\d*|rsa-?\d*|http2|web3|python3?|v\d+(?:\.\d+)*|\d+(?:st|nd|rd|th))[.:]?$/i;

/** Words from a message to a person: "Password is required", "Enter your password". */
const MESSAGE =
  /\b(?:password|passphrase|token|key|required|must|enter|invalid|please|your|field|characters?|incorrect|cannot|should)\b/i;

const isNumber = (text: string): boolean => /^[0-9.,_]+$/.test(text);
const isStrong = (text: string): boolean => /[0-9A-Z!@#$%^&*+~?]/.test(text);
const looksRandom = (text: string): boolean =>
  text.length >= 16 || /[0-9]/.test(text) || (/[a-z]/.test(text) && /[A-Z]/.test(text));

type Link =
  'assign' | 'colon' | 'compare' | 'call' | 'pair' | 'tag' | 'cell' | 'flag' | 'prose' | 'next';

/** How a value can follow its name. Tried in this order at the end of the name. */
const LINKS: readonly [Link, RegExp][] = [
  // let password: string = "..."
  [
    'assign',
    /[ \t]*\??:[ \t]*(?:&'static |&)?(?:str|string|String\??|SecretStr|Optional\[str\]|str \| None|string \| null|char\*)[ \t]*=[ \t]*/y,
  ],
  // <input name="password" value="...">
  ['assign', /\\{0,7}["'](?:[ \t]+|[ \t]*,[ \t]*)(?:value|default)[ \t]*=[ \t]*/y],
  // getElementById('password').value = "..."
  ['assign', /(?:\\{0,7}["']\))?\.value[ \t]*=(?!=)[ \t]*/y],
  ['compare', /(?:[ \t]*(?:[!=]==?)[ \t]*|\.equals(?:IgnoreCase)?\([ \t]*)/y],
  ['assign', /(?:\\{0,7}["'`]\]?)?[ \t]*(?::=|:-|=>|=)[ \t]*/y],
  // process.env.DB_PASSWORD || "..."
  ['assign', /[ \t]*(?:\|\||\?\?)[ \t]*(?=["'`])/y],
  ['colon', /(?:\*\*)?(?:\\{0,7}["'`]\]?)?[ \t]*:(?!:)(?:\*\*)?[ \t]*/y],
  ['pair', /\\{0,7}["']\)?[ \t]*,[ \t]*(?=\\{0,7}["'])/y],
  ['call', /\([ \t]*(?=\\{0,7}["'])/y],
  ['tag', /\\{0,7}["']?>[ \t]*/y],
  // | Password | ... |
  ['cell', /\*{0,2}[ \t]*\|[ \t]*/y],
  // "password is ...", "password for the wifi is ..."
  [
    'prose',
    /(?:[ \t]+(?:for|to|of|on)(?:[ \t]+[\w'-]{1,30}){1,4}?)?[ \t]+(?:is|was|IS|WAS)[ \t]*:?[ \t]+/y,
  ],
  [
    'next',
    /[ \t]+(?:[-–][ \t]+)?(?:(?:has been |was |is )?(?:re)?(?:set |changed |updated )?to[ \t]+)?/y,
  ],
];

interface Value {
  start: number;
  end: number;
  text: string;
  isQuoted: boolean;
}

/** Reads a value in quotes, also when the quotes are escaped: `\"...\"` in JSON inside JSON. */
function readQuoted(text: string, position: number): Value | null {
  const open = /\\{0,7}(["'`])/y;
  open.lastIndex = position;
  const match = open.exec(text);
  const quote = match?.[1];
  if (!match || !quote) return null;
  const level = match[0].length - 1;
  const start = position + match[0].length;
  const limit = Math.min(text.length, start + MAX_VALUE);
  let backslashes = 0;
  for (let index = start; index < limit; index++) {
    const character = text[index];
    if (character === '\n') break;
    if (character === '\\') {
      backslashes++;
      continue;
    }
    // More backslashes than the opening quote had mean a quotation mark inside the value.
    const extra = backslashes - level;
    if (character === quote && (extra <= 0 || extra % (2 * (level + 1)) === 0)) {
      const end = index - Math.min(backslashes, level);
      return { start, end, text: text.slice(start, end), isQuoted: true };
    }
    backslashes = 0;
  }
  return null;
}

/** `b"`, `@"`, `String::from("` and the first two quotes of `'''`. */
const QUOTE_PREFIX =
  /(?:(?:[rbfuRBFU]{1,2}|@|String::from\(|new String\()(?=\\{0,7}["'`])|""(?=")|''(?='))/y;

/** In a .env file only a space ends the value. Elsewhere punctuation can end it too. */
const ENV_VALUE = /(?:[^\s"'`\\;]|;(?![\w.-]{1,40}=|\s|$)|\\(?![nrt"'`]))+/y;
const PLAIN_VALUE =
  /(?:[^\s"'`\\<>,;&|(){}[\]]|[,;&|(){}[\]](?![\s"'`\\<>,;&|(){}[\]]|$|[\w.-]{1,40}[ \t]*[=:]))+/y;

function readPlain(text: string, position: number, isEnvironment: boolean): Value | null {
  const pattern = isEnvironment ? ENV_VALUE : PLAIN_VALUE;
  pattern.lastIndex = position;
  const window = text.slice(position, position + MAX_VALUE);
  pattern.lastIndex = 0;
  const match = pattern.exec(window);
  if (!match) return null;
  // The full stop belongs to the sentence.
  const value = isEnvironment ? match[0] : match[0].replace(/[.,;:]+$/, '');
  return { start: position, end: position + value.length, text: value, isQuoted: false };
}

/** Everything about one name that decides how its value is read. */
interface Place {
  text: string;
  name: string;
  kind: HiddenKind;
  link: Link;
  /** The same line, before the name. */
  line: string;
  /** True when the line starts within reach. */
  hasLineStart: boolean;
  hasSpaces: boolean;
  /** "changed the password to ..." */
  isChange: boolean;
}

/** True when the name stands inside a string: `"Password: "`. The next quote then closes it. */
function isInsideString({ line }: Place, quote: string): boolean {
  let count = 0;
  for (let index = 0; index < line.length; index++) {
    if (line[index] !== quote) continue;
    const isApostrophe =
      /[A-Za-z]/.test(line[index - 1] ?? '') && /[A-Za-z]/.test(line[index + 1] ?? '');
    if (!isApostrophe) count++;
  }
  return count % 2 === 1;
}

/** What may stand before `NAME=value` in a shell, a .env file or a Dockerfile. */
const ENVIRONMENT_LINE =
  /^(?:.*(?:\\n|\s-e\s|\s--env\s|&&\s*|;\s+))?["'\s$>-]*(?:(?:export|set|SET|ENV|ARG)\s+)*["']?(?:[A-Z][A-Z0-9_]*=\S*\s+)*$/;

function isEnvironment(
  { name, link, hasSpaces, hasLineStart, line, text }: Place,
  start: number,
): boolean {
  if (link !== 'assign' || hasSpaces || !hasLineStart || !ENVIRONMENT_LINE.test(line)) return false;
  // An argument on its own line, `password=pw,`, looks almost the same.
  const isConstant = name === name.toUpperCase();
  return isConstant || !/^[^\s"'`]*[,)](?:\s|$)/.test(text.slice(start, start + MAX_VALUE));
}

/** True where a bare word is a variable: an argument of a call, or a value in an object. */
function isInCode({ link, line, text }: Place, value: Value): boolean {
  const next = text[value.end] ?? '';
  if (link === 'assign') return /\([^)]*$/.test(line) || (/^\s+$/.test(line) && /[,)]/.test(next));
  return /(?<!\$)\{[^}]*$/.test(line) || (/^\s+$/.test(line) && next === ',');
}

/** True for `config.password`, `getPassword()` and `os.environ[...]`. */
function isExpression({ text }: Place, value: Value): boolean {
  if (/^[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*[([].*$/.test(value.text)) return true;
  if (/^[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)+;?$/.test(value.text)) return true;
  return /^[A-Za-z_$][\w$.]*$/.test(value.text) && /[([]/.test(text[value.end] ?? '');
}

/** What may stand after a plain word that is a password: the end, or the start of a new part. */
const AFTER_WORD =
  /^(?:[.,;:!?)}\]"'`\\<|]|[ \t]*(?:$|[\r\n]|#|\||\/\/|--|\(|and\b|but\b|so\b|or\b|on\b|for\b|please\b|btw\b|i\b|can\b|thanks\b|with\b|[\w.-]{1,40}[ \t]*[:=]))/i;

function isPasswordWord(place: Place, value: Value): boolean {
  const word = value.text.replace(/[.,;:!?]+$/, '');
  if (DESCRIPTION.test(word) || METHOD_NAME.test(value.text)) return false;
  if (isStrong(word)) return true;
  if (DESCRIPTION_ENDING.test(word)) return false;
  return word.length >= 3 && AFTER_WORD.test(place.text.slice(value.end, value.end + 60));
}

function isPassword(place: Place, value: Value): boolean {
  const { name, link, line } = place;
  const { text, isQuoted } = value;
  // PWD is also the working folder of a shell.
  if (/pwd$/i.test(name) && /^(?:[/~]|[A-Za-z]:[\\/])/.test(text)) return false;
  if (/^(?:pass|PASS|Pass)$/.test(name) && link !== 'assign' && !isQuoted) {
    // "pass: 12, fail: 0" and "PASS: test_login"
    return /[0-9]/.test(text) && /[A-Za-z]/.test(text) && !text.includes('_');
  }
  if (isQuoted) {
    if (link === 'next')
      return text.length >= 4 && (isStrong(text) || place.isChange || name === name.toUpperCase());
    if (link === 'call' && (/\s/.test(text) || !isStrong(text))) return false;
    if (link === 'pair' && !PAIR_CALL.test(line)) return false;
    return text.length >= 3 && !(/\s/.test(text) && MESSAGE.test(text));
  }
  if (link === 'compare' || link === 'pair' || link === 'call') return false;
  if (link === 'tag') return TAG_START.test(line) && text.length >= 3 && !isVariableName(text);
  if (link === 'cell') {
    return /^[ \t]*\|/.test(line) && !isExpression(place, value) && isPasswordWord(place, value);
  }
  if (link === 'flag') {
    return !text.startsWith('-') && text !== text.toUpperCase() && !DESCRIPTION.test(text);
  }
  if (link === 'next') {
    const isMixed = /[0-9!@#$%^&*]/.test(text) && /[A-Za-z]/.test(text);
    return isMixed && text.length >= 6 && !METHOD_NAME.test(text) && !isExpression(place, value);
  }
  if (isEnvironment(place, value.start)) return true;
  if (isExpression(place, value)) return false;
  if (link === 'prose')
    return text.length >= 3 && !isVariableName(text) && isPasswordWord(place, value);

  const word = text.replace(/[;.]+$/, '');
  if (/^[A-Za-z_]+$/.test(word)) {
    if (isVariableName(word) || isInCode(place, value)) return false;
    // `user_input` and `userInput` are how variables are written.
    if (place.hasSpaces && /_|^[a-z]+[A-Z]/.test(word)) return false;
  }
  if (isNumber(text)) return text.length >= 3;
  return link === 'colon' ? isPasswordWord(place, value) : word.length >= 3;
}

/** `<password>` or `<property name="password">`, but not `<label for="password">`. */
const TAG_START = /<[\w:.-]*(?:\s+(?:name|key|id)=\\{0,7}["'][\w.-]*)?$/;

/** `props.put("password", "...")`, `page.fill("#password", "...")` */
const PAIR_CALL =
  /(?:set\w*|define|get|getenv|put|add\w*|append|fill\w*|type|header|param|property|with\w*|input|getBy\w*|locator)\(\s*\\{0,7}["'][^"'\n]{0,40}$|["']--[\w-]{0,40}$/i;

function isKey(place: Place, value: Value): boolean {
  const { link } = place;
  const { text, isQuoted } = value;
  if (isNumber(text) || /\s/.test(text) || isExpression(place, value)) return false;
  if (isQuoted) {
    if (link === 'next' || link === 'compare') return text.length >= 8 && /[0-9]/.test(text);
    if (link === 'pair') return PAIR_CALL.test(place.line) && text.length >= 8;
    return link !== 'call' && text.length >= 8;
  }
  if (!['assign', 'colon', 'prose', 'tag', 'flag'].includes(link)) return false;
  if (link === 'tag' && !TAG_START.test(place.line)) return false;
  if (isEnvironment(place, value.start)) return text.length >= 3 && looksRandom(text);
  return text.length >= (link === 'prose' ? 8 : 6) && /[0-9!@#$%^*+~?]/.test(text);
}

function valueAfter(text: string, name: string, position: number, kind: HiddenKind): Value | null {
  const end = position + name.length;
  const reach = Math.max(0, position - MAX_BEFORE);
  const before = text.slice(reach, position);
  const lineStart = before.lastIndexOf('\n') + 1;
  const line = before.slice(lineStart);
  const links: readonly [Link, RegExp][] = line.endsWith('--')
    ? [['flag', /[ \t]+/y], ...LINKS]
    : LINKS;
  for (const [link, pattern] of links) {
    pattern.lastIndex = end;
    const match = pattern.exec(text);
    if (!match) continue;
    const place: Place = {
      text,
      name,
      kind,
      link,
      line,
      hasLineStart: lineStart > 0 || reach === 0,
      hasSpaces: /[ \t]/.test(match[0]),
      isChange: /\bto[ \t]+$/.test(match[0]),
    };
    let start = pattern.lastIndex;
    const quote = /\\{0,7}(["'`])/y;
    quote.lastIndex = start;
    const opening = quote.exec(text)?.[1];
    // In `"password": "x"` the name has its own closing quote; in `"Password: "` it does not.
    const isClosing = opening && !/["'`]/.test(match[0]) && isInsideString(place, opening);
    // `${DB_PASSWORD}`, `{{ password }}` and `$(command)` stand for a value.
    if (isClosing || /^(?:\$[{(]|\{)/.test(text.slice(start, start + 2))) return null;
    QUOTE_PREFIX.lastIndex = start;
    if (QUOTE_PREFIX.test(text)) start = QUOTE_PREFIX.lastIndex;
    const value =
      readQuoted(text, start) ??
      readPlain(
        text,
        /["'`]/.test(text[start] ?? '') ? start + 1 : start,
        isEnvironment(place, start),
      );
    if (!value || value.text === '' || PLACEHOLDER.test(value.text)) return null;
    if (NOT_A_VALUE.test(value.text.replace(/[;,.]$/, ''))) return null;
    return (kind === 'password' ? isPassword : isKey)(place, value) ? value : null;
  }
  return null;
}

export const namedSecrets: Scanner = function* (text): Generator<Span> {
  if (!MAY_BE_SECRET.test(text)) return;
  let hiddenUntil = 0;
  for (const match of text.matchAll(NAME)) {
    const [name] = match;
    // The value of the previous name can itself contain such a name.
    if (match.index < hiddenUntil || !MAY_BE_SECRET.test(name)) continue;
    const kind = secretKind(name, text.slice(Math.max(0, match.index - 20), match.index));
    const value = kind && valueAfter(text, name, match.index, kind);
    if (!value) continue;
    hiddenUntil = value.end;
    yield { start: value.start, end: value.end, kind };
  }
};
