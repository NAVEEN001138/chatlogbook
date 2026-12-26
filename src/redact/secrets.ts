import type { HiddenKind, Rule } from './rule.js';

/**
 * Keys, tokens and passwords. Every pattern is bounded or starts at a fixed word, so that a long
 * message cannot make it slow. Each one has a test for what it hides and for what it leaves alone.
 */

/** Values that only stand for a secret: `<token>`, `${PASSWORD}`, `[PAD]`, `your_key_here`. */
const PLACEHOLDER =
  /^(?:[<[{$%*.]|x{3,}$|your[_-]|(?:none|null|true|false|undefined|required|optional|string)$)/i;

/** Settings about a secret, such as `token_type`, are not the secret itself. */
const ABOUT_A_SECRET =
  /(?:type|name|url|uri|field|label|path|file|count|limit|length|size|hint|placeholder|error|message|index|column|ids?|regex|pattern|endpoint|expir\w*|ttl)["']?\s*(?::=|=>|:|=)?\s*["']?$/i;

/** `user.password2` or `config.key`: code that points at a value. */
const CODE_REFERENCE = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/;

const secretOf = (match: RegExpExecArray): string => match.groups?.['secret'] ?? match[0];
const nameOf = (match: RegExpExecArray): string => match.groups?.['name'] ?? '';

const isRealSecret = (match: RegExpExecArray): boolean =>
  !PLACEHOLDER.test(secretOf(match)) &&
  !ABOUT_A_SECRET.test(nameOf(match)) &&
  !CODE_REFERENCE.test(secretOf(match));

const isPasswordName = (match: RegExpExecArray): boolean =>
  /pass|pwd|credential/i.test(nameOf(match));

const token = (regex: RegExp): Rule => ({ kind: 'key', regex });

const TOKENS: Rule[] = [
  // OpenAI, Anthropic and OpenRouter. "risk-assessment-..." and "sk-learn" are not keys.
  token(/(?<![A-Za-z0-9_-])sk-(?=[A-Za-z0-9_-]{0,300}[0-9A-Z])[A-Za-z0-9_-]{20,}/g),
  // Stripe
  token(/(?<![A-Za-z0-9])(?:(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9]{24,})/g),
  // Google
  token(/(?<![A-Za-z0-9_-])(?:AIza[0-9A-Za-z_-]{35}|GOCSPX-[A-Za-z0-9_-]{20,})/g),
  token(/(?<![A-Za-z0-9_.-])ya29\.[0-9A-Za-z_-]{20,}/g),
  // GitHub, GitLab, npm, PyPI
  token(/(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{22,})/g),
  token(
    /(?<![A-Za-z0-9_-])(?:glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{36}|pypi-[A-Za-z0-9_-]{50,})/g,
  ),
  // AWS access key ids; the secret half is caught by its name below.
  token(/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g),
  // Hugging Face, Groq, Perplexity, xAI, Replicate, NVIDIA
  token(/(?<![A-Za-z0-9_])hf_(?=[A-Za-z]{0,60}[0-9A-Z])[A-Za-z0-9]{30,}/g),
  token(/(?<![A-Za-z0-9_-])(?:gsk_|pplx-|xai-)[A-Za-z0-9]{40,}/g),
  token(/(?<![A-Za-z0-9_-])(?:r8_[A-Za-z0-9]{30,}|nvapi-[A-Za-z0-9_-]{30,})/g),
  // Slack, SendGrid, Telegram bots
  token(/(?<![A-Za-z0-9_-])(?:xox[abposre]|xapp-[0-9])-[A-Za-z0-9-]{10,}/g),
  token(/hooks\.slack\.com\/services\/(?<secret>[A-Za-z0-9/_-]{20,})/dg),
  token(/(?<![A-Za-z0-9_.-])SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g),
  token(/(?<![0-9])[0-9]{8,10}:AA[A-Za-z0-9_-]{30,}/g),
  // JSON Web Tokens
  token(/(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g),
  // Authorization headers
  token(/\b[Bb]earer\s+(?<secret>(?=[A-Za-z._~+/=-]{0,200}[0-9])[A-Za-z0-9._~+/=-]{16,})/dg),
  token(
    /\bauthorization["']?\s*[:=]\s*["']?(?:basic|token|apikey|api-key)\s+(?<secret>[A-Za-z0-9._~+/=-]{12,})/dgi,
  ),
];

/** The kind follows the name of the setting, so `DB_PASSWORD=...` is reported as a password. */
function namedSecret(regex: RegExp, accept: (match: RegExpExecArray) => boolean): Rule[] {
  const onlyIf = /key|secret|token|passw|pwd|pass|credential|dsn|database_url/i;
  const rule = (kind: HiddenKind, wantsPassword: boolean): Rule => ({
    kind,
    regex,
    onlyIf,
    accept: (match) => isPasswordName(match) === wantsPassword && accept(match),
  });
  return [rule('password', true), rule('key', false)];
}

/** `API_KEY=...` at the start of a line, as in a .env file. */
const ENV_LINE =
  /^[ \t]*(?:export[ \t]+)?(?<name>(?:[A-Z0-9]+_)*(?:APIKEY|KEY|SECRET|TOKEN|PASSWORD|PASSWD|PWD|PASS|CREDENTIALS?|DSN|DATABASE_URL)(?:_[A-Z0-9]+)*)[ \t]*=[ \t]*["']?(?<secret>[^\s"'#\\]{3,})/dgm;

/** `"api_key": "..."`, `password = '...'`, `accessToken: "..."` */
const QUOTED_VALUE =
  /(?<![A-Za-z0-9])(?<name>[A-Za-z0-9_.-]{0,40}?(?:api[_-]?key|secret|access[_-]?key|private[_-]?key|account[_-]?key|token|passw(?:or)?d|pwd|credentials?)(?![a-z])[A-Za-z0-9_.-]{0,40}["']?)\s*(?::=|=>|:|=)\s*["'](?<secret>[^"'\s]{8,})(?=["'])/dgi;

/** The same without quotes: YAML, command line flags, query strings. */
const PLAIN_VALUE =
  /(?<![A-Za-z0-9])(?<name>[A-Za-z0-9_.-]{0,40}?(?:api[_-]?key|secret|access[_-]?key|private[_-]?key|account[_-]?key|token|passw(?:or)?d|pwd)(?![a-z])[A-Za-z0-9_.-]{0,40})\s*[:=]\s*(?!=)(?<secret>(?=[^\s"'`,;(){}[\]<>&|\\]{0,200}[0-9!@#$%^*+~?])(?![A-Za-z_][\w.]*\()[^\s"'`,;(){}[\]<>&|\\]{6,})/dgi;

const isNumber = (text: string): boolean => /^[0-9.,_]+$/.test(text);

/** Plain words are common as values (`SORT_KEY=name`), so a key has to look like one. */
function looksRandom(text: string): boolean {
  return text.length >= 16 || /[0-9]/.test(text) || (/[a-z]/.test(text) && /[A-Z]/.test(text));
}

export const SECRET_RULES: Rule[] = [
  {
    kind: 'private key',
    regex:
      /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----[\s\S]{1,20000}?-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/g,
  },
  {
    // A block that was cut off before its END line.
    kind: 'private key',
    regex:
      /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----(?:\\[rn]|[\s"',])*[A-Za-z0-9+/=]{16,}(?:(?:\\[rn]|[\s"',])+[A-Za-z0-9+/=]{16,})*/g,
  },
  ...TOKENS,
  {
    // scheme://user:PASSWORD@host
    kind: 'password',
    regex:
      /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@"'<>]{0,128}:(?<secret>[^\s@/"'<>]{1,256})@[^\s/"'<>@]{1,256}/dgi,
    accept: (match) => !PLACEHOLDER.test(secretOf(match)),
  },
  {
    // curl -u name:PASSWORD, but not docker run -u 1000:1000
    kind: 'password',
    regex: /(?:^|\s)(?:-u|--user)\s+["']?[^\s:"'-][^\s:"']{0,63}:(?<secret>[^\s"']{3,})/dg,
    accept: (match) => !isNumber(secretOf(match)) && !PLACEHOLDER.test(secretOf(match)),
  },
  ...namedSecret(
    ENV_LINE,
    (match) =>
      !isNumber(secretOf(match)) &&
      isRealSecret(match) &&
      (isPasswordName(match) || looksRandom(secretOf(match))),
  ),
  ...namedSecret(QUOTED_VALUE, isRealSecret),
  ...namedSecret(PLAIN_VALUE, (match) => !isNumber(secretOf(match)) && isRealSecret(match)),
  {
    // "my password is Hunter2x". The value needs a digit, capital or symbol, so that
    // "the password is wrong" stays readable.
    kind: 'password',
    regex:
      /\b(?:[Pp]ass(?:word|wd|code)|PASSWORD|[Pp]wd)\s+(?:is|was|IS|WAS)\s*:?\s+["'`]?(?<secret>(?=[^\s"'`]{0,200}[0-9A-Z!@#$%^&*+~?_])[^\s"'`,;]{6,})/dg,
    accept: isRealSecret,
  },
  {
    // password `Hunter2x`
    kind: 'password',
    regex:
      /\b(?:[Pp]ass(?:word|wd|code)|PASSWORD|[Pp]wd)\s*(?:[:=]|is|was)?\s*[`"'](?<secret>(?=[^\s`"']{0,200}[0-9A-Z!@#$%^&*+~?])[^\s`"']{6,})(?=[`"'])/dg,
    accept: isRealSecret,
  },
];
