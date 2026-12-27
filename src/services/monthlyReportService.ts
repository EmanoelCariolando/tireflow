import { MovementType, ProductCategory as Category } from '@prisma/client';
import type { Movement, Product, ProductCategory, User } from '@prisma/client';
import env from '../config/env.js';
import { movementRepository } from '../repositories/movementRepository.js';
import { pendingSaleReportRepository, type ReportPendingSale } from '../repositories/pendingSaleReportRepository.js';
import { productRepository } from '../repositories/productRepository.js';
import { findClosedFinancialPeriod, findFinancialRefunds } from '../repositories/financialLedgerRepository.js';
import { formatCurrency } from '../utils/formatCurrency.js';
import { formatCommissionSummary } from '../utils/commissionReportFormatting.js';
import { getFinancialMonth, getFinancialPeriod } from '../utils/financialPeriod.js';
import { parseStoredPaymentBreakdown } from '../utils/salePayment.js';
import {
  DISCOUNTED_COMMISSION_PERCENT,
  getCommissionPercentForCategory,
  STANDARD_COMMISSION_PERCENT,
} from '../utils/commissionRates.js';
import {
  buildMonthlyInventoryPdf,
  getMonthlyInventoryPdfFileName,
} from './monthlyInventoryPdfService.js';
import type { ClosingSnapshot } from './financialService.js';
import { buildMonthlyPdfData } from './pdf/monthlyPdfData.js';

export type MonthlyMovementWithRelations = Movement & {
  product: Product;
  user: User;
};

type PaymentTotals = Record<'Dinheiro' | 'PIX' | 'Cartão' | 'Nota', number>;

interface MonthlyMovementCounts {
  sale: number;
  entry: number;
  adjustment: number;
  priceChange: number;
}

interface SellerSummary {
  name: string;
  saleCount: number;
  quantity: number;
  totalValue: number;
  commissionBase: number;
  standardCommissionBase: number;
  discountedCommissionBase: number;
  cityHallSalesValue: number;
  standardCommission: number;
  discountedCommission: number;
  commission: number;
}

interface ProductSummary {
  reference: string;
  description: string;
  quantity: number;
  totalValue: number;
  category?: ProductCategory;
}

interface ZeroStockSummary {
  reference: string;
  description: string;
  stockLocation: string | null;
  soldQuantity: number;
  zeroedAt: Date;
  endedAtZero: boolean;
  replenishedAt?: Date;
  category?: ProductCategory;
}

export interface MonthlyPeriod {
  start: Date;
  end: Date;
  key: string;
}

export interface MonthlyReportFormatInput {
  period: MonthlyPeriod;
  commissionPercent: number;
  paymentTotals: PaymentTotals;
  totalRevenue: number;
  previousMonthRevenue: number;
  saleCount: number;
  unitsSold: number;
  previousMonthUnitsSold: number;
  movementCounts: MonthlyMovementCounts;
  sellers: SellerSummary[];
  bestSellers: ProductSummary[];
  zeroStockProducts: ZeroStockSummary[];
  showStockLocations: boolean;
}

export interface CommissionReportFormatInput {
  period: MonthlyPeriod;
  commissionPercent: number;
  sellers: SellerSummary[];
}

export interface MonthlyReportDelivery {
  financialMessage: string;
  pdfBuffer: Buffer;
  pdfFileName: string;
}

export interface InventoryReportPdfDelivery {
  pdfBuffer: Buffer;
  pdfFileName: string;
}

const PAYMENT_METHODS = ['Dinheiro', 'PIX', 'Cartão', 'Nota'] as const;

export async function buildMonthlyReport(
  referenceDate = new Date(),
  commissionPercent = env.monthlyCommissionPercent
): Promise<string[]> {
  const period = getPreviousMonthPeriod(referenceDate);
  const previousPeriod = getPreviousMonthPeriod(period.start);
  const closing = await findClosedFinancialPeriod(period.start, period.end);
  if (closing) return [closing.financialText];
  const [movements, previousMovements] = await Promise.all([
    movementRepository.findByDateRange(period.start, period.end),
    movementRepository.findByDateRange(previousPeriod.start, previousPeriod.end),
  ]);

  const summary = summarizeMonthlyReport(
      period,
      movements,
      previousMovements,
      commissionPercent,
      env.inventoryLocationsEnabled
    );
  await applyFinancialRefunds(summary, previousPeriod);
  return formatMonthlyReport(summary);
}

export async function buildMonthlyReportDelivery(
  referenceDate = new Date(),
  commissionPercent = env.monthlyCommissionPercent
): Promise<MonthlyReportDelivery> {
  const period = getPreviousMonthPeriod(referenceDate);
  const previousPeriod = getPreviousMonthPeriod(period.start);
  const builtReport = await buildInventoryReportForPeriod(
    period,
    previousPeriod,
    referenceDate,
    commissionPercent,
    getMonthlyInventoryPdfFileName(period.key),
    true
  );

  return {
    financialMessage: builtReport.closedFinancialText ?? formatMonthlyReport(builtReport.report)[0]!,
    pdfBuffer: builtReport.pdfBuffer,
    pdfFileName: builtReport.pdfFileName,
  };
}

export async function buildInventoryReportPdf(
  period: MonthlyPeriod,
  generatedAt = new Date(),
  commissionPercent = env.monthlyCommissionPercent
): Promise<InventoryReportPdfDelivery> {
  const previousPeriod = getPreviousComparablePeriod(period);
  const lastDay = previousDay(period.end);
  const fileName = [
    'relatorio-mensal',
    formatDateKey(period.start),
    'a',
    `${formatDateKey(lastDay)}.pdf`,
  ].join('-');
  const builtReport = await buildInventoryReportForPeriod(
    period,
    previousPeriod,
    generatedAt,
    commissionPercent,
    fileName
  );

  return {
    pdfBuffer: builtReport.pdfBuffer,
    pdfFileName: builtReport.pdfFileName,
  };
}

async function buildInventoryReportForPeriod(
  period: MonthlyPeriod,
  previousPeriod: MonthlyPeriod,
  generatedAt: Date,
  commissionPercent: number,
  pdfFileName: string,
  showCommissions = false
): Promise<{ report: MonthlyReportFormatInput; pdfBuffer: Buffer; pdfFileName: string; closedFinancialText?: string }> {
  const [movements, previousMovements, pendingSales, openPending, closing] = await Promise.all([
    movementRepository.findByDateRange(period.start, period.end),
    movementRepository.findByDateRange(previousPeriod.start, previousPeriod.end),
    pendingSaleReportRepository.findByDateRange(period.start, period.end),
    pendingSaleReportRepository.countOpenAt(period.end),
    showCommissions ? findClosedFinancialPeriod(period.start, period.end) : null,
  ]);
  const report = summarizeMonthlyReport(
    period,
    movements,
    previousMovements,
    commissionPercent,
    env.inventoryLocationsEnabled,
    pendingSales
  );
  const refunds = await applyFinancialRefunds(report, previousPeriod);
  const details = buildMonthlyPdfData({ period, movements, pendingSales, refunds, openPending, commissionPercent, showCommissions,
    closing: closing ? JSON.parse(closing.snapshotJson) as ClosingSnapshot : undefined });

  return {
    pdfBuffer: await buildMonthlyInventoryPdf({
      report,
      details,
      products: [],
      branchName: env.branchName,
      generatedAt,
    }),
    pdfFileName,
    report,
    closedFinancialText: closing?.financialText,
  };
}

export async function buildCurrentStockReportPdf(generatedAt = new Date()): Promise<InventoryReportPdfDelivery> {
  const products = (await productRepository.findActiveWithPositiveStock())
    .filter((product) =>
      product.category === Category.TIRE ||
      product.category === Category.MOTORCYCLE_TIRE
    );
  return {
    pdfFileName: `pneus-estoque-atual-${formatDateKey(generatedAt)}.pdf`,
    pdfBuffer: await buildMonthlyInventoryPdf({
      mode: 'stock',
      products,
      branchName: env.branchName,
      generatedAt,
      report: {
        period: { start: generatedAt, end: generatedAt, key: formatDateKey(generatedAt) },
        bestSellers: [],
        zeroStockProducts: [],
        showStockLocations: env.inventoryLocationsEnabled,
      },
    }),
  };
}

export async function buildCommissionReport(
  referenceDate = new Date(),
  commissionPercent = env.monthlyCommissionPercent
): Promise<string> {
  const period = getCommissionPeriod(referenceDate);
  return buildCommissionReportForPeriod(period, commissionPercent);
}

export async function buildCommissionReportForPeriod(
  period: MonthlyPeriod,
  commissionPercent = env.monthlyCommissionPercent
): Promise<string> {
  const closing = await findClosedFinancialPeriod(period.start, period.end);
  if (closing) return closing.commissionText;
  const movements = await movementRepository.findByDateRange(period.start, period.end);
  return formatCommissionReport(summarizeCommissionReport(period, movements, commissionPercent), true);
}

async function applyFinancialRefunds(report: MonthlyReportFormatInput, previousPeriod: MonthlyPeriod) {
  const [current, previous] = await Promise.all([
    findFinancialRefunds(report.period.start, report.period.end),
    findFinancialRefunds(previousPeriod.start, previousPeriod.end),
  ]);
  report.totalRevenue -= current.total;
  report.previousMonthRevenue -= previous.total;
  for (const method of PAYMENT_METHODS) report.paymentTotals[method] -= current.paymentTotals[method];
  return current.refunds;
}

export function getPreviousMonthPeriod(referenceDate: Date): MonthlyPeriod {
  const [year, month] = getFinancialMonth(referenceDate).split('-').map(Number);
  const previousYear = month === 1 ? year - 1 : year;
  const previousMonth = month === 1 ? 12 : month - 1;
  return getFinancialPeriod(`${previousYear}-${String(previousMonth).padStart(2, '0')}`);
}

function getPreviousComparablePeriod(period: MonthlyPeriod): MonthlyPeriod {
  const dayCount = countCalendarDays(period.start, period.end);
  const end = new Date(period.start);
  const start = new Date(end);
  start.setDate(start.getDate() - dayCount);
  return {
    start,
    end,
    key: `${formatDateKey(start)}_${formatDateKey(previousDay(end))}`,
  };
}

export function getCommissionPeriod(referenceDate: Date): MonthlyPeriod {
  return getPreviousMonthPeriod(referenceDate);
}

export function summarizeMonthlyReport(
  period: MonthlyPeriod,
  movements: MonthlyMovementWithRelations[],
  previousMovements: MonthlyMovementWithRelations[],
  commissionPercent: number,
  showStockLocations: boolean,
  pendingSales: ReportPendingSale[] = []
): MonthlyReportFormatInput {
  const sales = movements.filter((movement) => movement.type === MovementType.SALE);
  const previousSales = previousMovements.filter(
    (movement) => movement.type === MovementType.SALE
  );
  const totalRevenue = sumSalesValue(sales);

  return {
    period,
    commissionPercent,
    paymentTotals: calculateMonthlyPaymentTotals(sales),
    totalRevenue,
    previousMonthRevenue: sumSalesValue(previousSales),
    saleCount: countSaleGroups(sales),
    unitsSold: sumSaleQuantity(sales),
    previousMonthUnitsSold: sumSaleQuantity(previousSales),
    movementCounts: countMovements(movements),
    sellers: summarizeSellers(sales, commissionPercent),
    bestSellers: summarizeProducts(sales).slice(0, 3),
    zeroStockProducts: summarizeZeroStock(buildStockHistory(period, movements, pendingSales), sales),
    showStockLocations,
  };
}

export function summarizeCommissionReport(
  period: MonthlyPeriod,
  movements: MonthlyMovementWithRelations[],
  commissionPercent: number
): CommissionReportFormatInput {
  const sales = movements.filter((movement) => movement.type === MovementType.SALE);
  return {
    period,
    commissionPercent,
    sellers: summarizeSellers(sales, commissionPercent),
  };
}

export function formatMonthlyReport(input: MonthlyReportFormatInput): string[] {
  return [formatFinancialSummary(input)];
}

export function formatCommissionReport(input: CommissionReportFormatInput, preview = false): string {
  const heading = [
    preview ? '💵 *PRÉVIA DE COMISSÕES*' : '💵 *RELATÓRIO DE COMISSÕES*',
    `Período: ${formatDate(input.period.start)} a ${formatDate(previousDay(input.period.end))}`,
  ].join('\n');
  const report = formatCommissionSummary(heading, input.sellers.map(seller => ({
    name: seller.name,
    onePercent: Math.round(seller.discountedCommission * 100),
    twoPercent: Math.round(seller.standardCommission * 100),
    otherRates: 0,
    adjustments: 0,
    total: Math.round(seller.commission * 100),
  })));
  return preview ? `${report}\n\n_Estornos entram no fechamento._` : report;
}

function formatFinancialSummary(input: MonthlyReportFormatInput): string {
  const ticketAverage = input.saleCount > 0 ? input.totalRevenue / input.saleCount : 0;
  return [
    `📊 *FATURAMENTO MENSAL — ${formatMonthLabel(input.period.start)}*`,
    `Período: ${formatDate(input.period.start)} a ${formatDate(previousDay(input.period.end))}`,
    '',
    '💰 *RESULTADO DO MÊS*',
    `Faturamento: *${formatCurrency(input.totalRevenue)}*`,
    `Vendas realizadas: *${input.saleCount}*`,
    `Itens vendidos: *${input.unitsSold}*`,
    `Ticket médio: *${formatCurrency(ticketAverage)}*`,
    '',
    '💳 *FORMAS DE PAGAMENTO*',
    `Dinheiro: *${formatCurrency(input.paymentTotals.Dinheiro)}*`,
    `PIX: *${formatCurrency(input.paymentTotals.PIX)}*`,
    `Cartão: *${formatCurrency(input.paymentTotals.Cartão)}*`,
    `Nota: *${formatCurrency(input.paymentTotals.Nota)}*`,
    '',
    '📦 *MOVIMENTAÇÕES*',
    `Vendas: *${input.movementCounts.sale}* | Entradas: *${input.movementCounts.entry}*`,
    `Ajustes: *${input.movementCounts.adjustment}* | Preços: *${input.movementCounts.priceChange}*`,
    '',
    '📈 *COMPARAÇÃO COM O MÊS ANTERIOR*',
    formatRevenueComparison(input.totalRevenue, input.previousMonthRevenue),
    formatUnitsComparison(input.unitsSold, input.previousMonthUnitsSold),
    '',
    '_TireFlow • Faturamento mensal automático_',
  ].join('\n');
}

function calculateMonthlyPaymentTotals(sales: MonthlyMovementWithRelations[]): PaymentTotals {
  const totals: PaymentTotals = { Dinheiro: 0, PIX: 0, Cartão: 0, Nota: 0 };

  for (const sale of sales) {
    if (sale.paymentMethod === 'Misto') {
      for (const part of parseStoredPaymentBreakdown(sale.paymentDetails)) {
        totals[part.method] += part.amount;
      }
      continue;
    }

    const method = PAYMENT_METHODS.find((item) => item === sale.paymentMethod);
    if (method) {
      totals[method] += toNumber(sale.totalValue);
    }
  }

  return totals;
}

function countMovements(movements: MonthlyMovementWithRelations[]): MonthlyMovementCounts {
  const sales = movements.filter((movement) => movement.type === MovementType.SALE);
  return {
    sale: countSaleGroups(sales),
    entry: movements.filter((movement) => movement.type === MovementType.ENTRY).length,
    adjustment: movements.filter((movement) => movement.type === MovementType.ADJUSTMENT).length,
    priceChange: movements.filter((movement) => movement.type === MovementType.PRICE_CHANGE).length,
  };
}

/** The rate the commission message applies before the month is closed. */
export function getReportedCommissionRate(sale: MonthlyMovementWithRelations, commissionPercent: number): number {
  const rate = getCommissionPercentForCategory(
    sale.product.category,
    sale.commissionPercent === null ? commissionPercent : toNumber(sale.commissionPercent)
  );
  if (sale.isCityHallSale || rate === 0) return 0;
  return rate === DISCOUNTED_COMMISSION_PERCENT ? rate : STANDARD_COMMISSION_PERCENT;
}

function summarizeSellers(
  sales: MonthlyMovementWithRelations[],
  commissionPercent: number
): SellerSummary[] {
  const sellers = new Map<string, SellerSummary>();
  const saleGroupsBySeller = new Map<string, Set<string>>();

  for (const sale of sales) {
    const current = sellers.get(sale.userId) ?? {
      name: sale.user.name,
      saleCount: 0,
      quantity: 0,
      totalValue: 0,
      commissionBase: 0,
      standardCommissionBase: 0,
      discountedCommissionBase: 0,
      cityHallSalesValue: 0,
      standardCommission: 0,
      discountedCommission: 0,
      commission: 0,
    };
    const sellerSaleGroups = saleGroupsBySeller.get(sale.userId) ?? new Set<string>();
    sellerSaleGroups.add(getSaleGroupKey(sale));
    saleGroupsBySeller.set(sale.userId, sellerSaleGroups);
    current.saleCount = sellerSaleGroups.size;
    current.quantity += sale.quantity ?? 0;
    current.totalValue += toNumber(sale.totalValue);
    const saleValue = toNumber(sale.totalValue);
    const saleCommissionPercent = getReportedCommissionRate(sale, commissionPercent);
    if (saleCommissionPercent === 0) {
      current.cityHallSalesValue += toNumber(sale.totalValue);
    } else if (saleCommissionPercent === DISCOUNTED_COMMISSION_PERCENT) {
      current.commissionBase += saleValue;
      current.discountedCommissionBase += saleValue;
    } else {
      current.commissionBase += saleValue;
      current.standardCommissionBase += saleValue;
    }
    sellers.set(sale.userId, current);
  }

  return [...sellers.values()]
    .map((seller) => ({
      ...seller,
      standardCommission: roundCurrency(
        seller.standardCommissionBase * STANDARD_COMMISSION_PERCENT / 100
      ),
      discountedCommission: roundCurrency(
        seller.discountedCommissionBase * DISCOUNTED_COMMISSION_PERCENT / 100
      ),
      commission: roundCurrency(
        seller.standardCommissionBase * STANDARD_COMMISSION_PERCENT / 100 +
        seller.discountedCommissionBase * DISCOUNTED_COMMISSION_PERCENT / 100
      ),
    }))
    .sort((left, right) => right.totalValue - left.totalValue);
}

function countSaleGroups(sales: MonthlyMovementWithRelations[]): number {
  return new Set(sales.map(getSaleGroupKey)).size;
}

function getSaleGroupKey(sale: MonthlyMovementWithRelations): string {
  return sale.saleGroupCode || sale.code;
}

function summarizeProducts(sales: MonthlyMovementWithRelations[]): ProductSummary[] {
  const products = new Map<string, ProductSummary>();

  for (const sale of sales) {
    const current = products.get(sale.productId) ?? {
      reference: sale.product.reference,
      description: sale.product.description,
      quantity: 0,
      totalValue: 0,
    };
    current.quantity += sale.quantity ?? 0;
    current.totalValue += toNumber(sale.totalValue);
    products.set(sale.productId, current);
  }

  return [...products.values()].sort((left, right) => {
    if (right.quantity !== left.quantity) {
      return right.quantity - left.quantity;
    }
    return right.totalValue - left.totalValue;
  });
}

export type StockHistoryEvent = Pick<MonthlyMovementWithRelations, 'productId' | 'previousStock' | 'newStock' | 'createdAt'> & {
  product: Pick<Product, 'reference' | 'description' | 'stockLocation' | 'category'>;
};

export function buildStockHistory(
  period: Pick<MonthlyPeriod, 'start' | 'end'>,
  movements: MonthlyMovementWithRelations[],
  pendingSales: ReportPendingSale[]
): StockHistoryEvent[] {
  const completedCodes = new Set(pendingSales.map((pending) => pending.completedSaleGroupCode).filter(Boolean));
  const events: StockHistoryEvent[] = movements.filter((movement) =>
    !movement.saleGroupCode || !completedCodes.has(movement.saleGroupCode)
  );
  for (const pending of pendingSales) {
    if (pending.createdAt < period.start || pending.createdAt >= period.end) continue;
    for (const item of pending.items) {
      events.push({
        productId: item.productId, previousStock: item.previousStock, newStock: item.reservedStock,
        createdAt: pending.createdAt,
        product: { ...item.product, reference: item.reference, description: item.description },
      });
    }
  }
  return events.sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime());
}

function summarizeZeroStock(
  movements: StockHistoryEvent[],
  sales: MonthlyMovementWithRelations[]
): ZeroStockSummary[] {
  const soldByProduct = new Map<string, number>();
  for (const sale of sales) {
    soldByProduct.set(
      sale.productId,
      (soldByProduct.get(sale.productId) ?? 0) + (sale.quantity ?? 0)
    );
  }

  const stockMovementsByProduct = new Map<string, StockHistoryEvent[]>();
  for (const movement of movements) {
    if (movement.previousStock === null || movement.newStock === null) {
      continue;
    }
    const productMovements = stockMovementsByProduct.get(movement.productId) ?? [];
    productMovements.push(movement);
    stockMovementsByProduct.set(movement.productId, productMovements);
  }

  const result: ZeroStockSummary[] = [];
  for (const productMovements of stockMovementsByProduct.values()) {
    const zeroEvents = productMovements.filter(
      (movement) => (movement.previousStock ?? 0) > 0 && movement.newStock === 0
    );
    const lastZeroEvent = zeroEvents.at(-1);
    if (!lastZeroEvent) {
      continue;
    }

    const laterMovements = productMovements.filter(
      (movement) => movement.createdAt.getTime() > lastZeroEvent.createdAt.getTime()
    );
    const replenishment = laterMovements.find((movement) => (movement.newStock ?? 0) > 0);
    const lastStockMovement = productMovements.at(-1)!;

    result.push({
      reference: lastZeroEvent.product.reference,
      description: lastZeroEvent.product.description,
      stockLocation: lastZeroEvent.product.stockLocation,
      soldQuantity: soldByProduct.get(lastZeroEvent.productId) ?? 0,
      zeroedAt: lastZeroEvent.createdAt,
      endedAtZero: lastStockMovement.newStock === 0,
      replenishedAt: replenishment?.createdAt,
      category: lastZeroEvent.product.category,
    });
  }

  return result;
}

function sumSalesValue(sales: MonthlyMovementWithRelations[]): number {
  return sales.reduce((sum, sale) => sum + toNumber(sale.totalValue), 0);
}

function sumSaleQuantity(sales: MonthlyMovementWithRelations[]): number {
  return sales.reduce((sum, sale) => sum + (sale.quantity ?? 0), 0);
}

function formatRevenueComparison(current: number, previous: number): string {
  if (previous === 0) {
    return current === 0
      ? 'Faturamento: *sem variação*'
      : 'Faturamento: *sem base no mês anterior*';
  }

  const percentage = ((current - previous) / previous) * 100;
  return `Faturamento: *${formatSignedPercentage(percentage)}*`;
}

function formatUnitsComparison(current: number, previous: number): string {
  const difference = current - previous;
  const sign = difference > 0 ? '+' : '';
  return `Itens vendidos: *${sign}${difference} unidades*`;
}

function formatSignedPercentage(value: number): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(1).replace('.', ',')}%`;
}

function formatMonthLabel(date: Date): string {
  const month = new Intl.DateTimeFormat('pt-BR', {
    month: 'long',
  }).format(date).toUpperCase();
  return `${month}/${date.getFullYear()}`;
}

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

function formatDateKey(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

function countCalendarDays(start: Date, end: Date): number {
  const startUtc = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
  const endUtc = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
  return Math.round((endUtc - startUtc) / 86_400_000);
}

function previousDay(date: Date): Date {
  const result = new Date(date);
  result.setDate(result.getDate() - 1);
  return result;
}

function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100;
}

function toNumber(value: unknown): number {
  if (typeof value === 'number') {
    return value;
  }
  if (value && typeof value === 'object' && 'toNumber' in value) {
    return (value as { toNumber(): number }).toNumber();
  }
  return Number(value ?? 0);
}
