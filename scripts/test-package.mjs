// Installs the packed tool in an empty folder, as a user would, and runs the example there.
// This catches what the unit tests cannot: files missing from the package and a broken command.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const folder = mkdtempSync(path.join(os.tmpdir(), 'chatlogbook-package-'));
const isWindows = process.platform === 'win32';

const execute = (command, args, options = {}) =>
  execFileSync(command, args, {
    cwd: folder,
    encoding: 'utf8',
    env: { ...process.env, TZ: 'UTC' },
    stdio: ['ignore', 'pipe', 'inherit'],
    ...options,
  });

// Set by `npm run`. Starting npm through Node avoids the quoting rules of the Windows shell.
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Start this script with: npm run test:package');
const npm = (args, options) => execute(process.execPath, [npmCli, ...args], options);

/** The command that npm created. On Windows it is a .cmd file, which only a shell can start. */
const run = (args) =>
  isWindows
    ? execute(`node_modules\\.bin\\chatlogbook.cmd ${args.join(' ')}`, [], { shell: true })
    : execute('node_modules/.bin/chatlogbook', args);

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

try {
  const packed = JSON.parse(
    npm(['pack', '--json', '--ignore-scripts', '--pack-destination', folder], { cwd: repo }),
  );
  const [{ filename, files }] = Array.isArray(packed) ? packed : Object.values(packed);
  const extra = files.filter(({ path: name }) => /^(src|test|build|node_modules)\//.test(name));
  assert(extra.length === 0, `The package holds files it should not: ${extra[0]?.path}`);

  writeFileSync(path.join(folder, 'package.json'), '{ "private": true }');
  npm(['install', '--no-audit', '--no-fund', `./${filename}`]);
  const { version } = JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8'));
  assert(run(['--version']).trim() === version, 'Wrong version');

  const examples = path.join(folder, 'node_modules', 'chatlogbook', 'examples');
  for (const name of ['history', 'chatgpt-export', 'ai-log.draft.json', 'course-template.json']) {
    cpSync(path.join(examples, name), path.join(folder, name), { recursive: true });
  }
  const data = ['--data', 'claude-code=history/claude', '--data', 'codex=history/codex'];
  const sample = [...data, '--export', 'chatgpt-export'];
  const project = ['--project', '/home/sam/courses/cs101'];
  assert(run(['list', ...sample]).includes('4 chats with 7 prompts'), 'list failed');
  run(['collect', '--all', '--out', 'my-log.draft.json', ...project, ...sample]);
  run(['collect', '1add', '--out', 'my-log.draft.json', ...sample]);
  const mine = JSON.parse(readFileSync(path.join(folder, 'my-log.draft.json'), 'utf8'));
  assert(mine.entries.length === 6, 'collect failed');

  run(['check', 'ai-log.draft.json']);
  run(['render', 'ai-log.draft.json']);
  const log = readFileSync(path.join(folder, 'ai-log.md'), 'utf8');
  const expected = readFileSync(path.join(examples, 'ai-log.md'), 'utf8').replaceAll('\r\n', '\n');
  assert(log === expected, 'The log differs from examples/ai-log.md');
  for (const template of ['utrecht-style', 'maastricht-style', 'course-template.json']) {
    run(['render', 'ai-log.draft.json', '--template', template, '--out', `log-${template}`]);
    assert(statSync(path.join(folder, `log-${template}.docx`)).size > 5000, `${template} failed`);
  }
  console.log(`The package works: ${filename}, ${files.length} files.`);
} finally {
  rmSync(folder, { recursive: true, force: true });
}
