import type { Readable, Writable } from 'node:stream';

/** Everything a command may touch outside its arguments. Tests pass their own. */
export interface Context {
  cwd: string;
  env: NodeJS.ProcessEnv;
  home: string;
  username: string;
  stdin: Readable;
  stdout: Writable;
  stderr: Writable;
  /** True when a person can answer questions in the terminal. */
  isInteractive: boolean;
}

export const print = (context: Context, line = ''): void => {
  context.stdout.write(`${line}\n`);
};

/** Notes and warnings go to stderr, so that they never mix with a command's output. */
export const warn = (context: Context, line: string): void => {
  context.stderr.write(`${line}\n`);
};
