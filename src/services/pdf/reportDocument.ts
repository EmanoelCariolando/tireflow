import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

export const pdfColors = {
  navy: '#172D40', teal: '#087A73', pale: '#EDF3F4', alternate: '#F7F9FA',
  border: '#D4DEE3', white: '#FFFFFF', alert: '#A52F32', muted: '#475D6B',
} as const;

const margin = 33;
const footerReserve = 38;
const cellPad = 7;
const rowPad = 3;
const tableGap = 11;
const fontPath = (name: string) => fileURLToPath(new URL(`../../../resources/report-fonts/${name}`, import.meta.url));

export interface PdfText {
  text: string;
  size?: number;
  bold?: boolean;
  color?: string;
}

interface Line extends PdfText { height: number }
type Align = 'left' | 'right' | 'center';
type Cell = string | PdfText[];

export interface PdfColumn<Row> {
  title: string;
  fraction: number;
  align?: Align;
  cell: (row: Row) => Cell;
}

interface PdfBanner { left: PdfText[]; right: PdfText[] }
interface TableOptions { title?: string; note?: PdfText; banner?: PdfBanner; keepTogether?: boolean; shareHeader?: boolean }
interface Identity { title: string; branch: string; timestamp: string; subtitle?: string }

export class ReportDocument {
  private readonly doc: PDFKit.PDFDocument;
  private y = margin;
  private pageTop = margin;
  private lastTableColumns: object | null = null;

  constructor(private readonly identity: Identity) {
    this.doc = new PDFDocument({ size: 'A4', margins: { top: 0, left: 0, right: 0, bottom: 0 }, bufferPages: true,
      info: { Title: identity.title, Author: 'TireFlow', Creator: 'TireFlow' } });
    this.doc.registerFont('Lato', fontPath('Lato-Regular.ttf'));
    this.doc.registerFont('Lato-Bold', fontPath('Lato-Bold.ttf'));
  }

  async build(render: (report: ReportDocument) => void): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      this.doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      this.doc.on('end', () => resolve(Buffer.concat(chunks)));
      this.doc.on('error', reject);
      try {
        this.header();
        this.text({ text: this.identity.title, size: 20, bold: true });
        if (this.identity.subtitle) this.text({ text: this.identity.subtitle, size: 10, color: pdfColors.muted });
        this.y += 10;
        render(this);
        this.footers();
        this.doc.end();
      } catch (error) { reject(error); }
    });
  }

  private get width() { return this.doc.page.width - 2 * margin; }
  private get bottom() { return this.doc.page.height - footerReserve; }

  private setFont(style: PdfText) {
    this.doc.font(style.bold ? 'Lato-Bold' : 'Lato').fontSize(style.size ?? 9.5).fillColor(style.color ?? pdfColors.navy);
  }

  private layout(texts: PdfText[], width: number): Line[] {
    return texts.flatMap(style => {
      if (!style.text) return [];
      this.setFont(style);
      const height = this.doc.currentLineHeight() + 2;
      const measure = (value: string) => this.doc.widthOfString(value);
      const lines: Line[] = [];
      for (const paragraph of style.text.split(/\r?\n/)) {
        let line = '';
        const push = () => { if (line) lines.push({ ...style, text: line, height }); line = ''; };
        for (const word of paragraph.trim().split(/\s+/).filter(Boolean)) {
          const candidate = line ? `${line} ${word}` : word;
          if (measure(candidate) <= width) { line = candidate; continue; }
          push();
          if (measure(word) <= width) { line = word; continue; }
          for (const character of word) {
            if (line && measure(line + character) > width) push();
            line += character;
          }
        }
        push();
      }
      return lines;
    });
  }

  private height(lines: Line[]): number { return lines.reduce((sum, line) => sum + line.height, 0); }

  private paint(lines: Line[], x: number, y: number, width: number, align: Align = 'left'): void {
    for (const line of lines) {
      this.setFont(line);
      const free = width - this.doc.widthOfString(line.text);
      const inset = align === 'right' ? free : align === 'center' ? free / 2 : 0;
      this.doc.text(line.text, x + inset, y, { lineBreak: false });
      y += line.height;
    }
  }

  private rule(y: number) {
    this.doc.strokeColor(pdfColors.border).lineWidth(0.45).moveTo(margin, y).lineTo(margin + this.width, y).stroke();
  }

  private header() {
    const brand = [{ text: 'Tire', size: 17, bold: true }, { text: 'Flow', size: 17, bold: true, color: pdfColors.teal }];
    const left = this.layout(brand, this.width);
    this.paint([left[0]], margin, 24, this.width);
    const brandWidth = this.doc.widthOfString('Tire');
    this.paint([left[1]], margin + brandWidth, 24, this.width - brandWidth);
    const identityWidth = this.width * 0.67;
    const right = this.layout([{ text: this.identity.branch.trim() || 'ATC PNEUS', size: 10, bold: true },
      { text: this.identity.timestamp, size: 8.5, color: pdfColors.muted }], identityWidth);
    this.paint(right, margin + this.width - identityWidth, 23, identityWidth, 'right');
    const divider = 23 + Math.max(24, this.height(right)) + 7;
    this.rule(divider);
    this.y = divider + 10;
    this.pageTop = this.y;
  }

  private page(): void { this.doc.addPage(); this.lastTableColumns = null; this.header(); }
  private ensure(height: number): void { if (this.y + height > this.bottom) this.page(); }

  private footers() {
    const { start, count } = this.doc.bufferedPageRange();
    for (let page = 0; page < count; page++) {
      this.doc.switchToPage(start + page);
      const footerY = this.doc.page.height - 23;
      this.rule(footerY - 6);
      const label = this.layout([{ text: `TireFlow  /  ${this.identity.title}`, size: 8, color: pdfColors.muted }], this.width * 0.72);
      const pageNumber = this.layout([{ text: `Página ${page + 1} de ${count}`, size: 8, color: pdfColors.muted }], this.width * 0.25);
      this.paint(label, margin, footerY, this.width * 0.72);
      this.paint(pageNumber, margin + this.width * 0.75, footerY, this.width * 0.25, 'right');
    }
  }

  text(content: PdfText): void {
    this.lastTableColumns = null;
    for (const line of this.layout([content], this.width)) {
      this.ensure(line.height);
      this.paint([line], margin, this.y, this.width);
      this.y += line.height;
    }
  }

  sectionNote(title: string, note: string): void {
    const lines = this.layout([{ text: title, size: 12, bold: true }, { text: note, color: pdfColors.muted }], this.width);
    this.ensure(tableGap + this.height(lines));
    this.y += tableGap;
    this.paint(lines, margin, this.y, this.width);
    this.y += this.height(lines);
  }

  metrics(items: Array<{ label: string; value: string; color?: string }>): void {
    const gap = 5;
    const width = (this.width - gap * (items.length - 1)) / items.length;
    const cards = items.map((item, index) => this.layout([{ text: item.label, size: 9, color: pdfColors.muted },
      { text: item.value, size: index === 0 ? 17 : 15, bold: true, color: item.color }], width - 16));
    const height = Math.max(...cards.map(card => this.height(card))) + 15;
    this.ensure(height);
    cards.forEach((lines, index) => {
      const x = margin + index * (width + gap);
      this.doc.rect(x, this.y, width, height).fill(pdfColors.pale);
      this.paint(lines, x + 8, this.y + 7, width - 16);
    });
    this.y += height + 5;
  }

  bars(title: string, items: Array<{ label: string; value: string; percent: string; fraction: number }>, note?: string): void {
    const heading = this.layout([{ text: title, size: 12, bold: true }], this.width);
    const widths = [this.width * .21, this.width * .40, this.width * .27, this.width * .12];
    const x = margin + widths[0];
    const rows = items.map(item => ({ ...item, labelLines: this.layout([{ text: item.label }], widths[0] - 6),
      totalLines: this.layout([{ text: item.value, bold: true }], widths[2]),
      percentLines: this.layout([{ text: item.percent, color: pdfColors.muted }], widths[3]) }));
    const rowHeights = rows.map(row => 3 + Math.max(this.height(row.labelLines), this.height(row.totalLines), this.height(row.percentLines)));
    const notes = note ? this.layout([{ text: note, size: 8.5, color: pdfColors.muted }], this.width) : [];
    this.ensure(tableGap + this.height(heading) + rowHeights.reduce((sum, height) => sum + height, 0) + this.height(notes) + 7);
    this.y += tableGap;
    this.paint(heading, margin, this.y, this.width);
    this.y += this.height(heading) + 3;
    rows.forEach((row, index) => {
      this.paint(row.labelLines, margin, this.y, widths[0]);
      this.doc.rect(x, this.y + 4, widths[1], 6).fill(pdfColors.pale);
      if (row.fraction > 0) this.doc.rect(x, this.y + 4, widths[1] * Math.min(1, row.fraction), 6).fill(pdfColors.teal);
      this.paint(row.totalLines, x + widths[1], this.y, widths[2], 'right');
      this.paint(row.percentLines, x + widths[1] + widths[2], this.y, widths[3], 'right');
      this.y += rowHeights[index];
    });
    this.paint(notes, margin, this.y + 4, this.width);
    this.y += this.height(notes) + 4;
  }

  table<Row>(rows: Row[], columns: PdfColumn<Row>[], options: TableOptions = {}): void {
    if (!rows.length) return;
    const widths = columns.map(column => this.width * column.fraction);
    const headerCells = columns.map((column, index) => this.layout([{ text: column.title, size: 8.8, bold: true, color: pdfColors.white }], widths[index] - 2 * cellPad));
    const heightOf = (cells: Line[][]) => Math.max(...cells.map(cell => this.height(cell))) + 2 * rowPad;
    const headerHeight = heightOf(headerCells);
    const bannerWidth = this.width / 2 - 16;
    const headings = (continued: boolean) => {
      const title = options.title ? this.layout([{ text: options.title + (continued ? ' (continuação)' : ''), size: 12, bold: true }], this.width) : [];
      const note = options.note && !continued ? this.layout([options.note], this.width) : [];
      const banner = options.banner;
      const left = banner ? this.layout(banner.left.map((line, index) => continued && index === 0
        ? { ...line, text: `${line.text} (continuação)` } : line), bannerWidth) : [];
      const right = banner ? this.layout(banner.right, bannerWidth) : [];
      const bannerHeight = banner ? Math.max(this.height(left), this.height(right)) + 8 : 0;
      return { title, note, left, right, bannerHeight,
        height: tableGap + this.height(title) + this.height(note) + bannerHeight + headerHeight + 2 };
    };
    const first = headings(false);
    const continuation = headings(true);
    const maxRowHeight = this.bottom - this.pageTop - Math.max(first.height, continuation.height);
    const prepared = rows.flatMap((row, index) => {
      const cells = columns.map((column, columnIndex) => {
        const value = column.cell(row);
        return this.layout(typeof value === 'string' ? [{ text: value }] : value, widths[columnIndex] - 2 * cellPad);
      });
      if (heightOf(cells) <= maxRowHeight) return [{ cells, index, overflow: false }];
      // Legacy fields that exceed one printable page retain all lines as continuation fragments.
      const fragments: Array<{ cells: Line[][]; index: number; overflow: boolean }> = [];
      while (cells.some(cell => cell.length)) {
        const fragment = cells.map(cell => {
          let lineCount = 0, height = 2 * rowPad;
          while (lineCount < cell.length && (height + cell[lineCount].height <= maxRowHeight || lineCount === 0)) {
            height += cell[lineCount++].height;
          }
          return cell.splice(0, lineCount);
        });
        fragments.push({ cells: fragment, index, overflow: fragments.length > 0 });
      }
      return fragments;
    });
    const fullHeight = first.height + prepared.reduce((sum, row) => sum + heightOf(row.cells), 0);
    const reused = () => options.shareHeader && this.lastTableColumns === columns;
    const reusedHeight = reused() ? headerHeight + this.height(first.title) + tableGap - 4 : 0;
    const desiredHeight = options.keepTogether && fullHeight <= this.bottom - this.pageTop ? fullHeight : first.height + heightOf(prepared[0].cells);
    this.ensure(desiredHeight - reusedHeight);

    const paintRow = (cells: Line[][], height: number, color: string) => {
      this.doc.rect(margin, this.y, this.width, height).fill(color);
      let x = margin;
      cells.forEach((cell, index) => {
        this.paint(cell, x + cellPad, this.y + rowPad, widths[index] - 2 * cellPad, columns[index].align);
        x += widths[index];
      });
      this.y += height;
    };
    const start = (heading: ReturnType<typeof headings>) => {
      const sameHeader = reused();
      this.y += sameHeader ? 4 : tableGap;
      for (const group of [sameHeader ? [] : heading.title, heading.note]) {
        this.paint(group, margin, this.y, this.width);
        this.y += this.height(group);
      }
      this.y += 2;
      if (!sameHeader) paintRow(headerCells, headerHeight, pdfColors.navy);
      if (heading.bannerHeight) {
        this.doc.rect(margin, this.y, this.width, heading.bannerHeight).fill(pdfColors.pale);
        this.doc.rect(margin, this.y, 2.5, heading.bannerHeight).fill(pdfColors.teal);
        this.paint(heading.left, margin + 10, this.y + 4, bannerWidth);
        this.paint(heading.right, margin + this.width - bannerWidth - 10, this.y + 4, bannerWidth, 'right');
        this.y += heading.bannerHeight;
      }
      this.lastTableColumns = options.shareHeader ? columns : null;
    };

    start(first);
    for (const row of prepared) {
      const height = heightOf(row.cells);
      if (row.overflow || this.y + height > this.bottom) { this.page(); start(continuation); }
      paintRow(row.cells, height, row.index % 2 ? pdfColors.alternate : pdfColors.white);
    }
    this.rule(this.y);
  }
}
