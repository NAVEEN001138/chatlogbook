import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Redactor } from '../src/redact/redactor.js';

const redactor = new Redactor({ home: '/home/samdoe42', username: 'samdoe42', words: [] });
const redact = (text: string): string => redactor.redact(text).text;

/** Fake keys are glued together here, so that secret scanners do not mistake them for real ones. */
const fake = (prefix: string, length: number): string =>
  prefix + 'a1B2c3D4e5F6g7H8i9J0'.repeat(10).slice(0, length);

describe('hides secrets', () => {
  const keys: Record<string, string> = {
    OpenAI: fake('sk-' + 'proj-', 40),
    Anthropic: fake('sk-' + 'ant-api03-', 60),
    GitHub: fake('gh' + 'p_', 36),
    'GitHub fine-grained': fake('github' + '_pat_', 60),
    Google: fake('AI' + 'za', 35),
    AWS: 'AK' + 'IA' + 'ABCDEFGH12345678',
    npm: fake('npm' + '_', 36),
    Slack: fake('xox' + 'b-', 30),
    Stripe: fake('sk' + '_live_', 24),
    'Hugging Face': fake('hf' + '_', 34),
    'Discord bot': ['MT' + fake('', 24), 'Gh1jK2', fake('', 38)].join('.'),
    JWT: ['eyJ' + 'hbGciOiJI', 'eyJ' + 'zdWIiOiIx', 'SflKxwRJSMeKKF2QT4'].join('.'),
  };
  for (const [name, key] of Object.entries(keys)) {
    it(name, () => {
      assert.equal(redact(`use ${key} here`), 'use [hidden: key] here');
    });
  }

  const cases: [string, string][] = [
    ['API_KEY=abc123def456', 'API_KEY=[hidden: key]'],
    ['export DB_PASSWORD="hunter2x"', 'export DB_PASSWORD="[hidden: password]"'],
    ['{"api_key": "abcd1234efgh"}', '{"api_key": "[hidden: key]"}'],
    ["password = 'correcthorse'", "password = '[hidden: password]'"],
    ['client_secret: abc123def', 'client_secret: [hidden: key]'],
    ['my password is Hunter2x.', 'my password is [hidden: password].'],
    ['postgres://admin:s3cret@db.host/x', 'postgres://admin:[hidden: password]@db.host/x'],
    ['redis://:s3cret@cache/0', 'redis://:[hidden: password]@cache/0'],
    ['curl -u sam:s3cret http://x', 'curl -u sam:[hidden: password] http://x'],
    [`Authorization: Bearer ${fake('', 30)}`, 'Authorization: Bearer [hidden: key]'],
    ['https://x.io/a?token=abc123def&b=1', 'https://x.io/a?token=[hidden: key]&b=1'],
  ];
  for (const [input, expected] of cases) {
    it(input.slice(0, 40), () => {
      assert.equal(redact(input), expected);
    });
  }

  it('private key blocks, whole or cut off', () => {
    const begin = '-----BEGIN RSA ' + 'PRIVATE KEY-----';
    const end = '-----END RSA ' + 'PRIVATE KEY-----';
    const body = 'MIIEowIBAAKCAQEA1234567890abcdef';
    assert.equal(redact(`a\n${begin}\n${body}\n${end}\nb`), 'a\n[hidden: private key]\nb');
    assert.equal(redact(`${begin}\n${body}\n${body}`), '[hidden: private key]');
  });
});

describe('hides personal data', () => {
  const cases: [string, string][] = [
    ['mail sam.doe+uni@students.uni-city.nl now', 'mail [hidden: email] now'],
    ['call +31 6 12345678 please', 'call [hidden: phone number] please'],
    ['+919876543210', '[hidden: phone number]'],
    ['(555) 010-9999', '[hidden: phone number]'],
    ['06-12345678', '[hidden: phone number]'],
    ['my mobile number is 9876543210', 'my mobile number is [hidden: phone number]'],
    ['/home/samdoe42/a.py', '[hidden: home folder]/a.py'],
    ['C:\\Users\\Kim\\a.py', '[hidden: home folder]\\a.py'],
    ['"C:\\\\Users\\\\Kim\\\\a.py"', '"[hidden: home folder]\\\\a.py"'],
    ['C:\\Users\\Kim Lee\\a.py', '[hidden: home folder]\\a.py'],
    ['c:/users/kim/a.py', '[hidden: home folder]/a.py'],
    ['/c/Users/kim/a.py', '[hidden: home folder]/a.py'],
    ['/mnt/c/Users/kim/a.py', '[hidden: home folder]/a.py'],
    ['/Users/kim/a.py', '[hidden: home folder]/a.py'],
    ['file:///C:/Users/kim/a', 'file:///[hidden: home folder]/a'],
    ['C--Users-kim-course', '[hidden: home folder]-course'],
    ['user samdoe42 and SamDoe42', 'user [hidden: username] and [hidden: username]'],
  ];
  for (const [input, expected] of cases) {
    it(input, () => {
      assert.equal(redact(input), expected);
    });
  }

  it("the student's own home folder in an unusual place", () => {
    const special = new Redactor({ home: 'D:\\Profiles\\kim', username: 'will', words: [] });
    assert.equal(special.redact('D:/Profiles/kim/x').text, '[hidden: home folder]/x');
    // "will" is an everyday word, so it stays in sentences.
    assert.equal(special.redact('it will work').text, 'it will work');
  });

  it("the student's own words, as whole words in any capitals", () => {
    const own = new Redactor({
      home: '',
      username: '',
      words: ['Ann', 'Ann Smith', 'C++ (x)', '李雷'],
    });
    assert.equal(
      own.redact('ann smith, ANN, planning').text,
      '[hidden: word], [hidden: word], planning',
    );
    assert.equal(
      own.redact('uses C++ (x) and 我是李雷。').text,
      'uses [hidden: word] and 我是[hidden: word]。',
    );
  });

  it('counts what it hides, by kind', () => {
    const { hidden } = redactor.redact('a@uni.nl b@uni.nl /home/kim/x');
    assert.deepEqual(hidden, { email: 2, 'home folder': 1 });
  });
});

describe('leaves normal text and code alone', () => {
  const unchanged = [
    'Date 2026-12-27 14:05:33, version 1.2.3-beta.4, 192.168.0.10',
    'commit 3d3c42e5aac5ba805825da76410c181273ba90b1',
    'id 550e8400-e29b-41d4-a716-446655440000, order 9876543210, time 1766800000',
    'ISBN 978-0-13-468599-1, 1,234,567,890 and 3.14159265358979',
    '+2026-12-27 10:00 a line in a diff',
    'from sklearn import tree  # sk-learn, a risk-assessment-tool-for-students',
    'tokenizer.pad_token = "<|endoftext|>"',
    'max_tokens=4096, token_type: "access_token_v2"',
    'const token = getToken(user1);',
    'if (password === user.password2) return;',
    'password: string; secret: boolean',
    'the password is wrong and the token is missing',
    'PRIMARY_KEY=id SORT_KEY=name',
    'KEYBOARD_LAYOUT=us-intl1',
    'API_KEY=<your key> and PASSWORD=${DB_PASSWORD}',
    'npm install docx@9.21.0, logo@2x.png, git@github.com:a/b.git',
    'someone@example.com, this@Main.finish()',
    'GET /users/42 and https://site.org/home/about',
    'docker run -u 1000:1000 -v /home/user/data:/data',
    '@property\ndef x(self): return self.home',
    'phi = (1 + 5 ** 0.5) / 2 and a = [10, 20, 30, 40]',
    'http://localhost:3000/@vite/client',
  ];
  for (const text of unchanged) {
    it(text.slice(0, 50).replace('\n', ' '), () => {
      assert.equal(redact(text), text);
    });
  }
});

it('stays fast on long and hostile text', () => {
  const hostile = [
    'token'.repeat(40_000),
    'a.'.repeat(100_000) + '@',
    '1 '.repeat(100_000),
    'A_'.repeat(100_000),
    'password is ' + 'x'.repeat(200_000),
    '-----BEGIN ' + 'PRIVATE KEY-----' + 'A'.repeat(200_000),
    'http://a:'.repeat(20_000),
    'password '.repeat(25_000),
    'password is '.repeat(18_000),
    'password for a '.repeat(14_000),
    'password="'.repeat(20_000),
    'password=' + '\\'.repeat(200_000),
    'password=\\\\\\"' + '\\'.repeat(200_000),
    '"password":'.repeat(18_000),
    'dbPassword'.repeat(20_000),
    'PASSWORD_'.repeat(22_000),
    'password=' + ','.repeat(200_000),
    'password=(' + '('.repeat(200_000),
    `password="${' "'.repeat(100_000)}`,
    '('.repeat(200_000) + 'password=x',
    'A=1 '.repeat(50_000) + 'PASSWORD=x',
    'cookie: '.repeat(25_000),
    'cookie: ' + 'a=b;'.repeat(50_000),
    'cookie: ' + 'a'.repeat(200_000),
    'mysql '.repeat(33_000),
    'mysql -p'.repeat(25_000),
    'login a '.repeat(25_000),
    'login password '.repeat(13_000),
    'echo a'.repeat(33_000),
    '.login("a", '.repeat(16_000),
    'getConnection('.repeat(14_000),
    '4111 '.repeat(40_000),
    '2345 6789 '.repeat(20_000),
    'NL91 ABNA '.repeat(20_000),
    '1'.repeat(200_000),
    'otp '.repeat(50_000),
    'verification code '.repeat(11_000),
    'call 1 '.repeat(28_000),
    '+1 '.repeat(66_000),
    ' '.repeat(200_000),
    '\\"'.repeat(100_000),
  ];
  for (const text of hostile) {
    const start = performance.now();
    redact(text);
    const elapsed = performance.now() - start;
    assert.ok(elapsed < 1500, `${text.slice(0, 30)} took ${Math.round(elapsed)} ms`);
  }
});
