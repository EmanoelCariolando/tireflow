import { MovementType, Prisma } from '@prisma/client';
import type { FinancialReportRefund } from '../../repositories/financialLedgerRepository.js';
import { PENDING_EXIT_OBSERVATION } from '../pendingSaleService.js';
import type { ReportPendingSale } from '../../repositories/pendingSaleReportRepository.js';
import { allocateCommissionCents } from '../../utils/commissionAllocation.js';
import { getCommissionPercentForCategory } from '../../utils/commissionRates.js';
import type { ClosingSnapshot } from '../financialService.js';
import type { MonthlyMovementWithRelations, MonthlyPeriod } from '../monthlyReportService.js';
import { pdfDate, pdfMoney } from './reportFormat.js';

export interface PdfMovement {
  date: Date;
  employee: string;
  reference: string;
  description: string;
  quantity: number | null;
  value?: number | null;
  payment?: string;
  commission?: number | null;
  previousStock: number | null;
  newStock: number | null;
  event?: string;
  detail?: string;
  sale?: boolean;
}

export interface PdfReportDay {
  date: Date;
  movements: PdfMovement[];
  saleRecords: number;
  unitsSold: number;
  revenue: number;
  commission: number | null;
}

export interface MonthlyPdfData {
  days: PdfReportDay[];
  emptyDays: Date[];
  saleRecords: number;
  openPending: number;
  commission: number | null;
  commissionAdjustments: number;
  showCommissions: boolean;
  payments: Array<{ label: string; total: number }>;
}

interface Input {
  period: MonthlyPeriod;
  movements: MonthlyMovementWithRelations[];
  pendingSales: ReportPendingSale[];
  refunds: FinancialReportRefund[];
  openPending: number;
  commissionPercent: number;
  showCommissions: boolean;
  closing?: ClosingSnapshot;
}

const dayInMilliseconds = 86_400_000;
const knownPayments = ['PIX', 'Dinheiro', 'Cartão', 'Nota', 'Misto'];

function cents(value: Prisma.Decimal): number {
  return value.mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();
}

function sumCommissions(values: Array<number | null | undefined>): number | null {
  if (values.some(value => value == null)) return null;
  return values.reduce<number>((sum, value) => sum + Math.round(value! * 100), 0) / 100;
}

function commissionBySale(sales: MonthlyMovementWithRelations[], input: Input): Map<string, number | null> {
  if (!input.showCommissions) return new Map();
  if (input.closing) return new Map(input.closing.lines.map(line => [line.movementId, line.commission / 100]));

  const amounts = new Map<string, number | null>();
  const groups = new Map<string, Array<{ id: string; amount: number; rate: number }>>();
  for (const sale of [...sales].sort((left, right) => left.code === right.code ? 0 : left.code < right.code ? -1 : 1)) {
    const baseRate = sale.commissionPercent === null ? input.commissionPercent : Number(sale.commissionPercent);
    const rate = sale.isCityHallSale ? 0 : getCommissionPercentForCategory(sale.product.category, baseRate);
    if (rate === 0) { amounts.set(sale.id, 0); continue; }
    if (!Number.isFinite(rate) || rate < 0 || rate > 100 || sale.totalValue === null) {
      amounts.set(sale.id, null);
      continue;
    }
    const group = groups.get(sale.userId) ?? [];
    group.push({ id: sale.id, amount: cents(sale.totalValue), rate });
    groups.set(sale.userId, group);
  }
  for (const group of groups.values()) {
    const allocations = allocateCommissionCents(group);
    group.forEach(({ id }, index) => amounts.set(id, allocations[index] / 100));
  }
  return amounts;
}

function cleanDetail(value: string | null | undefined): string | undefined {
  return value?.replace(/#(?:PD|[VAE])-\d+/gi, '').trim() || undefined;
}

function priceDetails(observation: string | null): string | undefined {
  try {
    const prices = JSON.parse(observation ?? 'null');
    if (prices && ['oldCashPrice', 'newCashPrice', 'oldCreditPrice', 'newCreditPrice']
      .every(key => typeof prices[key] === 'number' && Number.isFinite(prices[key]))) {
      return `À vista ${pdfMoney(prices.oldCashPrice)} → ${pdfMoney(prices.newCashPrice)}\nA prazo ${pdfMoney(prices.oldCreditPrice)} → ${pdfMoney(prices.newCreditPrice)}`;
    }
  } catch { /* Old prices may not be recorded. */ }
  return undefined;
}

function describeMovement(movement: MonthlyMovementWithRelations, pending: ReportPendingSale | undefined, commission?: number | null): PdfMovement {
  const row: PdfMovement = {
    date: movement.createdAt, employee: movement.user.name, reference: movement.product.reference,
    description: movement.product.description, quantity: movement.quantity,
    previousStock: movement.previousStock, newStock: movement.newStock,
  };
  switch (movement.type) {
    case MovementType.SALE:
      return { ...row, sale: true, value: movement.totalValue === null ? null : Number(movement.totalValue),
        payment: movement.paymentMethod ?? undefined, commission,
        ...(pending ? { event: 'Pendência concluída', detail: `Reserva de ${pdfDate(pending.createdAt)} · ${pending.assignedTo.name}`,
          previousStock: null, newStock: null } : {}) };
    case MovementType.ENTRY:
      return { ...row, event: movement.previousStock === 0 && Number(movement.newStock) > 0 ? 'Reposição' : 'Entrada',
        detail: [movement.supplier, movement.invoiceNumber ? `Nota ${movement.invoiceNumber}` : null].filter(Boolean).join(' · ') };
    case MovementType.ADJUSTMENT: {
      const returned = movement.observation?.startsWith('Retorno da pendência ') ||
        movement.observation?.startsWith(PENDING_EXIT_OBSERVATION);
      const physicalReturn = movement.reason?.startsWith('Devolução física do estorno ');
      return { ...row, event: returned ? 'Pendência encerrada sem venda' : physicalReturn ? 'Devolução ao estoque' : 'Ajuste de estoque',
        detail: [cleanDetail(movement.reason), returned || physicalReturn ? undefined : cleanDetail(movement.observation)].filter(Boolean).join(' · ') };
    }
    case MovementType.PRICE_CHANGE:
      return { ...row, event: 'Alteração de preço', detail: priceDetails(movement.observation), previousStock: null, newStock: null };
  }
}

export function buildMonthlyPdfData(input: Input): MonthlyPdfData {
  const { period, movements, pendingSales, refunds, openPending, showCommissions, closing } = input;
  const inPeriod = (date: Date) => date >= period.start && date < period.end;
  const selected = movements.filter(movement => inPeriod(movement.createdAt));
  const sales = selected.filter(movement => movement.type === MovementType.SALE);
  const commissionAmounts = commissionBySale(sales, input);
  const completed = new Map(pendingSales.flatMap(pending => pending.completedSaleGroupCode ? [[pending.completedSaleGroupCode, pending] as const] : []));
  const rows = selected.map(movement => describeMovement(movement,
    completed.get(movement.saleGroupCode ?? ''), showCommissions && movement.type === MovementType.SALE ? commissionAmounts.get(movement.id) ?? null : undefined));
  const returnObservations = new Set(selected.filter(movement => movement.type === MovementType.ADJUSTMENT).map(movement => movement.observation));

  for (const pending of pendingSales) {
    const returnedInHistory = returnObservations.has(`Retorno da pendência ${pending.code}`) ||
      returnObservations.has(`${PENDING_EXIT_OBSERVATION}${pending.code}`);
    for (const item of pending.items) {
      rows.push({ date: pending.createdAt, employee: pending.createdBy.name, reference: item.reference, description: item.description,
        quantity: item.quantity, event: 'Reserva', detail: `Responsável pela pendência · ${pending.assignedTo.name}`,
        previousStock: item.previousStock, newStock: item.reservedStock });
      if (pending.status === 'RETURNED' && pending.resolvedAt && !returnedInHistory) {
        rows.push({ date: pending.resolvedAt, employee: pending.assignedTo.name, reference: item.reference, description: item.description,
          quantity: item.quantity, event: 'Pendência encerrada sem venda', previousStock: null, newStock: null });
      }
    }
  }

  for (const refund of refunds) {
    for (const item of refund.items) {
      rows.push({ date: refund.createdAt, employee: refund.authorizedBy.name, reference: item.movement.product.reference,
        description: item.movement.product.description, quantity: item.quantity, value: -Number(item.amount),
        payment: item.movement.paymentMethod ?? undefined, event: 'Estorno', detail: cleanDetail(refund.reason),
        previousStock: null, newStock: null });
    }
  }

  const groups = new Map<string, PdfMovement[]>();
  const paymentTotals = new Map<string, number>();
  for (const row of rows.sort((left, right) => left.date.getTime() - right.date.getTime())) {
    if (!inPeriod(row.date)) continue;
    const day = pdfDate(row.date);
    const group = groups.get(day) ?? [];
    group.push(row);
    groups.set(day, group);
    if (row.value != null) {
      const payment = row.payment || 'Não informado';
      paymentTotals.set(payment, (paymentTotals.get(payment) ?? 0) + Math.round(row.value * 100));
    }
  }

  const emptyDays: Date[] = [];
  const days: PdfReportDay[] = [];
  for (let timestamp = period.start.getTime(); timestamp < period.end.getTime(); timestamp += dayInMilliseconds) {
    const date = new Date(timestamp);
    const entries = groups.get(pdfDate(date));
    if (!entries?.length) { emptyDays.push(date); continue; }
    const daySales = entries.filter(row => row.sale);
    days.push({ date, movements: entries, saleRecords: daySales.length,
      unitsSold: daySales.reduce((sum, row) => sum + (row.quantity ?? 0), 0),
      revenue: entries.reduce((sum, row) => sum + Math.round((row.value ?? 0) * 100), 0) / 100,
      commission: showCommissions ? sumCommissions(daySales.map(row => row.commission)) : null });
  }
  const payments = [...new Set([...knownPayments, ...paymentTotals.keys()])]
    .filter(label => paymentTotals.has(label)).map(label => ({ label, total: paymentTotals.get(label)! / 100 }))
    .sort((left, right) => right.total - left.total);
  const commission = !showCommissions ? null : closing
    ? closing.sellers.reduce((sum, seller) => sum + seller.net, 0) / 100
    : sumCommissions(sales.map(sale => commissionAmounts.get(sale.id)));
  const commissionAdjustments = showCommissions && closing ? closing.sellers.reduce((sum, seller) => sum + seller.adjustments, 0) / 100 : 0;
  return { days, emptyDays, saleRecords: sales.length, openPending, commission, commissionAdjustments, showCommissions, payments };
}
