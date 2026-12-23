import { createHash } from 'node:crypto';
import { normalizeTireSize } from '../utils/normalizeTireSize.js';
import type { StockPdf, StockPdfRow } from './stockPdf.js';

export interface CatalogProduct {
  id: string;
  reference: string;
  description: string;
  stock: number;
  stockLocation: string | null;
  isActive: boolean;
  /** Units reserved in open pending sales; they already left the stock. */
  reserved: number;
  /** Net stock change recorded after the count. */
  movedAfter: number;
}

export interface StockOption { productId: string; label: string; from: number; to: number; note?: string }
export interface StockPlanRow {
  index: number;
  page: number;
  name: string;
  left: number;
  status: 'ready' | 'decide' | 'new' | 'blocked';
  reason?: string;
  options: StockOption[];
  /** Suggested registration, editable before saving. */
  create?: { reference: string; description: string; cashPrice: number; creditPrice: number; tenInstallmentPrice: number };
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
export interface StockChange { productId: string; from: number; to: number; name: string }
export interface StockCreation {
  reference: string; description: string; stock: number; stockLocation: string | null;
  cashPrice: number; creditPrice: number; tenInstallmentPrice: number; name: string;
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
const productKey = (reference: string, description: string) => `${sizeKey(reference)}|${spell(description).replace(/[^A-Z0-9]/g, '')}`;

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

const words = (value: string) => new Set(spell(value).split(/[^A-Z0-9]+/).filter(Boolean));
function similarity(left: Set<string>, right: Set<string>): number {
  const shared = [...left].filter(word => right.has(word)).length;
  return shared / (left.size + right.size - shared || 1);
}

const labelOf = (product: CatalogProduct) => `${product.reference} ${product.description}`;

function optionsFor(product: CatalogProduct, left: number): StockOption[] {
  const base = { productId: product.id, label: labelOf(product), from: product.stock };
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
    const key = productKey(product.reference, product.description);
    byKey.set(key, [...byKey.get(key) ?? [], product]);
  }
  const matches = pdf.rows.map(row => {
    const parts = splitName(row.name);
    const found = parts ? byKey.get(productKey(parts.reference, parts.description)) ?? [] : [];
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
    if (names.get(nameKey(row.name))! > 1) return blocked('Este pneu aparece mais de uma vez no PDF.');
    if (found.length === 1) {
      const product = found[0]!;
      if (claims.get(product.id)! > 1) return blocked(`Duas linhas do PDF caem no mesmo pneu do cadastro: ${labelOf(product)}.`);
      if (!product.isActive) return blocked('Este pneu está desativado no cadastro.');
      const reason = attention(product);
      return { ...base, status: reason ? 'decide' : 'ready', options: optionsFor(product, row.left), ...(reason ? { reason } : {}) };
    }
    if (found.length > 1) {
      return { ...base, status: 'decide', reason: 'Há mais de um pneu com este nome no cadastro. Escolha o certo.',
        options: found.filter(product => product.isActive).flatMap(product => optionsFor(product, row.left)) };
    }
    const rowWords = words(parts?.description ?? row.name);
    const rowSize = parts ? sizeKey(parts.reference) : null;
    const candidates = free.map(product => ({
      product, sameSize: sizeKey(product.reference) === rowSize, score: similarity(rowWords, words(product.description)),
    })).filter(({ sameSize, score }) => sameSize || score >= 0.6)
      .sort((a, b) => Number(b.sameSize) - Number(a.sameSize) || b.score - a.score).slice(0, 30);
    const closest = candidates[0];
    return { ...base, status: 'new', options: candidates.flatMap(({ product }) => optionsFor(product, row.left)),
      ...(closest && closest.score >= 0.5 ? { reason: `Parecido com ${labelOf(closest.product)}. Confira se é o mesmo pneu antes de cadastrar.` } : {}),
      create: { reference: parts?.reference ?? '', description: spell(parts?.description ?? row.name), ...prices(row) } };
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
    if (taken.has(key)) throw new StockPlanError(`“${name}” e “${taken.get(key)}” foram ligados ao mesmo pneu. Corrija uma das escolhas.`);
    taken.set(key, name);
  };
  const existing = new Set(products.map(product => productKey(product.reference, product.description)));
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
      const reference = normalizeTireSize(decision.reference);
      const description = clean(decision.description);
      if (row.status !== 'new' || !row.create || !reference || !description || description.length > 120) {
        throw new StockPlanError(`Confira a medida e o nome do pneu novo “${row.name}”.`);
      }
      const key = productKey(reference, description);
      if (existing.has(key)) throw new StockPlanError(`“${reference} ${description}” já existe no cadastro. Escolha o pneu na lista em vez de cadastrar.`);
      claim(key, row.name);
      if (![row.create.cashPrice, row.create.creditPrice, row.create.tenInstallmentPrice].every(price => price > 0)) {
        throw new StockPlanError(`O PDF não traz os preços de “${row.name}”.`);
      }
      const { cashPrice, creditPrice, tenInstallmentPrice } = row.create;
      creations.push({ reference, description, stock: row.left, stockLocation: decision.stockLocation,
        cashPrice, creditPrice, tenInstallmentPrice, name: row.name });
      continue;
    }
    const option = decision ? row.options.find(option => option.productId === decision.productId && option.to === decision.to) : row.options[0];
    if (!option) throw new StockPlanError(`A escolha de “${row.name}” não vale mais. Leia o PDF de novo.`);
    claim(option.productId, row.name);
    if (row.status === 'new') links[nameKey(row.name)] = option.productId;
    changes.push({ productId: option.productId, from: option.from, to: option.to, name: row.name });
  }
  return { changes, creations, links, skipped };
}
