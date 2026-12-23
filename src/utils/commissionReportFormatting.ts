import { formatCurrency } from './formatCurrency.js';

export const REPORT_DIVIDER = '──────────────';

interface CommissionAmounts {
  onePercent: number;
  twoPercent: number;
  otherRates: number;
  adjustments: number;
  total: number;
}

interface CommissionReportSeller extends CommissionAmounts {
  name: string;
}

function commissionValue(cents: number): string {
  return `${cents < 0 ? '-' : ''}${formatCurrency(Math.abs(cents) / 100)}`;
}

function formatAmounts(amounts: CommissionAmounts, showRates: boolean): string[] {
  const lines: string[] = [];
  if (showRates) {
    if (amounts.twoPercent) lines.push(`Comissão de 2%: ${commissionValue(amounts.twoPercent)}`);
    if (amounts.onePercent) lines.push(`Comissão de 1%: ${commissionValue(amounts.onePercent)}`);
    if (amounts.otherRates) lines.push(`Comissão de outras taxas: ${commissionValue(amounts.otherRates)}`);
  }
  if (amounts.adjustments) lines.push(`Ajustes de estorno: ${commissionValue(amounts.adjustments)}`);
  if (showRates) {
    const rounding = amounts.total - amounts.onePercent - amounts.twoPercent - amounts.otherRates - amounts.adjustments;
    if (rounding) lines.push(`Ajuste de arredondamento: ${commissionValue(rounding)}`);
  }
  lines.push(`💰 Comissão total: *${commissionValue(amounts.total)}*`);
  return lines;
}

export function formatIndividualCommission(heading: string, seller: CommissionReportSeller, showRates: boolean): string {
  return [heading, '', `*${seller.name}*`, ...formatAmounts(seller, showRates)].join('\n');
}

export function formatCommissionSummary(heading: string, sellers: CommissionReportSeller[], showRates = true): string {
  if (sellers.length === 0) return `${heading}\n\nNenhum funcionário registrou comissão no período.`;

  const totals = sellers.reduce((sum, seller) => ({
    onePercent: sum.onePercent + seller.onePercent,
    twoPercent: sum.twoPercent + seller.twoPercent,
    otherRates: sum.otherRates + seller.otherRates,
    adjustments: sum.adjustments + seller.adjustments,
    total: sum.total + seller.total,
  }), { onePercent: 0, twoPercent: 0, otherRates: 0, adjustments: 0, total: 0 });

  return [heading,
    ...sellers.flatMap((seller, index) => ['', `${index + 1}. *${seller.name}*`, ...formatAmounts(seller, showRates)]),
    '', REPORT_DIVIDER, '👥 *TOTAL DA EQUIPE*', ...formatAmounts(totals, showRates),
  ].join('\n');
}
