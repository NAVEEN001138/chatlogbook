import type { HiddenKind } from './rule.js';

/** Decides from the name of a variable, setting or field whether its value is a secret. */

const PASSWORD_WORD =
  /(?:password|passwd|passphrase|passcode|pwd|passwort|wachtwoord|contrasena|senha)$|^(?:pass|pw|pswd|psw|pword)$/;
const KEY_WORD = /(?:secret|token|apikey|credentials?)$/;

/** Words that make a "key" secret. A sort key or a primary key is not. */
const KEY_QUALIFIER =
  /^(?:api|secret|access|private|account|encryption|signing|auth|license|licence|master|storage|service|subscription|deploy|admin|app|client|session|aes|jwt|hmac|ssh)$/;

/** `password_hash`, `tokenType`, `PASSWORD_MIN_LENGTH`: about a secret, but not the secret. */
const ABOUT_AFTER =
  /^(?:hash|hashed|hasher|hashers|digest|types?|names?|url|uri|fields?|label|path|file|count|limit|length|len|size|min|max|hint|placeholder|errors?|message|msg|text|title|index|column|col|ids?|regex|pattern|endpoint|expir\w*|ttl|age|input|box|element|el|ref|policy|rules?|strength|score|valid\w*|encoder|checker|manager|service|prompt|required|visible|visibility|changed|at|date|attempts?|tries|stdin|set|list|store|storage|provider|handler|form|page|screen|button|link|reset|generator|usage|budget|bucket|ize[rd]?)$/;
const ABOUT_BEFORE = /^(?:min|max|is|has|show|hide|toggle|num|len|count|hash|hashed|encrypted|no)$/;

/** Splits `dbPassword_2` into `db`, `password`, `2`. */
function wordsOf(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .replace(/([A-Za-z])([0-9]+)(?=$|[\s_-])/g, '$1 $2')
    .toLowerCase()
    .split(/[\s_-]+/)
    .filter(Boolean);
}

/** The kind of secret a name stands for, or null. `before` is the text in front of the name. */
export function secretKind(name: string, before = ''): HiddenKind | null {
  const words = wordsOf(name);
  const kindAt = (word: string, index: number): HiddenKind | null => {
    if (PASSWORD_WORD.test(word)) return 'password';
    if (KEY_WORD.test(word)) return 'key';
    if (word !== 'key') return null;
    const previous = words[index - 1] ?? /([A-Za-z]+)[ ]$/.exec(before)?.[1]?.toLowerCase() ?? '';
    const isConstant = words.length > 1 && name === name.toUpperCase();
    // "my OpenAI key is ..."
    const isOwned = /\b(?:my|our)[ ]+[\w.-]+[ ]+$/i.test(before);
    return KEY_QUALIFIER.test(previous) || isConstant || isOwned ? 'key' : null;
  };
  for (let index = words.length - 1; index >= 0; index--) {
    const kind = kindAt(words[index] ?? '', index);
    if (!kind) continue;
    const isAbout =
      words.slice(index + 1).some((word) => ABOUT_AFTER.test(word)) ||
      words.slice(0, index).some((word) => ABOUT_BEFORE.test(word));
    return isAbout ? null : kind;
  }
  return null;
}

const VARIABLE_WORD =
  /^(?:value|values|input|text|data|raw|plain|plaintext|hashed|hash|user|username|name|new|old|current|result|response|res|args?|argv|params?|str|field|form|body|req|request|config|cfg|conf|settings|options|opts|env|environ|props|state|self|this|ctx|event|encrypted|decrypted|stored|entered|given|expected|default|key)$/;

/** True for `stored_password`, `userInput` or `pw`: a name that points at a value elsewhere. */
export function isVariableName(text: string): boolean {
  if (!/^[A-Za-z_][A-Za-z_]*$/.test(text)) return false;
  return wordsOf(text).some(
    (word) => PASSWORD_WORD.test(word) || KEY_WORD.test(word) || VARIABLE_WORD.test(word),
  );
}
