import type { Block, Cell, LogDocument } from './blocks.js';
import { showHiddenCharacters } from './characters.js';

/** Characters that can start markup anywhere in a line. */
const INLINE_MARKUP = /[\\`*_[\]<>|~$&]/g;

/** `#`, `-`, `+`, `=` or `1.` at the start of a line would become a heading or a list. */
const LINE_START = /^(\s*)(?:([#+=-])|(\d{1,9})([.)]))/;

function escapeLine(line: string): string {
  return line
    .replace(INLINE_MARKUP, (character) =>
      character === '<' ? '&lt;' : character === '&' ? '&amp;' : `\\${character}`,
    )
    .replace(LINE_START, (_all, space: string, mark?: string, digits?: string, dot?: string) =>
      mark ? `${space}\\${mark}` : `${space}${digits ?? ''}\\${dot ?? ''}`,
    )
    .replace(/^\s+/, (space) => '&nbsp;'.repeat(space.replaceAll('\t', '    ').length));
}

const toLines = (text: string): string[] =>
  showHiddenCharacters(text)
    .trimEnd()
    .split(/\r\n|\r|\n/);

/** Any text as Markdown that shows exactly that text, joined with the given line break. */
function escapeText(text: string, lineBreak: string): string {
  return toLines(text).map(escapeLine).join(lineBreak);
}

function inline(cell: Cell, lineBreak: string): string {
  const escaped = escapeText(cell.text, lineBreak);
  return cell.tone === 'note' && escaped ? `*${escaped}*` : escaped;
}

/** A code block whose fence is longer than any run of backticks inside, so nothing can close it. */
function fence(content: string): string {
  const text = showHiddenCharacters(content);
  let longest = 2;
  for (const [run] of text.matchAll(/`{3,}/g)) longest = Math.max(longest, run.length);
  const mark = '`'.repeat(longest + 1);
  return `${mark}text\n${text.replace(/\r\n?/g, '\n')}\n${mark}`;
}

const row = (cells: string[]): string => `| ${cells.join(' | ')} |`;

function table(headers: string[], rows: Cell[][]): string {
  return [
    row(headers.map((header) => escapeText(header, ' '))),
    row(headers.map(() => '---')),
    ...rows.map((cells) => row(cells.map((cell) => inline(cell, '<br>')))),
  ].join('\n');
}

function renderBlock(block: Block): string {
  switch (block.type) {
    case 'heading':
      return `${'#'.repeat(block.level)} ${escapeText(block.text, ' ')}`;
    case 'paragraph':
      return block.strong ? `**${inline(block.cell, ' ')}**` : inline(block.cell, '<br>\n');
    case 'label':
      return `**${escapeText(block.text, ' ')}**`;
    case 'list':
      return block.items.map((item) => `- ${escapeText(item, ' ')}`).join('\n');
    case 'pairs':
      return table(
        ['Field', 'Value'],
        block.rows.map(([label, cell]) => [{ text: label, tone: 'text' }, cell]),
      );
    case 'table':
      return table(block.headers, block.rows);
    case 'verbatim':
      return fence(block.text);
  }
}

/**
 * The log as GitHub-flavoured Markdown. No text from a chat can turn into markup;
 * only a bare web address may become clickable, which still shows where it goes.
 */
export function renderMarkdown(document: LogDocument): string {
  return `${document.blocks.map(renderBlock).join('\n\n')}\n`;
}
