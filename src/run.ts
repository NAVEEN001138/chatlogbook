import { readFile } from 'node:fs/promises';
import { answer, ANSWER_HELP } from './commands/answer.js';
import { check, CHECK_HELP } from './commands/check.js';
import { collect, COLLECT_HELP } from './commands/collect.js';
import { print, warn, type Context } from './commands/context.js';
import { list, LIST_HELP } from './commands/list.js';
import { render, RENDER_HELP } from './commands/render.js';
import { messageOf, UserError } from './errors.js';

/** Exit codes, documented in the README. */
export const EXIT = { ok: 0, toFix: 1, usage: 2, crash: 3 } as const;

const HELP = `chatlogbook turns your own AI chats into the AI-use log your course asks for.
Everything stays on this computer.

Usage: chatlogbook <command> [options]

  list       Show the chats found on this computer
  collect    Copy the chats you choose into a draft file
  answer     Answer the questions of your course, one at a time
  check      List what is still missing in the draft
  render     Write the log as Markdown and Word

Help for one command: chatlogbook <command> --help
Version: chatlogbook --version`;

const COMMANDS = new Map([
  ['list', { run: list, help: LIST_HELP }],
  ['collect', { run: collect, help: COLLECT_HELP }],
  ['answer', { run: answer, help: ANSWER_HELP }],
  ['check', { run: check, help: CHECK_HELP }],
  ['render', { run: render, help: RENDER_HELP }],
]);

async function version(): Promise<string> {
  const text = await readFile(new URL('../package.json', import.meta.url), 'utf8');
  return (JSON.parse(text) as { version: string }).version;
}

/** Runs one command and returns the exit code. Never throws. */
export async function run(args: string[], context: Context): Promise<number> {
  const [name = '', ...rest] = args;
  try {
    if (name === '' || name === 'help' || name === '--help' || name === '-h') {
      print(context, HELP);
      return name === '' ? EXIT.usage : EXIT.ok;
    }
    if (name === '--version' || name === '-v') {
      print(context, await version());
      return EXIT.ok;
    }
    const command = COMMANDS.get(name);
    if (!command) throw new UserError(`Unknown command "${name}". See: chatlogbook --help`);
    if (rest.includes('--help') || rest.includes('-h')) {
      print(context, command.help);
      return EXIT.ok;
    }
    return await command.run(rest, context);
  } catch (error) {
    if (error instanceof UserError) {
      warn(context, `Error: ${error.message}`);
      return EXIT.usage;
    }
    // Only the kind of failure is shown: a stack trace could be pasted into a public issue.
    warn(context, `Unexpected error: ${messageOf(error)}`);
    warn(context, 'Set CHATLOGBOOK_DEBUG=1 to see where it happened.');
    if (context.env['CHATLOGBOOK_DEBUG'] && error instanceof Error) {
      warn(context, error.stack ?? '');
    }
    return EXIT.crash;
  }
}
