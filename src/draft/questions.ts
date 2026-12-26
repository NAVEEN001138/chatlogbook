import { studentFields, type AboutField, type Template } from '../template/template.js';
import type { Draft, DraftEntry } from './draft.js';

/** One field that the student fills in, wherever it is stored in the draft. */
export interface Question {
  label: string;
  /** What the template asks. */
  help: string;
  required: boolean;
  key: string;
  /** The prompt it is about, or null for the whole assignment. */
  entry: DraftEntry | null;
  /** The group of answers it belongs to: `draft.about` or `entry.student`. */
  answers: Record<string, string>;
}

/** Every question of a template in the order of the log: about, each prompt, closing. */
export function questionsFor(draft: Draft, template: Template): Question[] {
  const general = ({ label, help, required, key }: AboutField): Question => ({
    label,
    help,
    required,
    key,
    entry: null,
    answers: draft.about,
  });
  const fields = studentFields(template);
  return [
    ...template.about.map(general),
    ...draft.entries.flatMap((entry) =>
      fields.map(({ label, help, required, key }): Question => ({
        label,
        help,
        required,
        key,
        entry,
        answers: entry.student,
      })),
    ),
    ...template.closing.map(general),
  ];
}

export const answerTo = (question: Question): string =>
  question.answers[question.key]?.trim() ? (question.answers[question.key] ?? '') : '';

/** True when the log will contain the field but it has no answer yet. */
export const isOpen = (question: Question): boolean =>
  (question.entry?.include ?? true) && answerTo(question) === '';

/**
 * The student's own answer to the same field at the nearest earlier prompt in the log, or null.
 * It is only used when the student asks for it.
 */
export function earlierAnswer(questions: readonly Question[], index: number): Question | null {
  const current = questions[index];
  if (!current?.entry) return null;
  return (
    questions
      .slice(0, index)
      .findLast(
        (question) =>
          question.key === current.key && question.entry?.include === true && answerTo(question),
      ) ?? null
  );
}

/** Copies the earlier answer to this question and the same field of the next prompts. */
export function repeatAnswer(
  questions: readonly Question[],
  index: number,
  count: number,
): { from: Question; filled: Question[] } | null {
  const from = earlierAnswer(questions, index);
  const current = questions[index];
  if (!from || !current) return null;
  const filled = [
    current,
    // Answers that exist already are never replaced.
    ...questions.slice(index + 1).filter((next) => next.key === current.key && isOpen(next)),
  ]
    .filter((question) => question.entry)
    .slice(0, count);
  for (const question of filled) question.answers[question.key] = answerTo(from);
  return { from, filled };
}
