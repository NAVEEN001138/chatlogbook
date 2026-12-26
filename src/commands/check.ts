import path from 'node:path';
import { checkDraft, type Finding } from '../check.js';
import { UserError } from '../errors.js';
import { Redactor } from '../redact/redactor.js';
import { studentFields } from '../template/template.js';
import { print, type Context } from './context.js';
import { DEFAULT_DRAFT, loadTemplate, readDraft } from './files.js';
import { readArguments } from './options.js';

export const CHECK_HELP = `Usage: chatlogbook check [draft] [options]

Lists empty answers and other problems in a draft (default: ${DEFAULT_DRAFT}).
Ends with exit code 1 when something still needs fixing.

Options:
  --template <name|file>    Check against another template than the draft was made with`;

export async function check(args: string[], context: Context): Promise<number> {
  const { values, positionals } = readArguments('check', args, { template: { type: 'string' } });
  if (positionals.length > 1) throw new UserError('Check one draft at a time.');
  const file = path.resolve(context.cwd, positionals[0] ?? DEFAULT_DRAFT);
  const draft = await readDraft(file);
  const template = await (values.template === undefined
    ? loadTemplate(draft.template, path.dirname(file))
    : loadTemplate(values.template, context.cwd));

  const findings = checkDraft(draft, template, new Redactor({ ...context, words: [] }));
  const show = (level: Finding['level'], title: string): number => {
    const matching = findings.filter((finding) => finding.level === level);
    if (matching.length > 0) print(context, title);
    for (const { where, message } of matching) print(context, `  ${where}: ${message}`);
    return matching.length;
  };
  const toFix = show('fix', 'To fix:');
  const hints = [...template.about, ...template.closing, ...studentFields(template)].filter(
    ({ help }) => help && findings.some(({ message }) => message.startsWith('still empty')),
  );
  if (hints.length > 0) print(context, 'What the fields ask:');
  for (const { key, label, help } of hints) print(context, `  ${key} (${label}): ${help}`);
  show('note', 'Good to know:');
  print(
    context,
    toFix > 0
      ? `\n${toFix} to fix in ${path.basename(file)}. To fill in empty answers: chatlogbook answer`
      : `\n${path.basename(file)} is complete. Next: chatlogbook render`,
  );
  return toFix > 0 ? 1 : 0;
}
