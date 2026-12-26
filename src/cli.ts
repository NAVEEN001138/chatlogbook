#!/usr/bin/env node
import os from 'node:os';
import { run } from './run.js';

/** Some systems (containers, for example) have no user name to give. */
function username(): string {
  try {
    return os.userInfo().username;
  } catch {
    return '';
  }
}

// `chatlogbook list | head` closes the pipe early; that is not an error.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EPIPE') throw error;
  process.exit(0);
});

process.exitCode = await run(process.argv.slice(2), {
  cwd: process.cwd(),
  env: process.env,
  home: os.homedir(),
  username: username(),
  stdin: process.stdin,
  stdout: process.stdout,
  stderr: process.stderr,
  isInteractive: process.stdin.isTTY && process.stdout.isTTY,
});
