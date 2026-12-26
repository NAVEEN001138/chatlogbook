import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  LevelFormat,
  Packer,
  PageNumber,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import type { Block, Cell, LogDocument } from './blocks.js';

/** A4 with 2 cm margins, in twentieths of a point. */
const PAGE = { width: 11906, height: 16838, margin: 1134 };
const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3] as const;
const GREY = '595959';
const BORDER = { style: BorderStyle.SINGLE, size: 4, color: 'BFBFBF' };
const BORDERS = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };
const CELL_MARGINS = { top: 60, bottom: 60, left: 100, right: 100 };

/**
 * XML cannot hold most control characters or half of a surrogate pair, and Word refuses to open a
 * file with one. They become a visible replacement sign instead of disappearing.
 */
export function toXmlText(text: string): string {
  return (
    text
      .toWellFormed()
      // eslint-disable-next-line no-control-regex -- these characters are the point
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '\uFFFD')
  );
}

const toLines = (text: string): string[] => toXmlText(text).split(/\r\n|\r|\n/);

const cellRun = (line: string, cell: Cell): TextRun =>
  new TextRun(cell.tone === 'note' ? { text: line, italics: true, color: GREY } : line);

function cellParagraphs(cell: Cell, bold = false): Paragraph[] {
  return toLines(cell.text).map(
    (line) =>
      new Paragraph({
        children: [bold ? new TextRun({ text: line, bold }) : cellRun(line, cell)],
      }),
  );
}

function table(widths: number[], headers: string[] | null, rows: Cell[][]): Table {
  const tableRow = (cells: Cell[], isHeader: boolean): TableRow =>
    new TableRow({
      tableHeader: isHeader,
      children: cells.map(
        (cell, column) =>
          new TableCell({
            borders: BORDERS,
            margins: CELL_MARGINS,
            width: { size: widths[column] ?? 0, type: WidthType.DXA },
            ...(isHeader ? { shading: { type: ShadingType.CLEAR, fill: 'E7E6E6' } } : {}),
            children: cellParagraphs(cell, isHeader),
          }),
      ),
    });
  const header = headers?.map((label): Cell => ({ text: label, tone: 'text' }));
  return new Table({
    layout: TableLayoutType.FIXED,
    width: { size: widths.reduce((sum, width) => sum + width, 0), type: WidthType.DXA },
    columnWidths: widths,
    rows: [...(header ? [tableRow(header, true)] : []), ...rows.map((row) => tableRow(row, false))],
  });
}

/** Columns with long content get more room; every column keeps a readable minimum. */
function columnWidths(headers: string[], rows: Cell[][], total: number): number[] {
  const weights = headers.map((header, column) => {
    const longest = Math.max(header.length, ...rows.map((row) => row[column]?.text.length ?? 0));
    return Math.min(Math.max(longest, 12), 60);
  });
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map((weight) => Math.floor((total * weight) / sum));
}

function renderBlock(block: Block, width: number): (Paragraph | Table)[] {
  switch (block.type) {
    case 'heading':
      return [
        new Paragraph({
          text: toXmlText(block.text),
          heading: HEADINGS[block.level - 1] ?? 'Heading3',
        }),
      ];
    case 'label':
      return [new Paragraph({ style: 'Label', text: toXmlText(block.text) })];
    case 'paragraph':
      return cellParagraphs(block.cell, block.strong);
    case 'list':
      return block.items.map(
        (item) =>
          new Paragraph({ text: toXmlText(item), numbering: { reference: 'bullets', level: 0 } }),
      );
    case 'pairs': {
      const label = Math.floor(width * 0.28);
      const rows = block.rows.map(([name, cell]): Cell[] => [{ text: name, tone: 'text' }, cell]);
      // Word glues two tables together unless a paragraph stands between them.
      return [table([label, width - label], null, rows), new Paragraph('')];
    }
    case 'table': {
      const widths = columnWidths(block.headers, block.rows, width);
      return [table(widths, block.headers, block.rows), new Paragraph('')];
    }
    case 'verbatim':
      return toLines(block.text).map((line) => new Paragraph({ style: 'Verbatim', text: line }));
  }
}

/** The log as a Word file. */
export async function renderDocx(log: LogDocument): Promise<Buffer> {
  const isLandscape = log.page === 'landscape';
  const width = (isLandscape ? PAGE.height : PAGE.width) - 2 * PAGE.margin;
  const document = new Document({
    creator: 'chatlogbook',
    title: toXmlText(log.title),
    styles: {
      default: {
        document: { run: { font: 'Calibri', size: 21 }, paragraph: { spacing: { after: 80 } } },
        heading1: { run: { size: 36, bold: true }, paragraph: { spacing: { after: 160 } } },
        heading2: {
          run: { size: 27, bold: true },
          paragraph: { spacing: { before: 320, after: 120 } },
        },
        heading3: {
          run: { size: 23, bold: true },
          paragraph: { spacing: { before: 280, after: 80 } },
        },
      },
      paragraphStyles: [
        {
          id: 'Label',
          name: 'Label',
          basedOn: 'Normal',
          run: { bold: true },
          paragraph: { spacing: { before: 140, after: 40 }, keepNext: true },
        },
        {
          id: 'Verbatim',
          name: 'Verbatim',
          basedOn: 'Normal',
          run: { font: 'Consolas', size: 18 },
          paragraph: { spacing: { after: 0 }, indent: { left: 200 } },
        },
      ],
    },
    numbering: {
      config: [
        {
          reference: 'bullets',
          levels: [
            {
              level: 0,
              format: LevelFormat.BULLET,
              text: '•',
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 480, hanging: 240 } } },
            },
          ],
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            // docx swaps the two sizes itself for landscape.
            size: {
              width: PAGE.width,
              height: PAGE.height,
              orientation: isLandscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
            },
            margin: {
              top: PAGE.margin,
              right: PAGE.margin,
              bottom: PAGE.margin,
              left: PAGE.margin,
            },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ children: ['Page ', PageNumber.CURRENT] })],
              }),
            ],
          }),
        },
        children: log.blocks.flatMap((block) => renderBlock(block, width)),
      },
    ],
  });
  return Packer.toBuffer(document);
}
