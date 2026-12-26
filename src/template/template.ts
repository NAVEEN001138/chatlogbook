import { parseEditedJson } from '../edited-json.js';
import { UserError } from '../errors.js';
import { asArray, isObject, type JsonObject } from '../json.js';

export const TEMPLATE_FORMAT = 'chatlogbook-template/1';

/** Values the tool fills in for every prompt. */
export const ENTRY_VALUES = {
  number: 'number of the prompt in the log',
  date: 'date and time',
  tool: 'tool and version',
  model: 'model, when the tool recorded it',
  toolAndModel: 'tool, version and model together',
  prompt: 'the prompt',
  output: 'the answer',
} as const;

export type EntryValue = keyof typeof ENTRY_VALUES | `student.${string}`;

export interface TemplateField {
  label: string;
  value: EntryValue;
  /** Student fields only: `check` reports it while it is empty. */
  required: boolean;
  /** A short hint shown by `check`. */
  help: string;
}

export interface AboutField {
  label: string;
  key: string;
  required: boolean;
  help: string;
}

export interface Template {
  name: string;
  title: string;
  intro: string;
  /** `table`: one row for each prompt. `forms`: one form for each prompt. */
  layout: 'table' | 'forms';
  page: 'portrait' | 'landscape';
  /** Details at the top of the log. */
  about: AboutField[];
  fields: TemplateField[];
  /** Longer answers about the whole assignment, printed after the prompts. */
  closing: AboutField[];
}

const KEY = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;

class TemplateReader {
  readonly errors: string[] = [];

  fail(where: string, message: string): void {
    this.errors.push(`${where} ${message}`);
  }

  allowOnly(source: JsonObject, keys: string[], where: string): void {
    for (const key of Object.keys(source)) {
      if (!keys.includes(key)) {
        this.fail(where, `has an unknown setting "${key}". Known: ${keys.join(', ')}`);
      }
    }
  }

  text(source: JsonObject, key: string, where: string, fallback?: string): string {
    const value = source[key];
    if (value === undefined && fallback !== undefined) return fallback;
    if (typeof value === 'string' && (value.trim() !== '' || fallback !== undefined)) return value;
    this.fail(where, `needs "${key}" as text`);
    return '';
  }

  flag(source: JsonObject, key: string, where: string): boolean {
    const value = source[key];
    if (value !== undefined && typeof value !== 'boolean') {
      this.fail(where, `needs "${key}" as true or false, without quotes`);
    }
    return value === true;
  }

  choice<T extends string>(source: JsonObject, key: string, choices: readonly [T, ...T[]]): T {
    const value = source[key];
    const found = choices.find((choice) => choice === value);
    if (value !== undefined && !found) {
      this.fail('The template', `needs "${key}" to be one of: ${choices.join(', ')}`);
    }
    return found ?? choices[0];
  }

  list(source: JsonObject, key: string): JsonObject[] {
    const value = source[key];
    if (value !== undefined && !Array.isArray(value)) {
      this.fail('The template', `needs "${key}" as a list: [ ... ]`);
    }
    return asArray(value).map((item, index) => {
      if (!isObject(item)) this.fail(`${key}[${index + 1}]`, 'must be a group: { ... }');
      return isObject(item) ? item : {};
    });
  }

  aboutFields(source: JsonObject, key: string): AboutField[] {
    return this.list(source, key).map((item, index) => {
      const where = `${key}[${index + 1}]`;
      this.allowOnly(item, ['label', 'key', 'required', 'help'], where);
      const name = this.text(item, 'key', where);
      if (name && !KEY.test(name)) {
        this.fail(where, `has the key "${name}". Use letters and digits only, such as "studentId"`);
      }
      return {
        label: this.text(item, 'label', where),
        key: name,
        required: this.flag(item, 'required', where),
        help: this.text(item, 'help', where, ''),
      };
    });
  }

  fields(source: JsonObject): TemplateField[] {
    const fields = this.list(source, 'fields').map((item, index) => {
      const where = `fields[${index + 1}]`;
      this.allowOnly(item, ['label', 'value', 'required', 'help'], where);
      const value = this.text(item, 'value', where);
      const isStudent = value.startsWith('student.') && KEY.test(value.slice('student.'.length));
      if (value && !isStudent && !Object.hasOwn(ENTRY_VALUES, value)) {
        const known = [...Object.keys(ENTRY_VALUES), 'student.<name>'].join(', ');
        this.fail(where, `has the unknown value "${value}". Known: ${known}`);
      }
      const required = this.flag(item, 'required', where);
      if (required && !isStudent) {
        this.fail(where, 'can only be "required" when the student writes it (student.<name>)');
      }
      return {
        label: this.text(item, 'label', where),
        value: value as EntryValue,
        required,
        help: this.text(item, 'help', where, ''),
      };
    });
    const values = fields.map((field): string => field.value);
    for (const value of new Set(
      values.filter((value, i) => value && values.indexOf(value) !== i),
    )) {
      this.fail('fields', `use "${value}" more than once`);
    }
    for (const needed of ['prompt', 'output'] as const) {
      // A log that silently misses the prompt or the answer would not be a log.
      if (!values.includes(needed)) this.fail('fields', `must contain the value "${needed}"`);
    }
    return fields;
  }
}

/** Reads a course template and reports every mistake at once. */
export function parseTemplate(text: string, file: string): Template {
  const source = parseEditedJson(text, file);
  if (!isObject(source) || source['format'] !== TEMPLATE_FORMAT) {
    throw new UserError(`${file} is not a template: "format" must be "${TEMPLATE_FORMAT}".`);
  }
  const reader = new TemplateReader();
  const known = [
    'format',
    'name',
    'title',
    'intro',
    'layout',
    'page',
    'about',
    'fields',
    'closing',
  ];
  reader.allowOnly(source, known, 'The template');
  const template: Template = {
    name: reader.text(source, 'name', 'The template'),
    title: reader.text(source, 'title', 'The template'),
    intro: reader.text(source, 'intro', 'The template', ''),
    layout: reader.choice(source, 'layout', ['forms', 'table']),
    page: reader.choice(source, 'page', ['portrait', 'landscape']),
    about: reader.aboutFields(source, 'about'),
    fields: reader.fields(source),
    closing: reader.aboutFields(source, 'closing'),
  };
  const keys = [...template.about, ...template.closing].map((field) => field.key);
  for (const key of new Set(keys.filter((key, i) => key && keys.indexOf(key) !== i))) {
    reader.fail('about and closing', `use the key "${key}" more than once`);
  }
  if (reader.errors.length > 0) {
    throw new UserError(
      `${file} has mistakes:\n${reader.errors.map((error) => `  - ${error}`).join('\n')}`,
    );
  }
  return template;
}

/** The fields that the student fills in for each prompt, with their key in the draft. */
export function studentFields(template: Template): (TemplateField & { key: string })[] {
  return template.fields
    .filter((field) => field.value.startsWith('student.'))
    .map((field) => ({ ...field, key: field.value.slice('student.'.length) }));
}

export function aboutKeys(template: Template): string[] {
  return [...template.about, ...template.closing].map((field) => field.key);
}
