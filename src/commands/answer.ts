import { stat } from 'node:fs/promises';
import path from 'node:path';
import { serializeDraft, type Draft } from '../draft/draft.js';
import {
  answerTo,
  earlierAnswer,
  isOpen,
  questionsFor,
  repeatAnswer,
  type Question,
} from '../draft/questions.js';
import { messageOf, UserError } from '../errors.js';
import { writeFileSafely } from '../io/files.js';
import { plural } from '../plural.js';
import { Redactor } from '../redact/redactor.js';
import { showHiddenCharacters } from '../render/characters.js';
import { print, type Context } from './context.js';
import { DEFAULT_DRAFT, loadTemplate, readDraft } from './files.js';
import { LineReader } from './line-reader.js';
import { readArguments } from './options.js';
import { oneLine, shorten } from './terminal-text.js';

const KEYS = `Type your answer and press Enter. Every answer is saved at once.
  Enter       skip this question for now
  /back       return to the question before
  /same       use your own earlier answer to this question again
  /same 3     the same, for this prompt and the next two
  /show       show the whole prompt and output
  /out        leave this prompt out of the log
  /in         put a prompt that you left out back in
  /quit       stop. Run the command again to go on
  /help       show this list
To start an answer with a slash, type two: //`;

export const ANSWER_HELP = `Usage: chatlogbook answer [draft]

Asks for every empty answer in a draft (default: ${DEFAULT_DRAFT}), one at a time.
It never writes or suggests an answer: every word comes from you.

${KEYS}`;

const EXCERPT = 280;

type Step = 'next' | 'stay' | 'back' | 'quit';

/** Goes through the questions of one draft. */
class Session {
  private readonly questions: Question[];
  private shownEntry: Question['entry'] | undefined;
  private version: string;

  constructor(
    private readonly context: Context,
    private readonly file: string,
    private readonly draft: Draft,
    template: Parameters<typeof questionsFor>[1],
    private readonly redactor: Redactor,
    version: string,
  ) {
    this.questions = questionsFor(draft, template);
    this.version = version;
  }

  get openCount(): { required: number; optional: number } {
    const open = this.questions.filter(isOpen);
    const required = open.filter((question) => question.required).length;
    return { required, optional: open.length - required };
  }

  async run(reader: LineReader): Promise<void> {
    let index = this.nextOpen(-1);
    while (index !== -1) {
      const question = this.questions[index];
      if (!question) return;
      this.show(question, index);
      const line = await reader.ask('> ');
      if (line === null) return;
      const step = await this.handle(line, question, index);
      if (step === 'quit') return;
      if (step === 'next') index = this.nextOpen(index);
      else if (step === 'back') index = Math.max(0, index - 1);
    }
  }

  private nextOpen(after: number): number {
    return this.questions.findIndex((question, index) => index > after && isOpen(question));
  }

  private show(question: Question, index: number): void {
    const { entry, label, help, required } = question;
    if (entry !== this.shownEntry) this.showEntry(entry);
    this.shownEntry = entry;
    print(this.context, `\n${label}${required ? '' : ' (optional)'}${help ? `: ${help}` : ''}`);
    const current = answerTo(question);
    if (current) print(this.context, `Your answer now: ${this.excerpt(current)}`);
    const earlier = current ? null : earlierAnswer(this.questions, index);
    if (earlier?.entry) {
      print(this.context, `(/same uses your answer from prompt ${this.numberOf(earlier.entry)})`);
    }
  }

  private showEntry(entry: Question['entry']): void {
    if (!entry) {
      print(this.context, '\n--- About you and the assignment ---');
      return;
    }
    const position = `Prompt ${this.numberOf(entry)} of ${this.draft.entries.length}`;
    const tool = entry.model ? `${entry.tool} (${entry.model})` : entry.tool;
    const state = entry.include ? '' : ' (left out)';
    print(
      this.context,
      `\n--- ${position}${state}, ${entry.date || 'no date'}, ${oneLine(tool)} ---`,
    );
    print(this.context, `Prompt: ${this.excerpt(entry.prompt) || '(no text)'}`);
    print(this.context, `Output: ${this.excerpt(entry.output) || '(no answer recorded)'}`);
  }

  private numberOf(entry: NonNullable<Question['entry']>): number {
    return this.draft.entries.indexOf(entry) + 1;
  }

  private readonly excerpt = (text: string): string =>
    // Only the start is needed, and an output can be very long.
    shorten(oneLine(text.slice(0, EXCERPT * 8)), EXCERPT);

  private async handle(line: string, question: Question, index: number): Promise<Step> {
    const text = line.trim();
    if (text === '') return 'next';
    if (!text.startsWith('/') || text.startsWith('//')) {
      return this.save(question, text.replace(/^\/\//, '/'));
    }
    const { entry } = question;
    const [command = '', argument = ''] = text.toLowerCase().split(/\s+/);
    switch (command) {
      case '/back':
        return 'back';
      case '/quit':
        return 'quit';
      case '/help':
        print(this.context, KEYS);
        return 'stay';
      case '/same':
        return this.repeat(index, argument);
      case '/show':
        if (entry) this.showWhole(entry);
        else print(this.context, 'This question is not about a prompt.');
        return 'stay';
      case '/out':
      case '/in':
        if (!entry) {
          print(this.context, 'This question is not about a prompt.');
          return 'stay';
        }
        entry.include = command === '/in';
        await this.write();
        print(
          this.context,
          entry.include
            ? 'This prompt is in the log again.'
            : 'Left out. The log will count it. To undo this: /back, then /in',
        );
        return entry.include ? 'stay' : 'next';
      default:
        print(this.context, `Unknown command ${command}. See /help. For an answer, start with //`);
        return 'stay';
    }
  }

  private async save(question: Question, answer: string): Promise<Step> {
    question.answers[question.key] = answer;
    await this.write(answer);
    const kinds = Object.keys(this.redactor.redact(answer).hidden);
    if (kinds.length > 0) {
      print(
        this.context,
        `Saved. It may contain private text (${kinds.join(', ')}). To change it: /back`,
      );
    }
    return 'next';
  }

  private async repeat(index: number, argument: string): Promise<Step> {
    const count = argument === '' ? 1 : Number(argument);
    if (!Number.isInteger(count) || count < 1) {
      print(this.context, 'Write a number after /same, for example /same 3');
      return 'stay';
    }
    const result = repeatAnswer(this.questions, index, count);
    if (!result) {
      print(this.context, 'There is no earlier answer of yours to use here.');
      return 'stay';
    }
    await this.write();
    const answer = this.excerpt(answerTo(result.from));
    print(this.context, `Used for ${plural(result.filled.length, 'prompt')}: ${answer}`);
    return 'next';
  }

  private showWhole({ prompt, output }: NonNullable<Question['entry']>): void {
    print(this.context, `\nPrompt:\n${showHiddenCharacters(prompt) || '(no text)'}`);
    print(this.context, `\nOutput:\n${showHiddenCharacters(output) || '(no answer recorded)'}`);
  }

  /** Saves the draft, unless another program changed the file since the last save. */
  private async write(answer?: string): Promise<void> {
    try {
      if ((await versionOf(this.file)) !== this.version) {
        throw new Error('another program changed it while you were answering');
      }
      await writeFileSafely(this.file, serializeDraft(this.draft));
      this.version = await versionOf(this.file);
    } catch (error) {
      const lost = answer === undefined ? '' : `\nYour last answer was not saved: ${answer}`;
      throw new UserError(
        `Cannot save ${path.basename(this.file)}: ${messageOf(error)}. ` +
          `Earlier answers are safe. Start again with: chatlogbook answer${lost}`,
      );
    }
  }
}

async function versionOf(file: string): Promise<string> {
  const { mtimeMs, size } = await stat(file);
  return `${mtimeMs}/${size}`;
}

function describeOpen({ required, optional }: Session['openCount']): string {
  const extra = optional > 0 ? ` and ${plural(optional, 'optional one')}` : '';
  return `${plural(required, 'empty answer')}${extra}`;
}

export async function answer(args: string[], context: Context): Promise<number> {
  const { positionals } = readArguments('answer', args, {});
  if (positionals.length > 1) throw new UserError('Answer the questions of one draft at a time.');
  const file = path.resolve(context.cwd, positionals[0] ?? DEFAULT_DRAFT);
  if (!context.isInteractive) {
    throw new UserError(
      'This command asks questions, so it needs a terminal that you can type in. ' +
        `On Windows, use PowerShell or Windows Terminal. You can also write in ${path.basename(file)} ` +
        'with a text editor.',
    );
  }
  const draft = await readDraft(file);
  const version = await versionOf(file);
  const template = await loadTemplate(draft.template, path.dirname(file));
  const redactor = new Redactor({ ...context, words: [] });
  const session = new Session(context, file, draft, template, redactor, version);

  const name = path.basename(file);
  const { required, optional } = session.openCount;
  if (required + optional === 0) {
    print(context, `${name} has no empty answers. Next: chatlogbook check`);
    return 0;
  }
  print(context, `${name}: ${describeOpen(session.openCount)}.\n\n${KEYS}`);
  const reader = new LineReader(context);
  try {
    await session.run(reader);
  } finally {
    reader.close();
  }
  print(
    context,
    session.openCount.required > 0
      ? `\nSaved. Still open: ${describeOpen(session.openCount)}. Go on with: chatlogbook answer`
      : '\nSaved. Everything required has an answer. Next: chatlogbook check',
  );
  return 0;
}
