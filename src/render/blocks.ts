/**
 * The log as a list of plain blocks. The content of a log is decided once, here and in `log.ts`;
 * the Markdown and Word writers only decide how each block looks.
 */

export interface Cell {
  text: string;
  /** `note` marks words from the tool, such as "to complete", as different from log content. */
  tone: 'text' | 'note';
}

export type Block =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'paragraph'; cell: Cell; strong?: boolean }
  /** A short label above a longer text. */
  | { type: 'label'; text: string }
  | { type: 'list'; items: string[] }
  /** Label and value, two columns. */
  | { type: 'pairs'; rows: [string, Cell][] }
  | { type: 'table'; headers: string[]; rows: Cell[][] }
  /** A prompt or an answer, shown character for character. */
  | { type: 'verbatim'; text: string };

export interface LogDocument {
  title: string;
  page: 'portrait' | 'landscape';
  blocks: Block[];
}

export const text = (value: string): Cell => ({ text: value, tone: 'text' });
export const note = (value: string): Cell => ({ text: value, tone: 'note' });
