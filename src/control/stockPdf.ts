import { extractTextItems, type StructuredTextItem } from 'unpdf';
import { calculateTenInstallmentPrice } from '../utils/productPricing.js';
import { normalizeStockLocation } from '../utils/stockLocation.js';

/** Each supplier list has its own layout and only touches its own categories. */
export type StockListKind = 'tires' | 'motorcycle' | 'tubes';
export type StockCategory = 'TIRE' | 'MOTORCYCLE_TIRE' | 'INNER_TUBE' | 'MOTORCYCLE_INNER_TUBE' | 'TIRE_FLAP';

type TextItem = Pick<StructuredTextItem, 'str' | 'x' | 'y' | 'width'>;

export class StockListError extends Error {
  constructor(message: string, readonly code?: 'changed') { super(message); }
}

export interface StockPdfRow {
  page: number;
  name: string;
  category: StockCategory;
  /** The motorcycle list does not print it, so it is calculated; null for tubes and flaps. */
  tenInstallmentPrice: number | null;
  creditPrice: number;
  cashPrice: number;
  left: number;
  /** Set when the line cannot be trusted; its product is never changed. */
  problem?: string;
  /** The line was read, but its number needs the owner's word. */
  doubt?: string;
  stockLocation?: string | null;
}

export interface StockPdf {
  kind: StockListKind;
  rows: StockPdfRow[];
  sum: number;
  printedTotal: number | null;
  /** Day printed in the title, as YYYY-MM-DD. */
  listDate: string | null;
  title: string;
}

// The supplier's spreadsheet always prints each column in the same place on the page.
type Column = 'ten' | 'credit' | 'cash' | 'sold' | 'had' | 'entered' | 'left' | 'location';
/** Monteiro prints the tire list with other positions, a place column and no "PNEUS E RODAS". */
type Layout = StockListKind | 'tiresWithPlace';
const kindOf = (layout: Layout): StockListKind => layout === 'tiresWithPlace' ? 'tires' : layout;
const LAYOUTS: Record<Layout, { nameEnd: number; columns: [Column, number, number][] }> = {
  tires: { nameEnd: 300, columns: [['ten', 315, 375], ['credit', 375, 433], ['cash', 433, 488],
    ['sold', 488, 508], ['had', 508, 530], ['entered', 530, 556], ['left', 556, 620]] },
  tiresWithPlace: { nameEnd: 270, columns: [['ten', 270, 325], ['credit', 325, 378], ['cash', 378, 430],
    ['sold', 430, 452], ['had', 452, 474], ['left', 494, 518], ['location', 518, 560]] },
  motorcycle: { nameEnd: 360, columns: [['credit', 360, 404], ['cash', 404, 446],
    ['sold', 446, 464], ['had', 464, 484], ['left', 484, 525], ['location', 525, 600]] },
  tubes: { nameEnd: 259, columns: [['credit', 259, 303], ['cash', 303, 345],
    ['sold', 345, 362], ['had', 362, 379], ['entered', 379, 403], ['left', 403, 450], ['location', 450, 560]] },
};
const TITLES: [StockListKind, RegExp][] = [['motorcycle', /\bPNEUS? (DE )?MOTOS?\b/i], ['tubes', /\bC[AÂ]MARAS?\b/i]];
const PRODUCTS: [StockListKind, RegExp, StockCategory][] = [
  ['motorcycle', /^PNEU MT\b/i, 'MOTORCYCLE_TIRE'], ['tubes', /^CAM MOTO\b/i, 'MOTORCYCLE_INNER_TUBE'],
  ['tubes', /^CAM\b/i, 'INNER_TUBE'], ['tubes', /^PROTETOR\b/i, 'TIRE_FLAP'],
];

const money = (text: string | undefined) =>
  text && /^\d{1,3}(\.\d{3})*,\d{2}$/.test(text) ? Number(text.replaceAll('.', '').replace(',', '.')) : null;
const quantity = (text: string | undefined) => text && /^\d{1,4}$/.test(text) ? Number(text) : null;

/** "CG/P.MAIS" and "CGW3" as the places the bot knows; anything else is left empty. */
function readLocation(text = ''): string | null {
  const places = text.toUpperCase().replace(/P\.?\s*MAIS/g, 'PMAIS').match(/^(W3|PMAIS|CG)(?:\s*\/?\s*(W3|PMAIS|CG))?$/);
  return places ? normalizeStockLocation(places.slice(1).filter(Boolean).join('/')) : null;
}

function groupLines(items: TextItem[]): TextItem[][] {
  const lines: TextItem[][] = [];
  for (const item of items.filter(item => item.str.trim()).sort((a, b) => b.y - a.y)) {
    const current = lines.at(-1);
    if (current && current[0]!.y - item.y <= 5) current.push(item);
    else lines.push([item]);
  }
  return lines;
}

function readLine(items: TextItem[], page: number, layout: Layout): { row: StockPdfRow } | { total: number } | { title: string } | null {
  const { nameEnd, columns } = LAYOUTS[layout];
  const kind = kindOf(layout);
  const names: string[] = [];
  const cells = new Map<Column, string>();
  let misplaced = false;
  for (const item of [...items].sort((a, b) => a.x - b.x)) {
    const text = item.str.trim();
    if (item.x < nameEnd) { names.push(text); continue; }
    // These lists print a dash where a price or place is empty.
    if (layout !== 'tires' && text === '-') continue;
    const center = item.x + item.width / 2;
    const column = columns.find(([, from, to]) => center >= from && center < to)?.[0];
    if (!column || cells.has(column)) misplaced = true;
    else cells.set(column, text);
  }
  const printed = names.join(' ').replace(/\s+/g, ' ');
  if (/^(PNEUS E )?RODAS$/i.test(printed)) return null;
  const titled = layout === 'tires' ? /ATUALIZAD[OA]/i : layout === 'tiresWithPlace' ? /^\D+ \d{2}\/\d{2}\/(\d{4}|\d{2})$/ : TITLES.find(([type]) => type === kind)![1];
  if (!cells.size && !misplaced && titled.test(printed)) return { title: printed };
  if (layout === 'tiresWithPlace' && !printed && money(cells.get('cash')) === null && money(cells.get('left')) === null) return null;
  const total = money(cells.get('left'));
  if (!printed && cells.size === 1 && total !== null) return { total };

  const product = PRODUCTS.find(([type, pattern]) => type === kind && pattern.test(printed));
  // Yellow separators and loose notes outside the table are not products.
  if (kind !== 'tires' && !product && !cells.has('credit') && !cells.has('cash')) return null;
  const name = kind === 'tires' ? printed.replace(/^P\d{1,2}(\.\d)?\s+/i, '') : printed;
  const prices = { ten: money(cells.get('ten')), credit: money(cells.get('credit')), cash: money(cells.get('cash')) };
  const counts = {
    sold: quantity(cells.get('sold') ?? '0'), had: quantity(cells.get('had') ?? '0'),
    entered: quantity(cells.get('entered') ?? '0'), left: quantity(cells.get('left')),
  };
  let problem: string | undefined;
  let doubt: string | undefined;
  // A row nobody ever filled in has no stock.
  if (kind !== 'tires' && !['sold', 'had', 'entered', 'left'].some(column => cells.has(column as Column))) counts.left = 0;
  if (kind !== 'tires' && prices.ten === null && !cells.has('ten')) prices.ten = 0;
  if (misplaced || !name || Object.values(prices).includes(null) || Object.values(counts).includes(null)) {
    problem = 'Linha fora do padrão do PDF. O painel não conseguiu ler com certeza.';
  } else if (kind !== 'tires' && !product) {
    problem = 'O bot ainda não trabalha com este tipo de produto.';
  } else if (counts.had! + counts.entered! - counts.sold! !== counts.left) {
    const wrong = `A conta não fecha no PDF: tinha ${counts.had}, entrou ${counts.entered}, vendeu ${counts.sold}, mas mostra que ficou ${counts.left}.`;
    if (kind === 'tires') problem = wrong;
    else doubt = `${wrong} Confira na prateleira.`;
  }
  const ten = kind === 'tires' ? prices.ten ?? 0 : kind === 'motorcycle' ? calculateTenInstallmentPrice(prices.cash ?? 0) : null;
  return { row: {
    page, name: name || [...cells.values()].join(' '), left: counts.left ?? 0,
    category: product?.[2] ?? 'TIRE', tenInstallmentPrice: ten, creditPrice: prices.credit ?? 0, cashPrice: prices.cash ?? 0,
    ...(layout === 'tires' ? {} : { stockLocation: readLocation(cells.get('location')) }),
    ...(problem ? { problem } : {}), ...(doubt ? { doubt } : {}),
  } };
}

export function parseStockPages(pages: TextItem[][]): StockPdf {
  const header = pages[0]?.map(item => item.str.trim().toUpperCase()) ?? [];
  const layout: Layout | undefined = ['10 X', '6 X', 'A VISTA'].every(title => header.includes(title))
    ? header.includes('PNEUS E RODAS') ? 'tires' : 'tiresWithPlace'
    : TITLES.find(([, pattern]) => header.some(text => !/^(PNEU MT|CAM)\b/.test(text) && pattern.test(text)))?.[0];
  if (!layout) {
    throw new StockListError('Este PDF não é uma lista de pneus, pneus de moto ou câmaras no padrão conhecido. Nada foi alterado.');
  }
  const kind = kindOf(layout);
  const rows: StockPdfRow[] = [];
  let printedTotal: number | null = null;
  let title = '';
  const [, cashFrom, cashTo] = LAYOUTS[layout].columns.find(([column]) => column === 'cash')!;
  pages.forEach((items, index) => {
    // The spreadsheet's side notes come out as extra pages, without any price.
    if (layout === 'tiresWithPlace' && !items.some(item => item.x >= cashFrom && item.x < cashTo && money(item.str.trim()) !== null)) return;
    for (const line of groupLines(items)) {
      const read = readLine(line, index + 1, layout);
      if (!read) continue;
      if ('total' in read) printedTotal = read.total;
      else if ('title' in read) title = read.title;
      else rows.push(read.row);
    }
  });
  const unreadable = rows.filter(row => row.problem && (kind === 'tires' || row.category !== 'TIRE' || !row.name)).length;
  if (!rows.length || unreadable > Math.max(3, rows.length * 0.05)) {
    throw new StockListError(`O painel não conseguiu ler ${unreadable} de ${rows.length} linhas. O formato do PDF pode ter mudado. Nada foi alterado.`);
  }
  const date = title.match(/\b(\d{2})\/(\d{2})\/(\d{4}|\d{2})\b/);
  return { kind, rows, title, listDate: date ? `${date[3]!.padStart(4, '20')}-${date[2]}-${date[1]}` : null, printedTotal, sum: rows.reduce((sum, row) => sum + row.left, 0) };
}

export async function readStockPdf(bytes: Uint8Array): Promise<StockPdf> {
  let pages: TextItem[][];
  try { pages = (await extractTextItems(bytes)).items; }
  catch { throw new StockListError('Não foi possível abrir o PDF. Confira se o arquivo não está corrompido ou com senha.'); }
  return parseStockPages(pages);
}
