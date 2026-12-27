import { ProductCategory, type Product } from '@prisma/client';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { PURCHASE_SUGGESTION_STATE_PATH } from '../config/appPaths.js';
import { movementRepository } from '../repositories/movementRepository.js';
import { productRepository } from '../repositories/productRepository.js';
import { getProductIcon } from '../utils/productCategory.js';
import {
  hasBossNotificationTarget,
  NotificationTimeoutError,
  sendRequiredBossTextNotification,
} from './notificationService.js';

const CHECK_INTERVAL_MS = 5 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const WINDOW_DAYS = 30;
const MIN_SOLD = 4;
const MAX_DAYS_LEFT = 15;
const SHORT_STOCK = 2;
const MIN_SEARCH_DAYS = 2;
const MAX_ITEMS = 10;
const clock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit',
});

type StockedProduct = Pick<Product, 'reference' | 'stock'> & { category?: ProductCategory };

interface ShortageSearch {
  category: ProductCategory;
  references: string[];
  days: string[];
}

interface SuggestionState {
  lastSentDay: string;
  searches: ShortageSearch[];
}

let scheduler: NodeJS.Timeout | undefined;
let sendInProgress = false;
let lastSentDay = '';
let stateQueue: Promise<void> = Promise.resolve();

export function startPurchaseSuggestionScheduler(): void {
  if (scheduler || !hasBossNotificationTarget()) return;
  scheduler = setInterval(() => void sendPurchaseSuggestionIfDue(), CHECK_INTERVAL_MS);
  void sendPurchaseSuggestionIfDue();
  console.log('[PURCHASE_SUGGESTION] Scheduled for Mondays at 08:00 (Brasília time).');
}

export function stopPurchaseSuggestionScheduler(): void {
  if (scheduler) clearInterval(scheduler);
  scheduler = undefined;
}

/** Remembers that a measure was wanted while most of its options were missing. Never fails the search. */
export async function recordShortageSearch(
  loadProducts: () => Promise<StockedProduct[]>,
  now = new Date()
): Promise<void> {
  try {
    const products = await loadProducts();
    const category = products[0]?.category;
    if (!category || !isShort(products)) return;
    const references = [...new Set(products.map((product) => product.reference))].sort();
    const day = clock.format(now).slice(0, 10);
    await updateState((state) => {
      const firstDay = clock.format(new Date(now.getTime() - WINDOW_DAYS * DAY_MS)).slice(0, 10);
      const searches = state.searches
        .map((search) => ({ ...search, days: search.days.filter((searched) => searched >= firstDay) }))
        .filter((search) => search.days.length > 0);
      const known = searches.find((search) =>
        search.category === category && search.references.join() === references.join());
      if (!known) searches.push({ category, references, days: [day] });
      else if (!known.days.includes(day)) known.days.push(day);
      return { ...state, searches };
    });
  } catch (error) {
    console.error('[PURCHASE_SUGGESTION] Could not record the search.', error);
  }
}

export async function sendPurchaseSuggestionIfDue(now = new Date()): Promise<void> {
  const [day, time] = clock.format(now).split(' ');
  const isMonday = new Date(`${day}T12:00:00Z`).getUTCDay() === 1;
  if (sendInProgress || !isMonday || time < '08:00' || time >= '20:00' || lastSentDay === day) return;

  sendInProgress = true;
  try {
    if ((await readState()).lastSentDay !== day) {
      const message = await buildPurchaseSuggestion(now);
      if (message) {
        await sendRequiredBossTextNotification(message).catch((error: unknown) => {
          // A timeout may still have been delivered; a repeated message is worse than a missed one.
          if (!(error instanceof NotificationTimeoutError)) throw error;
          console.warn('[PURCHASE_SUGGESTION] Delivery was not confirmed.', error);
        });
      }
      lastSentDay = day;
      await updateState((state) => ({ ...state, lastSentDay: day }));
      console.log(`[PURCHASE_SUGGESTION] ${message ? 'Sent' : 'Nothing to suggest'} for ${day}.`);
    }
    lastSentDay = day;
  } catch (error) {
    console.error('[PURCHASE_SUGGESTION] Could not send the suggestion.', error);
  } finally {
    sendInProgress = false;
  }
}

export async function buildPurchaseSuggestion(now = new Date()): Promise<string | null> {
  const since = new Date(now.getTime() - WINDOW_DAYS * DAY_MS);
  const [products, sales, { searches }] = await Promise.all([
    productRepository.findActiveForStockReport(),
    movementRepository.findSalesWithReversalsSince(since),
    readState(),
  ]);
  const tires = products.filter(({ category }) =>
    category === ProductCategory.TIRE || category === ProductCategory.MOTORCYCLE_TIRE);

  const measures = new Map<string, { category: ProductCategory; reference: string; stock: number; sold: number }>();
  for (const { category, reference, stock } of tires) {
    const key = `${category}|${reference}`;
    const measure = measures.get(key) ?? { category, reference, stock: 0, sold: 0 };
    measure.stock += stock;
    measures.set(key, measure);
  }
  for (const sale of sales) {
    const measure = measures.get(`${sale.product.category}|${sale.product.reference}`);
    if (!measure) continue;
    measure.sold += (sale.quantity ?? 0) - sale.reversalItems.reduce((sum, item) => sum + item.quantity, 0);
  }

  const selling = [...measures.values()]
    .map((measure) => ({ ...measure, daysLeft: Math.floor(measure.stock * WINDOW_DAYS / measure.sold) }))
    .filter(({ sold, daysLeft }) => sold >= MIN_SOLD && daysLeft <= MAX_DAYS_LEFT)
    .sort((left, right) => left.daysLeft - right.daysLeft || right.sold - left.sold);
  const sellingKeys = new Set(selling.map(({ category, reference }) => `${category}|${reference}`));

  const firstDay = clock.format(since).slice(0, 10);
  const wanted = searches
    .map(({ category, references, days }) => {
      const options = tires.filter((tire) => tire.category === category && references.includes(tire.reference));
      return {
        category, references, options,
        days: days.filter((day) => day >= firstDay).length,
        stock: options.reduce((sum, option) => sum + option.stock, 0),
      };
    })
    .filter(({ category, references, options, days }) => days >= MIN_SEARCH_DAYS && options.length > 0 &&
      isShort(options) && !references.some((reference) => sellingKeys.has(`${category}|${reference}`)))
    .sort((left, right) => right.days - left.days || left.stock - right.stock);

  if (!selling.length && !wanted.length) return null;
  return [
    '🛒 *SUGESTÃO DE COMPRA*',
    'Pneus que vale a pena trazer mais.',
    ...formatSection('🔥 *SAINDO MUITO*', selling.map(({ category, reference, sold, stock, daysLeft }) =>
      `${getProductIcon(category)} *${reference}*\nVendeu *${sold}* em ${WINDOW_DAYS} dias. ` + (stock <= 0
        ? '*Acabou.*'
        : `${stock === 1 ? 'Resta' : 'Restam'} *${stock}*, ${daysLeft < 2 ? 'só para mais 1 dia' : `para uns ${daysLeft} dias`}.`))),
    ...formatSection('🔎 *PROCURADO E EM FALTA*', wanted.map(({ category, references, options, days, stock }) =>
      `${getProductIcon(category)} *${references.join(' / ')}*\nProcurado em *${days} dias* diferentes. ` +
        (stock <= 0 ? '*Sem estoque.*'
          : options.length === 1 ? 'Resta só *1*.'
          : `*${countShort(options)} das ${options.length}* opções acabaram ou só têm 1.`))),
    '_TireFlow • Resumo semanal_',
  ].join('\n\n');
}

function formatSection(title: string, items: string[]): string[] {
  if (!items.length) return [];
  const hidden = items.length - MAX_ITEMS;
  return [title, ...items.slice(0, MAX_ITEMS), ...(hidden > 0 ? [`_E mais ${hidden} nesta situação._`] : [])];
}

function isShort(products: StockedProduct[]): boolean {
  return countShort(products) * 2 > products.length;
}

function countShort(products: StockedProduct[]): number {
  return products.filter((product) => product.stock < SHORT_STOCK).length;
}

async function readState(): Promise<SuggestionState> {
  try {
    const state = JSON.parse(await readFile(PURCHASE_SUGGESTION_STATE_PATH, 'utf8')) as Partial<SuggestionState>;
    return { lastSentDay: state.lastSentDay ?? '', searches: Array.isArray(state.searches) ? state.searches : [] };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    return { lastSentDay: '', searches: [] };
  }
}

/** One change at a time: two searches together must not erase each other. */
function updateState(change: (state: SuggestionState) => SuggestionState): Promise<void> {
  const update = stateQueue.then(async () => {
    const temporaryPath = `${PURCHASE_SUGGESTION_STATE_PATH}.tmp`;
    const state = change(await readState());
    await mkdir(dirname(PURCHASE_SUGGESTION_STATE_PATH), { recursive: true });
    await writeFile(temporaryPath, JSON.stringify(state), 'utf8');
    await rename(temporaryPath, PURCHASE_SUGGESTION_STATE_PATH);
  });
  stateQueue = update.catch(() => undefined);
  return update;
}
