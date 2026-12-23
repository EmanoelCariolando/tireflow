import { extractTextItems, type StructuredTextItem } from 'unpdf';

type TextItem = Pick<StructuredTextItem, 'str' | 'x' | 'y' | 'width'>;

export class StockListError extends Error {
  constructor(message: string, readonly code?: 'changed') { super(message); }
}

export interface StockPdfRow {
  page: number;
  name: string;
  tenInstallmentPrice: number;
  creditPrice: number;
  cashPrice: number;
  left: number;
  /** Set when the line cannot be trusted; its product is never changed. */
  problem?: string;
}

export interface StockPdf {
  rows: StockPdfRow[];
  sum: number;
  printedTotal: number | null;
  /** Day printed in the title, as YYYY-MM-DD. */
  listDate: string | null;
  title: string;
}

// The supplier's spreadsheet always prints each column in the same place on the page.
const COLUMNS = [
  ['ten', 315, 375], ['credit', 375, 433], ['cash', 433, 488],
  ['sold', 488, 508], ['had', 508, 530], ['entered', 530, 556], ['left', 556, 620],
] as const;
type Column = (typeof COLUMNS)[number][0];

const money = (text: string | undefined) =>
  text && /^\d{1,3}(\.\d{3})*,\d{2}$/.test(text) ? Number(text.replaceAll('.', '').replace(',', '.')) : null;
const quantity = (text: string | undefined) => text && /^\d{1,4}$/.test(text) ? Number(text) : null;

function groupLines(items: TextItem[]): TextItem[][] {
  const lines: TextItem[][] = [];
  for (const item of items.filter(item => item.str.trim()).sort((a, b) => b.y - a.y)) {
    const current = lines.at(-1);
    if (current && current[0]!.y - item.y <= 5) current.push(item);
    else lines.push([item]);
  }
  return lines;
}

function readLine(items: TextItem[], page: number): { row: StockPdfRow } | { total: number } | { title: string } | null {
  const names: string[] = [];
  const cells = new Map<Column, string>();
  let misplaced = false;
  for (const item of [...items].sort((a, b) => a.x - b.x)) {
    const text = item.str.trim();
    if (item.x < 300) { names.push(text); continue; }
    const center = item.x + item.width / 2;
    const column = COLUMNS.find(([, from, to]) => center >= from && center < to)?.[0];
    if (!column || cells.has(column)) misplaced = true;
    else cells.set(column, text);
  }
  const printed = names.join(' ').replace(/\s+/g, ' ');
  if (/^PNEUS E RODAS$/i.test(printed)) return null;
  if (!cells.size && !misplaced && /ATUALIZAD[OA]/i.test(printed)) return { title: printed };
  const total = money(cells.get('left'));
  if (!printed && cells.size === 1 && total !== null) return { total };

  const name = printed.replace(/^P\d{1,2}(\.\d)?\s+/i, '');
  const prices = { ten: money(cells.get('ten')), credit: money(cells.get('credit')), cash: money(cells.get('cash')) };
  const counts = {
    sold: quantity(cells.get('sold') ?? '0'), had: quantity(cells.get('had') ?? '0'),
    entered: quantity(cells.get('entered') ?? '0'), left: quantity(cells.get('left')),
  };
  let problem: string | undefined;
  if (misplaced || !name || Object.values(prices).includes(null) || Object.values(counts).includes(null)) {
    problem = 'Linha fora do padrão do PDF. O painel não conseguiu ler com certeza.';
  } else if (counts.had! + counts.entered! - counts.sold! !== counts.left) {
    problem = `A conta não fecha no PDF: tinha ${counts.had}, entrou ${counts.entered}, vendeu ${counts.sold}, mas mostra que ficou ${counts.left}.`;
  }
  return { row: {
    page, name: name || [...cells.values()].join(' '), left: counts.left ?? 0,
    tenInstallmentPrice: prices.ten ?? 0, creditPrice: prices.credit ?? 0, cashPrice: prices.cash ?? 0,
    ...(problem ? { problem } : {}),
  } };
}

export function parseStockPages(pages: TextItem[][]): StockPdf {
  const header = pages[0]?.map(item => item.str.trim().toUpperCase()) ?? [];
  if (!['PNEUS E RODAS', '10 X', '6 X', 'A VISTA'].every(title => header.includes(title))) {
    throw new StockListError('Este PDF não é a lista de estoque de pneus no padrão conhecido. Nada foi alterado.');
  }
  const rows: StockPdfRow[] = [];
  let printedTotal: number | null = null;
  let title = '';
  pages.forEach((items, index) => {
    for (const line of groupLines(items)) {
      const read = readLine(line, index + 1);
      if (!read) continue;
      if ('total' in read) printedTotal = read.total;
      else if ('title' in read) title = read.title;
      else rows.push(read.row);
    }
  });
  const unreadable = rows.filter(row => row.problem).length;
  if (!rows.length || unreadable > Math.max(3, rows.length * 0.05)) {
    throw new StockListError(`O painel não conseguiu ler ${unreadable} de ${rows.length} linhas. O formato do PDF pode ter mudado. Nada foi alterado.`);
  }
  const date = title.match(/\b(\d{2})\/(\d{2})\/(\d{4})\b/);
  return { rows, title, listDate: date ? `${date[3]}-${date[2]}-${date[1]}` : null, printedTotal, sum: rows.reduce((sum, row) => sum + row.left, 0) };
}

export async function readStockPdf(bytes: Uint8Array): Promise<StockPdf> {
  let pages: TextItem[][];
  try { pages = (await extractTextItems(bytes)).items; }
  catch { throw new StockListError('Não foi possível abrir o PDF. Confira se o arquivo não está corrompido ou com senha.'); }
  return parseStockPages(pages);
}
