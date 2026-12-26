import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { parseDraft, type Draft } from '../draft/draft.js';
import { messageOf, UserError } from '../errors.js';
import { BUILTIN_TEMPLATES } from '../template/builtin.js';
import { parseTemplate, type Template } from '../template/template.js';

export const DEFAULT_DRAFT = 'ai-log.draft.json';

const MEGABYTE = 1024 * 1024;
const MAX_DRAFT_BYTES = 256 * MEGABYTE;
const MAX_SMALL_FILE_BYTES = MEGABYTE;

async function readText(file: string, maxBytes: number, whatToDo: string): Promise<string> {
  try {
    const { size } = await stat(file);
    if (size > maxBytes) {
      throw new Error(`the file is larger than ${maxBytes / MEGABYTE} MB`);
    }
    return await readFile(file, 'utf8');
  } catch (error) {
    const isMissing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    const reason = isMissing ? 'the file does not exist' : messageOf(error);
    throw new UserError(`Cannot read ${file}: ${reason}. ${whatToDo}`);
  }
}

export async function readDraft(file: string): Promise<Draft> {
  const text = await readText(file, MAX_DRAFT_BYTES, 'Create one with: chatlogbook collect');
  return parseDraft(text, path.basename(file));
}

/** One word or phrase per line. Empty lines are ignored. */
export async function readWords(file: string): Promise<string[]> {
  const text = await readText(file, MAX_SMALL_FILE_BYTES, 'Check --hide-file.');
  return text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Finds a built-in template by name, or reads a course template from a JSON file. */
export async function loadTemplate(nameOrFile: string, folder: string): Promise<Template> {
  const builtin = BUILTIN_TEMPLATES.find((template) => template.name === nameOrFile);
  if (builtin) return builtin;
  const names = BUILTIN_TEMPLATES.map((template) => template.name).join(', ');
  const file = path.resolve(folder, nameOrFile);
  const help = `Use a template file, or one of the built-in templates: ${names}.`;
  return parseTemplate(await readText(file, MAX_SMALL_FILE_BYTES, help), path.basename(file));
}

/** How a draft remembers its template: a built-in name, or the path as seen from the draft. */
export function templateReference(nameOrFile: string, cwd: string, draftFile: string): string {
  if (BUILTIN_TEMPLATES.some((template) => template.name === nameOrFile)) return nameOrFile;
  const relative = path.relative(path.dirname(draftFile), path.resolve(cwd, nameOrFile));
  return relative.replaceAll('\\', '/');
}
