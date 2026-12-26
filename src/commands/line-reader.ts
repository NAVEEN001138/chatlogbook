import { createInterface, type Interface } from 'node:readline';
import { setTimeout } from 'node:timers/promises';
import type { Context } from './context.js';

/** How long to wait for more lines. Pasted lines arrive together; typed ones do not. */
const PASTE_PAUSE_MS = 40;

/**
 * Asks one question at a time. Pasted text with several lines is one answer: otherwise its second
 * line would silently become the answer to the next question.
 */
export class LineReader {
  private readonly terminal: Interface;
  private readonly lines: string[] = [];
  private isClosed = false;
  private wake: () => void = () => undefined;

  constructor(private readonly context: Context) {
    this.terminal = createInterface({ input: context.stdin, output: context.stdout });
    this.terminal.on('line', (line) => {
      this.lines.push(line);
      this.wake();
    });
    // Also after Ctrl+C and Ctrl+D.
    this.terminal.on('close', () => {
      this.isClosed = true;
      this.wake();
    });
  }

  private async nextLine(): Promise<void> {
    while (this.lines.length === 0 && !this.isClosed) {
      await new Promise<void>((resolve) => (this.wake = resolve));
    }
  }

  /** Returns the answer, or null when the student closed the input. */
  async ask(prompt: string): Promise<string | null> {
    this.terminal.setPrompt(prompt);
    this.terminal.prompt();
    const answer: string[] = [];
    do {
      await this.nextLine();
      if (this.lines.length === 0) break;
      answer.push(...this.lines.splice(0));
      await setTimeout(PASTE_PAUSE_MS);
      // The last pasted line waits for Enter, and `line` holds it until then.
    } while (this.lines.length > 0 || (this.terminal.terminal && this.terminal.line !== ''));
    if (answer.length > 0) return answer.join('\n');
    this.context.stdout.write('\n');
    return null;
  }

  close(): void {
    this.terminal.close();
  }
}
