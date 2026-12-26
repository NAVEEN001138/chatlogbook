import type { Rule, Scanner, Span } from './rule.js';

/**
 * Keys, tokens and passwords. Every pattern is bounded or starts at a fixed word, so that a long
 * message cannot make it slow. Each one has a test for what it hides and for what it leaves alone.
 */

/** Values that only stand for a secret: `<token>`, `${PASSWORD}`, `[PAD]`, `your_key_here`. */
const PLACEHOLDER =
  /^(?:[<[{$%*.]|x{3,}$|your[_-]|(?:none|null|true|false|undefined|required|optional|string)$)/i;

const secretOf = (match: RegExpExecArray): string => match.groups?.['secret'] ?? match[0];

const token = (regex: RegExp): Rule => ({ kind: 'key', regex });

const SESSION_NAME =
  /(?<![\w.-])(?:PHPSESSID|JSESSIONID|ASP\.NET_SessionId|connect\.sid|sessionid)["']?\s{0,3}[=:]\s{0,3}["']?(?<secret>[\w.%:+/=-]{16,300})/dgi;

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
  // Discord bots and webhooks
  token(
    /(?<![\w.-])[MNO][A-Za-z0-9_-]{22,28}\.[A-Za-z0-9_-]{6,7}\.[A-Za-z0-9_-]{27,45}(?![\w.-])/g,
  ),
  token(/discord(?:app)?\.com\/api\/webhooks\/[0-9]{1,30}\/(?<secret>[A-Za-z0-9_-]{30,100})/dg),
  // Shopify, DigitalOcean, Databricks, Linear, Notion, Supabase, Twilio
  token(/(?<![A-Za-z0-9_])(?:shp(?:at|ca|pa|ss)_|do[opr]_v1_|sbp_)[a-f0-9]{32,}/g),
  token(/(?<![A-Za-z0-9_])(?:lin_api_|ntn_)[A-Za-z0-9]{30,}/g),
  token(/(?<![A-Za-z0-9_])(?:dapi|SK)[a-f0-9]{32}(?![A-Za-z0-9])/g),
  // JSON Web Tokens
  token(/(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g),
  token(SESSION_NAME),
  // Authorization headers
  token(/\b[Bb]earer\s+(?<secret>(?=[A-Za-z._~+/=-]{0,200}[0-9])[A-Za-z0-9._~+/=-]{16,})/dg),
  token(
    /\bauthorization["']?\s*[:=]\s*["']?(?:basic|token|apikey|api-key)\s+(?<secret>[A-Za-z0-9._~+/=-]{12,})/dgi,
  ),
];

const isNumber = (text: string): boolean => /^[0-9.,_]+$/.test(text);

/** Every value in a cookie header that is long enough to be a session. */
const COOKIE_HEADER = /\b(?:set-)?cookie["']?\s{0,3}[:=]\s{0,3}["']?/gi;
const COOKIE_LINE = /[^\r\n"']{1,4000}/y;
const COOKIE_PAIR = /(?<name>[\w.%-]{1,80})=(?<secret>[^\s;,]{8,})/dg;

export const cookies: Scanner = function* (text): Generator<Span> {
  if (!/cookie/i.test(text)) return;
  let position = 0;
  for (const header of text.matchAll(COOKIE_HEADER)) {
    const start = header.index + header[0].length;
    if (start < position) continue;
    COOKIE_LINE.lastIndex = start;
    const line = COOKIE_LINE.exec(text)?.[0] ?? '';
    position = start + line.length;
    for (const pair of line.matchAll(COOKIE_PAIR)) {
      const [from, to] = pair.indices?.groups?.['secret'] ?? [0, 0];
      const isAttribute = /^(?:path|domain|expires|max-age|samesite)$/i.test(
        pair.groups?.['name'] ?? '',
      );
      const value = secretOf(pair);
      if (isAttribute || PLACEHOLDER.test(value) || !/[0-9]/.test(value)) continue;
      yield { start: start + from, end: start + to, kind: 'key' };
    }
  }
};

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
  {
    // mysql -u root -pPASSWORD: without a space, as MySQL wants it
    kind: 'password',
    regex:
      /\b(?:mysql\w{0,10}|mariadb(?:-\w{1,10})?)(?:\.exe)?(?=\s)[^\n|;&]{0,200}?\s-p["']?(?<secret>[^\s"'|;&]{3,200})/dg,
    accept: (match) => !PLACEHOLDER.test(secretOf(match)),
  },
  {
    // sshpass -p PASSWORD, docker login -p PASSWORD, redis-cli -a PASSWORD
    kind: 'password',
    regex:
      /\b(?:sshpass|docker login|podman login|redis-cli)(?=\s)[^\n|;&]{0,200}?\s-[pa]\s{0,3}["']?(?<secret>[^\s"'|;&-][^\s"'|;&]{2,200})/dg,
    accept: (match) => !isNumber(secretOf(match)) && !PLACEHOLDER.test(secretOf(match)),
  },
  {
    // user/pass: sam/PASSWORD
    kind: 'password',
    regex:
      /\b(?:user(?:name)?|login)\s?\/\s?(?:pass(?:word)?|pw|pwd)(?:\s?[:=]\s{0,3}|\s{1,3}(?:is\s)?)[^\s/]{1,64}\s?\/\s?(?<secret>[^\s/]{3,200})/dgi,
    accept: (match) => !PLACEHOLDER.test(secretOf(match)),
  },
  {
    // net use Z: \\\\server\\share /user:sam PASSWORD
    kind: 'password',
    regex: /\bnet use(?=\s)[^\n]{0,200}?\/user:\S{1,100}\s{1,3}(?<secret>[^\s/][^\s]{2,200})/dgi,
    accept: (match) => !PLACEHOLDER.test(secretOf(match)),
  },
  {
    // .netrc, redis.conf and SQL
    kind: 'password',
    regex:
      /(?:\blogin\s{1,8}\S{1,64}\s{1,8}password\s{1,8}|^[ \t]{0,8}requirepass[ \t]{1,8}|\bidentified\s{1,8}(?:with\s{1,8}\w{1,40}\s{1,8})?by\s{1,8})["']?(?<secret>[^\s"';]{3,200})/dgim,
    accept: (match) => !PLACEHOLDER.test(secretOf(match)),
  },
  {
    // echo "root:PASSWORD" | chpasswd, echo PASSWORD | sudo -S
    kind: 'password',
    regex:
      /\becho\s{1,3}(?:-n\s{1,3})?["']?(?:[\w.-]{1,40}:)?(?<secret>[^\s"':|]{3,200})["']?\s{0,3}\|\s{0,3}(?:sudo\s{1,3})?(?:chpasswd|sudo\s{1,3}-S|docker login)/dg,
    accept: (match) => !PLACEHOLDER.test(secretOf(match)),
  },
  {
    // getConnection(url, "user", "PASSWORD"), smtp.login("user", "PASSWORD"), auth=("user", "...")
    kind: 'password',
    regex:
      /(?:\.login|HTTPBasicAuth|PasswordAuthentication|NetworkCredential|\bauth\s{0,3}=\s{0,3}|(?:getConnection|new Sequelize)\([^,\n]{1,200},\s{0,3})\(?\s{0,3}["'][^"'\n]{1,100}["']\s{0,3},\s{0,3}["'](?<secret>[^"'\n]{3,200})["']/dg,
    accept: (match) => !PLACEHOLDER.test(secretOf(match)),
  },
];
