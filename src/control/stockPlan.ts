import { createHash } from 'node:crypto';
import { normalizeMotorcycleReference, normalizeTireSize } from '../utils/normalizeTireSize.js';
import type { StockCategory, StockPdf, StockPdfRow } from './stockPdf.js';

export interface CatalogProduct {
  id: string;
  reference: string;
  description: string;
  category: StockCategory;
  stock: number;
  stockLocation: string | null;
  isActive: boolean;
  cashPrice: number;
  hasTen: boolean;
  /** Units reserved in open pending sales; they already left the stock. */
  reserved: number;
  /** Net stock change recorded after the count. */
  movedAfter: number;
}

export interface StockOption { productId: string; label: string; from: number; to: number; note?: string;
  /** 10 X price the list brings for a product registered without one. */
  ten?: number }
export interface StockPlanRow {
  index: number;
  page: number;
  name: string;
  left: number;
  status: 'ready' | 'decide' | 'new' | 'blocked';
  reason?: string;
  options: StockOption[];
  /** Suggested registration, editable before saving. */
  create?: { reference: string; description: string; category: StockCategory; stockLocation: string | null;
    cashPrice: number; creditPrice: number; tenInstallmentPrice: number | null };
  /** Nothing alike in the store, so the panel only asks for a look before registering. */
  fresh?: boolean;
}
export interface StockPlan {
  fingerprint: string;
  rows: StockPlanRow[];
  absent: { id: string; label: string; stock: number }[];
}

export type StockDecision = { index: number } & (
  { action: 'skip' } | { action: 'set'; productId: string; to: number } |
  { action: 'create'; reference: string; description: string; stockLocation: string | null }
);
export interface StockChange { productId: string; from: number; to: number; name: string; ten?: number }
export interface StockCreation {
  reference: string; description: string; category: StockCategory; stock: number; stockLocation: string | null;
  cashPrice: number; creditPrice: number; tenInstallmentPrice: number | null; name: string;
}

export class StockPlanError extends Error {}

const clean = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

// Spellings the supplier's list is known to use for brands already in the catalog.
const SPELLINGS: [RegExp, string][] = [
  [/\bECO ?IRIS\b/g, 'IRIS ECORIS'], [/(?<!IRIS )\bECORIS\b/g, 'IRIS ECORIS'], [/\bONIX\b/g, 'ONYX'],
  [/\bKUNHO\b/g, 'KUMHO'], [/\bMICHELAN\b/g, 'MICHELIN'], [/\bBARUN\b/g, 'BARUM'], [/\bWEST LI?A?KE\b/g, 'WESTLAKE'],
  [/\bGOODYER\b/g, 'GOODYEAR'], [/\bPIRELI\b/g, 'PIRELLI'], [/\bBRIDSTONE\b/g, 'BRIDGESTONE'],
];
const spell = (value: string) => SPELLINGS.reduce((text, [from, to]) => text.replace(from, to), clean(value));

const sizeKey = (reference: string) => (normalizeTireSize(reference) ?? clean(reference)).replace(/[\s/R-]+/g, ' ').trim();
/** Tubes and flaps carry the size in the name; their reference is only a code. */
const hasSize = (category: StockCategory) => category === 'TIRE' || category === 'MOTORCYCLE_TIRE';
const productKey = (category: StockCategory, reference: string, description: string) =>
  `${hasSize(category) ? sizeKey(reference) : category}|${spell(description).replace(/[^A-Z0-9]/g, '')}`;

export function splitName(name: string): { reference: string; description: string } | null {
  const text = name.replace(/\s+/g, ' ').trim()
    .replace(/^(\d+)\/R(\d+C?)\b/i, '$1 R$2')
    .replace(/^(\d+\/\d+\/\d+) C /i, '$1C ')
    .replace(/^(\d+\/\d+\/\d+)(AG) /i, '$1 $2 ');
  const words = text.split(' ');
  for (let length = Math.min(4, words.length - 1); length >= 1; length -= 1) {
    const reference = normalizeTireSize(words.slice(0, length).join(' '));
    if (reference) return { reference, description: words.slice(length).join(' ') };
  }
  return null;
}

function splitMotorcycleName(name: string): { reference: string; description: string } | null {
  const text = name.replace(/^PNEU MT\s+(\d{2}\s+)?/i, '').split(' ');
  // Some lines print the model before the size.
  for (let start = 0; start < text.length; start += 1) {
    for (let length = Math.min(3, text.length - start); length >= 1; length -= 1) {
      const size = text.slice(start, start + length).join(' ');
      if (!/[/-]/.test(size)) continue;
      const reference = motorcycleSize(size);
      const description = [...text.slice(0, start), ...text.slice(start + length)].join(' ');
      if (reference && description) return { reference, description };
    }
  }
  return null;
}
/** 2.75/18 and 275/18 are both registered as 2.75-18. */
const motorcycleSize = (size: string) => normalizeMotorcycleReference(size)
  ?.replace(/^(\d)(\d{2})(?=[/-]\d{2}$)/, '$1.$2').replace(/^(\d\.\d{2})\/(?=\d{2}$)/, '$1-') ?? null;

function partsOf(row: StockPdfRow): { reference: string; description: string } | null {
  if (row.category === 'TIRE') return splitName(row.name);
  return row.category === 'MOTORCYCLE_TIRE' ? splitMotorcycleName(row.name) : { reference: '', description: row.name };
}
function referenceFor(category: StockCategory, reference: string, description: string): string | null {
  if (category === 'TIRE') return normalizeTireSize(reference);
  if (category === 'MOTORCYCLE_TIRE') return motorcycleSize(reference);
  const code = description.replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
  // Same codes as the first Congo import: the suffix tells 16.5 from 16-5.
  return category === 'TIRE_FLAP' ? code : `${code}-${createHash('sha256').update(description).digest('hex').slice(0, 8).toUpperCase()}`;
}

const words = (value: string) => new Set(spell(value).split(/[^A-Z0-9]+/).filter(Boolean));
function similarity(left: Set<string>, right: Set<string>): number {
  const shared = [...left].filter(word => right.has(word)).length;
  return shared / (left.size + right.size - shared || 1);
}

const labelOf = (product: CatalogProduct) => hasSize(product.category) ? `${product.reference} ${product.description}` : product.description;

function optionsFor(product: CatalogProduct, { left, cashPrice, tenInstallmentPrice }: StockPdfRow): StockOption[] {
  // Another cash price means the list and the store disagree about this product's prices.
  const ten = !product.hasTen && tenInstallmentPrice && product.cashPrice === cashPrice ? { ten: tenInstallmentPrice } : {};
  const base = { productId: product.id, label: labelOf(product), from: product.stock, ...ten };
  const adjusted = left + product.movedAfter - product.reserved;
  if (!product.reserved && !product.movedAfter) return [{ ...base, to: left }];
  const options: StockOption[] = [{ ...base, to: left, note: 'número do PDF' }];
  // A negative result means the list and the system disagree; only the printed number remains available.
  if (adjusted >= 0 && adjusted !== left) options.unshift({ ...base, to: adjusted, note: 'PDF com os acertos do sistema' });
  return options;
}

function attention(product: CatalogProduct): string | undefined {
  const reasons = [
    product.reserved ? `${product.reserved} un. em venda pendente` : '',
    product.movedAfter ? `${product.movedAfter > 0 ? '+' : '−'}${Math.abs(product.movedAfter)} un. lançadas depois da contagem` : '',
  ].filter(Boolean);
  return reasons.length ? `Tem ${reasons.join(' e ')}. Escolha qual número vale.` : undefined;
}

/** Names the owner already linked to a product: cleaned PDF name → product id. */
export type RememberedNames = Record<string, string>;
export const nameKey = (name: string) => clean(name);

export function buildStockPlan(pdf: StockPdf, products: CatalogProduct[], remembered: RememberedNames = {}): StockPlan {
  const byId = new Map(products.map(product => [product.id, product]));
  const byKey = new Map<string, CatalogProduct[]>();
  for (const product of products) {
    const key = productKey(product.category, product.reference, product.description);
    byKey.set(key, [...byKey.get(key) ?? [], product]);
  }
  const matches = pdf.rows.map(row => {
    const parts = partsOf(row);
    const found = parts ? byKey.get(productKey(row.category, parts.reference, parts.description)) ?? [] : [];
    const linked = byId.get(Object.hasOwn(remembered, nameKey(row.name)) ? remembered[nameKey(row.name)]! : '');
    return { row, parts, found: found.length ? found : linked?.isActive ? [linked] : [] };
  });
  const claims = new Map<string, number>();
  for (const { found } of matches) if (found.length === 1) claims.set(found[0]!.id, (claims.get(found[0]!.id) ?? 0) + 1);
  const names = new Map<string, number>();
  for (const { row } of matches) names.set(nameKey(row.name), (names.get(nameKey(row.name)) ?? 0) + 1);
  const free = products.filter(product => product.isActive && !claims.has(product.id));

  const rows = matches.map(({ row, parts, found }, index): StockPlanRow => {
    const base = { index, page: row.page, name: row.name, left: row.left, options: [] };
    const blocked = (reason: string): StockPlanRow => ({ ...base, status: 'blocked', reason });
    if (row.problem) return blocked(row.problem);
    if (names.get(nameKey(row.name))! > 1) return blocked('Este produto aparece mais de uma vez no PDF.');
    if (found.length === 1) {
      const product = found[0]!;
      if (claims.get(product.id)! > 1) return blocked(`Duas linhas do PDF caem no mesmo produto do cadastro: ${labelOf(product)}.`);
      if (!product.isActive) return blocked('Este produto está desativado no cadastro.');
      const reason = [row.doubt, attention(product)].filter(Boolean).join(' ');
      return { ...base, status: reason ? 'decide' : 'ready', options: optionsFor(product, row), ...(reason ? { reason } : {}) };
    }
    if (found.length > 1) {
      return { ...base, status: 'decide', reason: 'Há mais de um produto com este nome no cadastro. Escolha o certo.',
        options: found.filter(product => product.isActive).flatMap(product => optionsFor(product, row)) };
    }
    const rowWords = words(parts?.description ?? row.name);
    const rowSize = parts?.reference ? sizeKey(parts.reference) : null;
    const candidates = free.filter(product => product.category === row.category).map(product => ({
      product, sameSize: sizeKey(product.reference) === rowSize, score: similarity(rowWords, words(product.description)),
    })).filter(({ sameSize, score }) => sameSize || score >= 0.6)
      .sort((a, b) => Number(b.sameSize) - Number(a.sameSize) || b.score - a.score).slice(0, 30);
    const closest = candidates[0];
    const alike = closest && closest.score >= 0.5
      ? `Parecido com ${labelOf(closest.product)}. Confira se é o mesmo produto antes de cadastrar.` : undefined;
    const reason = [row.doubt, alike].filter(Boolean).join(' ');
    return { ...base, status: 'new', options: candidates.flatMap(({ product }) => optionsFor(product, row)),
      ...(reason ? { reason } : {}), ...(pdf.kind !== 'tires' && parts && !candidates.length && !reason ? { fresh: true } : {}),
      create: { reference: parts?.reference ?? '', description: spell(parts?.description ?? row.name), category: row.category,
        stockLocation: row.stockLocation ?? null, ...prices(row) } };
  });
  return {
    fingerprint: createHash('sha256').update(JSON.stringify(rows)).digest('hex'), rows,
    absent: free.map(product => ({ id: product.id, label: labelOf(product), stock: product.stock })).sort((a, b) => b.stock - a.stock),
  };
}

const prices = (row: StockPdfRow) => ({ cashPrice: row.cashPrice, creditPrice: row.creditPrice, tenInstallmentPrice: row.tenInstallmentPrice });

/** Turns the reviewed plan into exact writes, refusing anything that was not decided. */
export function resolveStockPlan(plan: StockPlan, decisions: StockDecision[], products: CatalogProduct[]) {
  const chosen = new Map(decisions.map(decision => [decision.index, decision]));
  if (chosen.size !== decisions.length || decisions.some(({ index }) => !['decide', 'new'].includes(plan.rows[index]?.status ?? ''))) {
    throw new StockPlanError('As escolhas não correspondem ao PDF conferido. Leia o PDF de novo.');
  }
  const taken = new Map<string, string>();
  const claim = (key: string, name: string) => {
    if (taken.has(key)) throw new StockPlanError(`“${name}” e “${taken.get(key)}” foram ligados ao mesmo produto. Corrija uma das escolhas.`);
    taken.set(key, name);
  };
  const existing = new Set(products.map(product => productKey(product.category, product.reference, product.description)));
  const changes: StockChange[] = [];
  const creations: StockCreation[] = [];
  const links: RememberedNames = {};
  let skipped = 0;
  for (const row of plan.rows) {
    if (row.status === 'blocked') { skipped += 1; continue; }
    const decision = chosen.get(row.index);
    if (row.status !== 'ready' && !decision) throw new StockPlanError(`Falta decidir o que fazer com “${row.name}”.`);
    if (decision?.action === 'skip') { skipped += 1; continue; }
    if (decision?.action === 'create') {
      const description = clean(decision.description);
      const reference = row.create && description ? referenceFor(row.create.category, decision.reference, description) : null;
      if (row.status !== 'new' || !row.create || !reference || description.length > 120) {
        throw new StockPlanError(`Confira a medida e o nome do produto novo “${row.name}”.`);
      }
      const { category } = row.create;
      const key = productKey(category, reference, description);
      if (existing.has(key)) throw new StockPlanError(`“${hasSize(category) ? `${reference} ` : ''}${description}” já existe no cadastro. Escolha o produto na lista em vez de cadastrar.`);
      claim(key, row.name);
      if (![row.create.cashPrice, row.create.creditPrice, row.create.tenInstallmentPrice].every(price => price === null || price > 0)) {
        throw new StockPlanError(`O PDF não traz os preços de “${row.name}”.`);
      }
      const { cashPrice, creditPrice, tenInstallmentPrice } = row.create;
      creations.push({ reference, description, category, stock: row.left, stockLocation: decision.stockLocation,
        cashPrice, creditPrice, tenInstallmentPrice, name: row.name });
      continue;
    }
    const option = decision ? row.options.find(option => option.productId === decision.productId && option.to === decision.to) : row.options[0];
    if (!option) throw new StockPlanError(`A escolha de “${row.name}” não vale mais. Leia o PDF de novo.`);
    claim(option.productId, row.name);
    if (row.status === 'new') links[nameKey(row.name)] = option.productId;
    changes.push({ productId: option.productId, from: option.from, to: option.to, name: row.name, ...(option.ten ? { ten: option.ten } : {}) });
  }
  return { changes, creations, links, skipped };
}
