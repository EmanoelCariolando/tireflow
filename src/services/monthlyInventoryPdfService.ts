import { BatteryBrand, ProductCategory, type Product } from '@prisma/client';
import type { MonthlyReportFormatInput } from './monthlyReportService.js';
import { pdfColors, ReportDocument, type PdfColumn, type PdfText } from './pdf/reportDocument.js';
import { pdfDate, pdfDateTime, pdfMoney, pdfNumber, pdfPercent, pdfPeriod, pdfTime, unavailable } from './pdf/reportFormat.js';
import type { MonthlyPdfData, PdfMovement } from './pdf/monthlyPdfData.js';

export type MonthlyInventoryProduct = Pick<Product, 'id' | 'reference' | 'description' | 'stock' | 'stockLocation'>
  & Partial<Pick<Product, 'category' | 'batteryBrand'>>;

export interface MonthlyInventoryPdfInput {
  report: Pick<MonthlyReportFormatInput, 'period' | 'bestSellers' | 'zeroStockProducts' | 'showStockLocations'>
    & Partial<Pick<MonthlyReportFormatInput, 'totalRevenue' | 'unitsSold'>>;
  details?: MonthlyPdfData;
  mode?: 'stock' | 'monthly';
  products: MonthlyInventoryProduct[];
  branchName: string;
  generatedAt: Date;
}

type ZeroStockRow = MonthlyReportFormatInput['zeroStockProducts'][number];
type BestSeller = MonthlyReportFormatInput['bestSellers'][number];
const order = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });
const bold = (text: string, color?: string): PdfText => ({ text, bold: true, color });
const detail = (text: string): PdfText => ({ text, size: 8.5, color: pdfColors.muted });

export function buildMonthlyInventoryPdf(input: MonthlyInventoryPdfInput): Promise<Buffer> {
  const stock = input.mode === 'stock';
  const document = new ReportDocument({
    title: stock ? 'Backup diário de estoque' : 'Relatório mensal',
    branch: input.branchName,
    timestamp: `${stock ? 'Posição em' : 'Gerado em'} ${pdfDateTime(input.generatedAt)}`,
    subtitle: stock
      ? `${pdfNumber(input.products.length)} registros · ${pdfNumber(input.products.reduce((sum, product) => sum + product.stock, 0))} unidades`
      : pdfPeriod(input.report.period),
  });
  return document.build(report => stock ? drawStock(report, input.products) : drawMonthly(report, input));
}

export function getMonthlyInventoryPdfFileName(periodKey: string): string {
  return `relatorio-mensal-${periodKey}.pdf`;
}

function drawStock(document: ReportDocument, products: MonthlyInventoryProduct[]): void {
  if (!products.length) {
    document.text(detail('Nenhum pneu ativo com saldo positivo.'));
    return;
  }
  const groups = new Map<string, MonthlyInventoryProduct[]>();
  const sorted = products.map(product => ({ product, category: categoryLabel(product), rim: stockRim(product) }))
    .sort((left, right) => order.compare(left.category, right.category) || (left.rim ?? Infinity) - (right.rim ?? Infinity)
      || order.compare(left.product.reference, right.product.reference) || order.compare(left.product.description, right.product.description));
  for (const { product, category, rim } of sorted) {
    const title = rim === null ? category || 'Outras medidas' : `${category ? `${category} · ` : ''}Aro ${pdfNumber(rim)}`;
    const group = groups.get(title) ?? [];
    group.push(product);
    groups.set(title, group);
  }
  const columns: PdfColumn<MonthlyInventoryProduct>[] = [
    { title: 'Referência', fraction: .25, cell: row => [bold(row.reference)] },
    { title: 'Descrição', fraction: .64, cell: row => row.description },
    { title: 'Saldo', fraction: .11, align: 'right', cell: row => [bold(pdfNumber(row.stock))] },
  ];
  for (const [title, rows] of groups) document.table(rows, columns, {
    banner: { left: [bold(title)], right: [] }, shareHeader: true,
  });
}

function drawMonthly(document: ReportDocument, { report, details }: MonthlyInventoryPdfInput): void {
  const continued = report.zeroStockProducts.filter(row => row.endedAtZero).length;
  document.metrics([
    { label: 'Faturamento', value: pdfMoney(report.totalRevenue), color: pdfColors.teal },
    { label: 'Unidades vendidas', value: pdfNumber(report.unitsSold) },
    { label: 'Comissão total', value: pdfMoney(details?.commission) },
    { label: 'Continuam zerados', value: pdfNumber(continued), color: continued > 0 ? pdfColors.alert : undefined },
  ]);

  if (details?.payments.length) {
    const revenue = report.totalRevenue ?? 0;
    document.bars('Faturamento por forma de pagamento', details.payments.map(({ label, total }) => ({
      label, value: pdfMoney(total), percent: pdfPercent(revenue > 0 ? total / revenue : null),
      fraction: revenue > 0 ? total / revenue : 0,
    })), 'Valores registrados nas vendas, descontados os estornos do período.');
  } else {
    document.sectionNote('Faturamento por forma de pagamento', 'Nenhum valor de venda ou estorno registrado.');
  }

  if (report.bestSellers.length) {
    const columns: PdfColumn<BestSeller>[] = [
      { title: 'Produto', fraction: .64, cell: row => [bold(row.reference), detail(row.description)] },
      { title: 'Un. vendidas', fraction: .15, align: 'right', cell: row => [bold(pdfNumber(row.quantity))] },
      { title: 'Faturamento', fraction: .21, align: 'right', cell: row => [bold(pdfMoney(row.totalValue))] },
    ];
    document.table(report.bestSellers, columns, { title: 'Produtos mais vendidos' });
  } else {
    document.sectionNote('Produtos mais vendidos', 'Nenhum produto vendido no período.');
  }
  drawRestocking(document, report, continued);

  if (details) {
    const summary = [`${pdfNumber(details.saleRecords)} registros de venda`, `${pdfNumber(details.openPending)} pendências abertas no fim do período`,
      `${pdfNumber(report.zeroStockProducts.length)} produtos zeraram`];
    const replenished = report.zeroStockProducts.length - continued;
    if (replenished) summary.push(`${pdfNumber(replenished)} repostos`);
    document.text(detail(`\n${summary.join(' · ')}`));
    if (details.commissionAdjustments) {
      document.text(detail(`A comissão total inclui ${pdfMoney(details.commissionAdjustments)} em ajustes do fechamento. As comissões diárias correspondem às vendas de cada dia.`));
    }
    if (details.emptyDays.length) {
      const dates = details.emptyDays.map(pdfDate);
      document.text(detail(`Dias sem movimentação · ${dates.join(', ')}`));
    }
  }
  drawHistory(document, details);
}

function drawRestocking(document: ReportDocument, report: MonthlyInventoryPdfInput['report'], continued: number): void {
  const rows = [...report.zeroStockProducts].sort((a, b) => Number(b.endedAtZero) - Number(a.endedAtZero)
    || a.zeroedAt.getTime() - b.zeroedAt.getTime());
  if (!rows.length) {
    document.sectionNote('Atenção à reposição', 'Nenhum produto zerou no período.');
    return;
  }
  const mixed = continued > 0 && continued < rows.length;
  const columns: PdfColumn<ZeroStockRow>[] = [
    { title: 'Produto', fraction: mixed ? .50 : .69, cell: row => [bold(row.reference), detail(row.description),
      ...(report.showStockLocations && row.stockLocation ? [detail(row.stockLocation)] : [])] },
    { title: 'Un. vendidas', fraction: .15, align: 'right', cell: row => [bold(pdfNumber(row.soldQuantity))] },
    { title: 'Zerou em', fraction: .16, align: 'right', cell: row => [{ text: pdfDate(row.zeroedAt), color: row.endedAtZero ? pdfColors.alert : undefined }] },
  ];
  if (mixed) columns.push({ title: 'No fim do período', fraction: .19, cell: row => row.endedAtZero
    ? [bold('Zerado', pdfColors.alert)] : [detail(row.replenishedAt ? `Reposto em ${pdfDate(row.replenishedAt)}` : 'Reposto')] });
  const note = mixed ? undefined : continued ? { text: 'Todos os produtos desta lista continuavam zerados no fim do período.', size: 8.5, color: pdfColors.alert }
    : detail('Todos os produtos desta lista foram repostos até o fim do período.');
  document.table(rows, columns, { title: 'Atenção à reposição', note });
}

function drawHistory(document: ReportDocument, details: MonthlyPdfData | undefined): void {
  if (!details?.days.length) {
    document.sectionNote('Histórico de movimentações', 'Nenhuma movimentação no período.');
    return;
  }
  const columns: PdfColumn<PdfMovement>[] = [
    { title: 'Hora / Responsável', fraction: .19, cell: row => [bold(pdfTime(row.date)), detail(row.employee)] },
    { title: 'Produto', fraction: .39, cell: row => [bold(row.reference), { text: row.description },
      ...(row.event ? [{ text: row.event, size: 8.5, bold: true, color: pdfColors.teal }] : []), ...(row.detail ? [detail(row.detail)] : [])] },
    { title: 'Qtd.', fraction: .07, align: 'right', cell: row => [bold(pdfNumber(row.quantity))] },
    { title: 'Valor / Pagamento', fraction: .22, align: 'right', cell: row => [bold(pdfMoney(row.value)),
      ...(row.payment ? [detail(row.payment)] : []), ...(row.commission !== undefined ? [detail(`Comissão ${pdfMoney(row.commission)}`)] : [])] },
    { title: 'Estoque', fraction: .13, align: 'right', cell: row => {
      if (row.previousStock === null || row.newStock === null) return unavailable;
      const zero = row.previousStock > 0 && row.newStock === 0;
      const balance = `${pdfNumber(row.previousStock)} → ${pdfNumber(row.newStock)}`;
      return zero ? [bold(balance, pdfColors.alert), { text: 'Zerado', size: 8.5, color: pdfColors.alert }] : [detail(balance)];
    } },
  ];
  details.days.forEach(day => document.table(day.movements, columns, {
    title: 'Histórico de movimentações', shareHeader: true,
    keepTogether: true,
    banner: {
      left: [{ text: pdfDate(day.date), size: 14, bold: true, color: pdfColors.teal },
        detail(`${pdfNumber(day.saleRecords)} ${day.saleRecords === 1 ? 'registro de venda' : 'registros de venda'} · ${pdfNumber(day.unitsSold)} ${day.unitsSold === 1 ? 'unidade vendida' : 'unidades vendidas'}`)],
      right: [{ text: pdfMoney(day.revenue), size: 14, bold: true }, detail(`Comissão ${pdfMoney(day.commission)}`)],
    },
  }));
}

function categoryLabel(product: MonthlyInventoryProduct): string {
  switch (product.category) {
    case ProductCategory.MOTORCYCLE_TIRE: return 'Pneus de moto';
    case ProductCategory.BATTERY: return product.batteryBrand ? `Baterias · ${product.batteryBrand === BatteryBrand.ZETTA ? 'Zetta' : 'Moura'}` : 'Baterias';
    case ProductCategory.INNER_TUBE: return 'Câmaras de ar';
    case ProductCategory.MOTORCYCLE_INNER_TUBE: return 'Câmaras de ar de moto';
    case ProductCategory.RETREADED_TIRE: return 'Pneus cobertos';
    case ProductCategory.MOTORCYCLE_RETREADED_TIRE: return 'Pneus cobertos de moto';
    case ProductCategory.TIRE_FLAP: return 'Protetores';
    default: return '';
  }
}

function stockRim(product: MonthlyInventoryProduct): number | null {
  if (product.category && product.category !== ProductCategory.TIRE && product.category !== ProductCategory.MOTORCYCLE_TIRE) return null;
  return getTireRim(product.reference) ?? getTireRim(product.description);
}

export function getTireRim(reference: string): number | null {
  const normalized = reference.trim().toUpperCase().replace(/,/g, '.');
  const patterns = [/R\s*(\d+(?:\.\d+)?)/g, /-\s*(\d+(?:\.\d+)?)(?=[A-Z]?(?:\s|$))/g,
    /\/\s*(\d+(?:\.\d+)?)/g, /(\d+(?:\.\d+)?)\s*X\s*\d/g];
  for (const pattern of patterns) {
    const value = Number([...normalized.matchAll(pattern)].at(-1)?.[1]);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return null;
}
