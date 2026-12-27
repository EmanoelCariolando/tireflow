import env from '../config/env.js';
import { findClosedFinancialPeriod, findCommissionAdjustments } from '../repositories/financialLedgerRepository.js';
import { movementRepository } from '../repositories/movementRepository.js';
import { allocateCommissionCents } from '../utils/commissionAllocation.js';
import type { ClosingSnapshot } from './financialService.js';
import { getReportedCommissionRate, type MonthlyMovementWithRelations, type MonthlyPeriod } from './monthlyReportService.js';
import { pdfColors, ReportDocument, type PdfColumn, type PdfText } from './pdf/reportDocument.js';
import { pdfDate, pdfDateTime, pdfMoney, pdfNumber, pdfPercent, pdfPeriod, pdfTime } from './pdf/reportFormat.js';

/** Every amount is in cents, as in the closing snapshot. */
interface CommissionLine {
  date: Date;
  code: string;
  saleGroup: string;
  reference: string;
  description: string;
  quantity: number | null;
  cityHall: boolean;
  amount: number;
  rate?: number;
  commission: number;
}

interface CommissionRefund {
  date: Date;
  saleDate: Date;
  saleCode: string;
  reference: string;
  description: string;
  refunded: number;
  commission: number;
}

export interface CommissionStatement {
  sellerId: string;
  name: string;
  lines: CommissionLine[];
  refunds: CommissionRefund[];
  earned: number;
  adjustments: number;
  total: number;
}

export interface CommissionDetails {
  period: MonthlyPeriod;
  closed: boolean;
  statements: CommissionStatement[];
}

const bold = (text: string, color?: string): PdfText => ({ text, bold: true, color });
const detail = (text: string): PdfText => ({ text, size: 8.5, color: pdfColors.muted });
const money = (cents: number) => pdfMoney(cents / 100);
const salesOf = ({ lines }: CommissionStatement) => new Set(lines.map(line => line.saleGroup)).size;
const soldBy = ({ lines }: CommissionStatement) => lines.reduce((sum, line) => sum + line.amount, 0);

/** Uses the same source as the commission message: the closed month or, before closing, the preview. */
export async function loadCommissionDetails(period: MonthlyPeriod, commissionPercent = env.monthlyCommissionPercent): Promise<CommissionDetails> {
  const [closing, movements] = await Promise.all([
    findClosedFinancialPeriod(period.start, period.end),
    movementRepository.findByDateRange(period.start, period.end),
  ]);
  const sales = movements.filter(movement => movement.type === 'SALE');
  const statements = closing
    ? await closedStatements(JSON.parse(closing.snapshotJson) as ClosingSnapshot, sales)
    : previewStatements(sales, commissionPercent);
  for (const { lines, refunds } of statements) {
    lines.sort((left, right) => left.date.getTime() - right.date.getTime());
    refunds.sort((left, right) => left.date.getTime() - right.date.getTime());
  }
  return { period, closed: Boolean(closing), statements: statements.sort((left, right) => left.name.localeCompare(right.name, 'pt-BR')) };
}

async function closedStatements(snapshot: ClosingSnapshot, sales: MonthlyMovementWithRelations[]): Promise<CommissionStatement[]> {
  const salesById = new Map(sales.map(sale => [sale.id, sale]));
  const adjustments = await findCommissionAdjustments(snapshot.adjustments.map(({ id }) => id));
  const amounts = new Map(snapshot.adjustments.map(({ id, amount }) => [id, amount]));
  return snapshot.sellers.map(seller => ({
    sellerId: seller.sellerId, name: seller.name,
    earned: seller.earned, adjustments: seller.adjustments, total: seller.net,
    lines: snapshot.lines.filter(line => line.sellerId === seller.sellerId).map(line => {
      const sale = salesById.get(line.movementId);
      if (!sale) throw new Error('A sale of the closed month is missing from the commission details.');
      return describeSale(sale, line.amount, line.rate, line.commission);
    }),
    refunds: adjustments.filter(adjustment => adjustment.sellerId === seller.sellerId).map(({ id, reversalItem }) => ({
      date: reversalItem.reversal.createdAt,
      saleDate: reversalItem.movement.createdAt, saleCode: reversalItem.movement.saleGroupCode ?? reversalItem.movement.code,
      reference: reversalItem.movement.product.reference, description: reversalItem.movement.product.description,
      refunded: Math.round(Number(reversalItem.amount) * 100), commission: amounts.get(id)!,
    })),
  }));
}

function previewStatements(sales: MonthlyMovementWithRelations[], commissionPercent: number): CommissionStatement[] {
  const bySeller = new Map<string, MonthlyMovementWithRelations[]>();
  for (const sale of sales) bySeller.set(sale.userId, [...(bySeller.get(sale.userId) ?? []), sale]);
  return [...bySeller].map(([sellerId, own]) => {
    const amounts = own.map(sale => ({
      amount: Math.round(Number(sale.totalValue ?? 0) * 100), rate: getReportedCommissionRate(sale, commissionPercent),
    }));
    const commissions = allocateCommissionCents(amounts);
    const earned = commissions.reduce((sum, value) => sum + value, 0);
    return { sellerId, name: own[0].user.name, earned, adjustments: 0, total: earned, refunds: [],
      lines: own.map((sale, index) => describeSale(sale, amounts[index].amount, amounts[index].rate, commissions[index])) };
  });
}

function describeSale(sale: MonthlyMovementWithRelations, amount: number, rate: number | undefined, commission: number): CommissionLine {
  return { date: sale.createdAt, code: sale.code, saleGroup: sale.saleGroupCode ?? sale.code,
    reference: sale.product.reference, description: sale.product.description, quantity: sale.quantity,
    cityHall: sale.isCityHallSale, amount, rate, commission };
}

/** With a seller id, the document holds that person's sales only. */
export function buildCommissionPdf(details: CommissionDetails, branchName: string, generatedAt: Date, sellerId?: string): Promise<Buffer> {
  const statements = sellerId ? details.statements.filter(statement => statement.sellerId === sellerId) : details.statements;
  if (!statements.length) throw new Error('No commission details to print.');
  const document = new ReportDocument({
    title: sellerId ? 'Suas vendas e comissão' : 'Vendas das comissões',
    branch: branchName,
    timestamp: `Gerado em ${pdfDateTime(generatedAt)}`,
    subtitle: [sellerId ? statements[0].name : '', pdfPeriod(details.period), details.closed ? 'Mês fechado' : 'Prévia'].filter(Boolean).join(' · '),
  });
  return document.build(report => {
    const total = (value: (statement: CommissionStatement) => number) => statements.reduce((sum, statement) => sum + value(statement), 0);
    const adjustments = total(statement => statement.adjustments);
    report.metrics([
      { label: 'Comissão total', value: money(total(statement => statement.total)), color: pdfColors.teal },
      { label: 'Total vendido', value: money(total(soldBy)) },
      { label: 'Vendas', value: pdfNumber(total(salesOf)) },
      ...(adjustments ? [{ label: 'Estornos', value: money(adjustments), color: pdfColors.alert }] : []),
    ]);
    report.text(detail('Taxas: 2% na venda normal. 1% na venda com desconto e em baterias, câmaras e protetores. 0% em nota de prefeitura.'));
    if (!details.closed) report.text(detail('Prévia: o mês ainda não foi fechado. Estornos entram no fechamento.'));
    if (!sellerId) drawSummary(report, statements);
    for (const statement of statements) drawStatement(report, statement);
  });
}

function drawSummary(report: ReportDocument, statements: CommissionStatement[]): void {
  const columns: PdfColumn<CommissionStatement>[] = [
    { title: 'Vendedor', fraction: .30, cell: row => [bold(row.name)] },
    { title: 'Vendas', fraction: .11, align: 'right', cell: row => pdfNumber(salesOf(row)) },
    { title: 'Total vendido', fraction: .20, align: 'right', cell: row => money(soldBy(row)) },
    { title: 'Estornos', fraction: .17, align: 'right', cell: row => money(row.adjustments) },
    { title: 'Comissão', fraction: .22, align: 'right', cell: row => [bold(money(row.total))] },
  ];
  report.table(statements, columns, { title: 'Resumo por vendedor' });
}

function drawStatement(report: ReportDocument, statement: CommissionStatement): void {
  const banner = {
    left: [{ text: statement.name, size: 13, bold: true, color: pdfColors.teal },
      detail(`${pdfNumber(salesOf(statement))} ${salesOf(statement) === 1 ? 'venda' : 'vendas'} · ${money(soldBy(statement))}`)],
    right: [{ text: money(statement.total), size: 13, bold: true }, detail(statement.adjustments
      ? `${money(statement.earned)} das vendas, ${money(statement.adjustments)} de estornos` : 'Comissão')],
  };
  const lines: PdfColumn<CommissionLine>[] = [
    { title: 'Data / Venda', fraction: .19, cell: row => [bold(`${pdfDate(row.date)} ${pdfTime(row.date)}`), detail(row.code)] },
    { title: 'Produto', fraction: .37, cell: row => [bold(row.reference), { text: row.description },
      ...(row.cityHall ? [detail('Nota de prefeitura')] : [])] },
    { title: 'Qtd.', fraction: .08, align: 'right', cell: row => pdfNumber(row.quantity) },
    { title: 'Valor', fraction: .15, align: 'right', cell: row => money(row.amount) },
    { title: 'Taxa', fraction: .07, align: 'right', cell: row => pdfPercent(row.rate === undefined ? null : row.rate / 100) },
    { title: 'Comissão', fraction: .14, align: 'right', cell: row => [bold(money(row.commission))] },
  ];
  report.table(statement.lines, lines, { banner });
  const refunds: PdfColumn<CommissionRefund>[] = [
    { title: 'Estorno em', fraction: .15, cell: row => [bold(pdfDate(row.date))] },
    { title: 'Produto', fraction: .39, cell: row => [bold(row.reference), { text: row.description }] },
    { title: 'Venda', fraction: .17, cell: row => [{ text: pdfDate(row.saleDate) }, detail(row.saleCode)] },
    { title: 'Devolvido', fraction: .15, align: 'right', cell: row => money(row.refunded) },
    { title: 'Comissão', fraction: .14, align: 'right', cell: row => [bold(money(row.commission), pdfColors.alert)] },
  ];
  report.table(statement.refunds, refunds, { title: `Estornos de ${statement.name}` });
}
