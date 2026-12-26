import path from 'node:path';
import { checkDraft } from '../check.js';
import { UserError } from '../errors.js';
import { exists, writeFileSafely } from '../io/files.js';
import { plural } from '../plural.js';
import { Redactor } from '../redact/redactor.js';
import { renderDocx } from '../render/docx.js';
import { buildLog } from '../render/log.js';
import { renderMarkdown } from '../render/markdown.js';
import { print, warn, type Context } from './context.js';
import { DEFAULT_DRAFT, loadTemplate, readDraft } from './files.js';
import { readArguments } from './options.js';

export const RENDER_HELP = `Usage: chatlogbook render [draft] [options]

Writes the log as Markdown and Word from a draft (default: ${DEFAULT_DRAFT}).

Options:
  --template <name|file>    Use another template than the draft was made with
  --out <name>              Name of the log without an ending (default: from the draft's name)
  --format <list>           md, docx, or both (default: md,docx)
  --force                   Replace log files that already exist`;

const FORMATS = ['md', 'docx'] as const;
type Format = (typeof FORMATS)[number];

function readFormats(text: string): Format[] {
  return [...new Set(text.split(',').map((part) => part.trim()))].map((part) => {
    const format = FORMATS.find((known) => known === part);
    if (!format) throw new UserError(`Unknown format "${part}". Use md, docx or md,docx.`);
    return format;
  });
}

export async function render(args: string[], context: Context): Promise<number> {
  const { values, positionals } = readArguments('render', args, {
    template: { type: 'string' },
    out: { type: 'string' },
    format: { type: 'string' },
    force: { type: 'boolean' },
  });
  if (positionals.length > 1) throw new UserError('Render one draft at a time.');
  const formats = readFormats(values.format ?? 'md,docx');
  const file = path.resolve(context.cwd, positionals[0] ?? DEFAULT_DRAFT);
  const draft = await readDraft(file);
  const template = await (values.template === undefined
    ? loadTemplate(draft.template, path.dirname(file))
    : loadTemplate(values.template, context.cwd));

  const base = values.out
    ? path.resolve(context.cwd, values.out.replace(/\.(?:md|docx)$/i, ''))
    : file.replace(/(?:\.draft)?\.json$/i, '');
  const targets = formats.map((format) => ({ format, target: `${base}.${format}` }));
  for (const { target } of targets) {
    // Students often finish a log in Word; that work must not be lost.
    if (!values.force && (await exists(target))) {
      throw new UserError(
        `${path.basename(target)} already exists. Use --force to replace it, or --out for another name.`,
      );
    }
  }

  const log = buildLog(draft, template);
  for (const { format, target } of targets) {
    await writeFileSafely(target, format === 'md' ? renderMarkdown(log) : await renderDocx(log));
    print(context, `Wrote ${path.basename(target)}`);
  }
  const findings = checkDraft(draft, template, new Redactor({ ...context, words: [] }));
  const open = findings.filter((finding) => finding.level === 'fix').length;
  if (open > 0)
    warn(context, `Note: ${plural(open, 'thing')} to fix first. See them with: chatlogbook check`);
  print(context, 'Read the log before you hand it in. Hiding private text can miss things.');
  return 0;
}
