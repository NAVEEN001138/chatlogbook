import type { Draft } from './draft/draft.js';
import { isEdited } from './draft/merge.js';
import { plural } from './plural.js';
import type { Redactor } from './redact/redactor.js';
import { studentFields, type Template } from './template/template.js';

export interface Finding {
  /** `fix`: the log is not ready. `note`: worth knowing, but nothing is wrong. */
  level: 'fix' | 'note';
  where: string;
  message: string;
}

/** Checks a draft against its template. Pure, so it can be tested without files. */
export function checkDraft(draft: Draft, template: Template, redactor: Redactor): Finding[] {
  const findings: Finding[] = [];
  const add = (level: Finding['level'], where: string, message: string): void => {
    findings.push({ level, where, message });
  };
  const checkPrivate = (where: string, text: string): void => {
    const kinds = Object.keys(redactor.redact(text).hidden);
    if (kinds.length > 0) {
      add('fix', where, `may contain private text (${kinds.join(', ')})`);
    }
  };

  const emptyAbout = [...template.about, ...template.closing]
    .filter(({ key, required }) => required && !draft.about[key]?.trim())
    .map(({ key }) => key);
  if (emptyAbout.length > 0) add('fix', 'about', `still empty: ${emptyAbout.join(', ')}`);

  const fields = studentFields(template);
  const known = new Set(fields.map((field) => field.key));
  let number = 0;
  draft.entries.forEach((entry, index) => {
    if (!entry.include) return;
    number++;
    const position = index + 1 === number ? '' : `, entry ${index + 1} in the file`;
    const where = `prompt ${number} (${entry.date || 'no date'}${position})`;
    const empty = fields.filter(({ key, required }) => required && !entry.student[key]?.trim());
    if (empty.length > 0) {
      add('fix', where, `still empty: ${empty.map(({ key }) => key).join(', ')}`);
    }
    for (const [key, value] of Object.entries(entry.student)) {
      if (!known.has(key) && value.trim()) {
        add('fix', where, `"${key}" is filled in, but the template has no such field`);
      }
      checkPrivate(`${where}, "${key}"`, value);
    }
    if (isEdited(entry)) {
      checkPrivate(where, `${entry.prompt}\n${entry.output}`);
      add('note', where, 'you edited the prompt or output; the log will say so');
    }
    if (!entry.output) add('note', where, 'no answer was recorded');
  });
  if (number === 0) add('fix', 'entries', 'the log would contain no prompts');
  const excluded = draft.entries.length - number;
  if (excluded > 0)
    add('note', 'entries', `${plural(excluded, 'prompt')} left out; the log will say so`);
  return findings;
}
