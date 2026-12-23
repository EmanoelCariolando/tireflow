import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { MovementType, Prisma, ProductCategory } from '@prisma/client';
import type { ReportPendingSale } from '../src/repositories/pendingSaleReportRepository.js';
import {
  formatCommissionReport,
  formatMonthlyReport,
  getCommissionPeriod,
  getPreviousMonthPeriod,
  summarizeCommissionReport,
  summarizeMonthlyReport,
  type MonthlyMovementWithRelations,
} from '../src/services/monthlyReportService.js';
import {
  isCommissionReportDue,
  isMonthlyReportDue,
} from '../src/services/monthlyReportScheduler.js';
import {
  buildMonthlyInventoryPdf,
  getTireRim,
} from '../src/services/monthlyInventoryPdfService.js';
import { buildMonthlyPdfData } from '../src/services/pdf/monthlyPdfData.js';
import { pdfPages } from './pdfText.js';

const joao = {
  id: 'user-joao',
  name: 'João',
  phone: '5583999990001',
  role: 'USER',
  isActive: true,
  createdAt: new Date(2026, 0, 1),
  updatedAt: new Date(2026, 0, 1),
};
const maria = { ...joao, id: 'user-maria', name: 'Maria', phone: '5583999990002' };
const productOne = {
  id: 'product-one',
  reference: '175/70 R14',
  description: 'DYNAMO 82T',
  imagePath: null,
  stockLocation: 'W3',
  stock: 0,
  minStock: 0,
  cashPrice: new Prisma.Decimal(300),
  creditPrice: new Prisma.Decimal(320),
  isActive: true,
  createdAt: new Date(2026, 0, 1),
  updatedAt: new Date(2026, 0, 1),
};
const productTwo = {
  ...productOne,
  id: 'product-two',
  reference: '185/65 R15',
  description: 'ONYX NY806',
  stockLocation: 'CG',
  stock: 5,
};

function movement(
  id: string,
  createdAt: Date,
  overrides: Partial<MonthlyMovementWithRelations> = {}
): MonthlyMovementWithRelations {
  const product = overrides.product ?? productOne;
  const user = overrides.user ?? joao;
  return {
    id,
    code: `MOV-${id}`,
    saleGroupCode: null,
    type: MovementType.SALE,
    productId: product.id,
    userId: user.id,
    quantity: null,
    previousStock: null,
    newStock: null,
    unitPrice: null,
    totalValue: null,
    paymentMethod: null,
    paymentDetails: null,
    invoiceName: null,
    commissionPercent: null,
    isCityHallSale: false,
    observation: null,
    supplier: null,
    reason: null,
    createdAt,
    product,
    user,
    ...overrides,
  };
}

test('daily history includes empty days, chronological movements and exclusive period boundaries', () => {
  const period = { start: new Date(2026, 8, 1), end: new Date(2026, 8, 4), key: 'test' };
  const records = [
    movement('price', new Date(2026, 8, 1, 12), {
      type: MovementType.PRICE_CHANGE,
      observation: JSON.stringify({ oldCashPrice: 100, newCashPrice: 110, oldCreditPrice: 120, newCreditPrice: 130 }),
    }),
    movement('entry', new Date(2026, 8, 1, 10), { type: MovementType.ENTRY, quantity: 4, user: maria }),
    movement('sale', new Date(2026, 8, 1), { quantity: 2 }),
    movement('adjustment', new Date(2026, 8, 3, 23, 59), { type: MovementType.ADJUSTMENT, previousStock: 4, newStock: 3 }),
    movement('before', new Date(2026, 7, 31, 23, 59)),
    movement('after', period.end),
  ];
  const options = { period, pendingSales: [], refunds: [], openPending: 0, commissionPercent: 2, showCommissions: false };
  const history = buildMonthlyPdfData({ ...options, movements: records });
  assert.equal(history.days.length, 2);
  assert.equal(history.emptyDays[0].getDate(), 2);
  assert.equal(history.days[0].movements.length, 3);
  assert.equal(history.saleRecords, 1);
  const [sale, entry, price] = history.days[0].movements;
  assert.deepEqual([sale.employee, sale.reference, sale.quantity, sale.date.getHours()], ['João', '175/70 R14', 2, 0]);
  assert.deepEqual([entry.employee, entry.event, entry.quantity], ['Maria', 'Entrada', 4]);
  assert.match(price.detail ?? '', /100,00 → R\$\s*110,00\nA prazo R\$\s*120,00 → R\$\s*130,00/);
  assert.deepEqual([history.days[1].movements[0].previousStock, history.days[1].movements[0].newStock], [4, 3]);
  assert.equal(records[0].id, 'price');
  for (const observation of [null, 'invalid JSON', '{}', 'null']) {
    const legacy = buildMonthlyPdfData({ ...options, movements: [movement('legacy', period.start, {
      type: MovementType.PRICE_CHANGE, observation,
    })] });
    assert.equal(legacy.days[0].movements[0].detail, undefined);
  }
  assert.equal(buildMonthlyPdfData({ ...options, period: getPreviousMonthPeriod(new Date(2028, 2, 1)), movements: [] }).emptyDays.length, 29);
});

test('pending history tracks opening, zero stock, later sale and return on the actual days', () => {
  const period = { start: new Date(2026, 8, 1), end: new Date(2026, 8, 6), key: 'test' };
  const pending: ReportPendingSale = {
    code: '#PD-000001', createdAt: new Date(2026, 8, 1, 9), resolvedAt: new Date(2026, 8, 4, 10),
    status: 'SOLD', completedSaleGroupCode: '#V-000001', createdBy: { name: 'Laudemy' }, assignedTo: { name: 'Manel' },
    items: [{ productId: productOne.id, reference: productOne.reference, description: productOne.description,
      quantity: 2, previousStock: 2, reservedStock: 0, product: { stockLocation: null, category: 'TIRE' } }],
  };
  const sale = movement('closing', pending.resolvedAt!, { saleGroupCode: pending.completedSaleGroupCode,
    quantity: 2, previousStock: 2, newStock: 0, totalValue: new Prisma.Decimal(600), paymentMethod: 'PIX' });
  const refill = movement('refill', new Date(2026, 8, 2, 8), {
    type: MovementType.ENTRY, quantity: 5, previousStock: 0, newStock: 5, supplier: 'Fornecedor teste', invoiceNumber: '123',
  });
  const options = { period, pendingSales: [pending], refunds: [], openPending: 0, commissionPercent: 2, showCommissions: true };
  const history = buildMonthlyPdfData({ ...options, movements: [sale, refill] });
  const [opening, replenishment, completed] = history.days.map(day => day.movements[0]);
  assert.deepEqual([opening.employee, opening.event, opening.newStock, opening.commission], ['Laudemy', 'Reserva', 0, undefined]);
  assert.match(opening.detail ?? '', /Manel/);
  assert.deepEqual([replenishment.event, replenishment.detail], ['Reposição', 'Fornecedor teste · Nota 123']);
  assert.equal(completed.employee, 'João');
  assert.equal(completed.event, 'Pendência concluída');
  assert.match(completed.detail ?? '', /01\/09\/2026/);
  assert.doesNotMatch(JSON.stringify(history), /#PD-/);
  assert.deepEqual([completed.value, completed.payment, completed.previousStock, completed.newStock], [600, 'PIX', null, null]);
  assert.deepEqual(history.emptyDays.map(date => date.getDate()), [3, 5]);
  assert.equal(history.commission, 12);
  const summary = summarizeMonthlyReport(period, [sale, refill], [], 2, false, [pending]);
  assert.equal(summary.saleCount, 1);
  assert.equal(summary.totalRevenue, 600);
  assert.equal(summary.zeroStockProducts.length, 1);
  assert.equal(summary.zeroStockProducts[0].zeroedAt.getTime(), pending.createdAt.getTime());
  assert.equal(summary.zeroStockProducts[0].endedAtZero, false);

  const closingPeriod = { ...period, start: new Date(2026, 8, 4) };
  const closingHistory = buildMonthlyPdfData({ ...options, period: closingPeriod, movements: [sale] });
  assert.equal(closingHistory.days[0].movements.length, 1);
  assert.match(closingHistory.days[0].movements[0].detail ?? '', /Reserva de 01\/09\/2026/);
  assert.equal(summarizeMonthlyReport(closingPeriod, [sale], [], 2, false, [pending]).zeroStockProducts.length, 0);
  const returned = { ...pending, status: 'RETURNED' as const, completedSaleGroupCode: null };
  const returnMovement = movement('returned', pending.resolvedAt!, { type: MovementType.ADJUSTMENT,
    quantity: 2, previousStock: 0, newStock: 2, observation: 'Retorno da pendência #PD-000001',
    reason: 'Produto não vendido e devolvido ao estoque' });
  const returns = buildMonthlyPdfData({ ...options, movements: [returnMovement], pendingSales: [returned] });
  assert.equal(returns.days[1].movements.length, 1);
  const returnedRow = returns.days[1].movements[0];
  assert.deepEqual([returnedRow.employee, returnedRow.event, returnedRow.newStock], ['João', 'Pendência encerrada sem venda', 2]);
  assert.doesNotMatch(JSON.stringify(returns), /#PD-/);
  const openingOnly = buildMonthlyPdfData({ ...options, period: { ...period, end: new Date(2026, 8, 2) }, movements: [] });
  assert.equal(openingOnly.days[0].movements.length, 1);
  assert.equal(openingOnly.days[0].movements[0].event, 'Reserva');
});

test('monthly PDF paginates complete daily history and keeps it out of current stock PDF', async () => {
  const period = { start: new Date(2026, 8, 1), end: new Date(2026, 8, 3), key: 'test' };
  const records = Array.from({ length: 180 }, (_, index) => movement(String(index), new Date(2026, 8, 1, 9, index), {
    quantity: 1,
    product: { ...productOne, description: `REGISTRO${String(index).padStart(3, '0')} ${'Descricao longa '.repeat(index === 90 ? 500 : 5)}` },
  }));
  const report = summarizeMonthlyReport(period, records, [], 2, false);
  const details = buildMonthlyPdfData({ period, movements: records, pendingSales: [], refunds: [], openPending: 0,
    commissionPercent: 2, showCommissions: false });
  const input = { report, details, products: [], branchName: 'TESTE', generatedAt: period.end };
  const pdf = await buildMonthlyInventoryPdf(input);
  const pages = pdfPages(pdf);
  const text = pages.map(page => page.text).join('\n');
  assert.match(text, /Histórico de movimentações/);
  assert.match(text, /Produtos mais vendidos/);
  assert.match(text, /Dias sem movimentação · 02\/09/);
  for (let index = 0; index < 180; index++) {
    assert.ok(text.includes(`REGISTRO${String(index).padStart(3, '0')}`));
  }
  assert.ok(pages.length > 5 && pages.length < 35, `Unexpected page count: ${pages.length}`);
  assert.ok(pages.every(({ text }, index) => text.includes(`Página ${index + 1} de ${pages.length}`) && text.length > 80));
  for (const page of pages.filter(page => page.text.includes('REGISTRO'))) {
    assert.match(page.text, /Hora \/ Responsável/);
    assert.ok(page.lines.every(({ x, y }) => x >= 32 && x <= 562 && y > 9 && y < 823));
  }
  assert.ok(pdf.length < 500_000);
  const stock = pdfPages(await buildMonthlyInventoryPdf({ ...input, mode: 'stock' })).map(page => page.text).join('\n');
  assert.doesNotMatch(stock, /Histórico de movimentações|REGISTRO/);
  assert.match(stock, /Backup diário de estoque/);
});

test('stock backup keeps all rows, repeats column headings and never splits normal product descriptions', async () => {
  const period = getPreviousMonthPeriod(new Date(2026, 11, 1, 8));
  const report = { period, bestSellers: [], zeroStockProducts: [], showStockLocations: true };
  const products = Array.from({ length: 190 }, (_, index) => ({ id: String(index), reference: `${80 + index}/90-${index < 95 ? 14 : 17}`,
    description: `REG${String(index).padStart(3, '0')} ${'Descrição de teste com acentuação e traços. '.repeat(6)}FIM${String(index).padStart(3, '0')}`,
    stock: index + 1, stockLocation: 'W3', category: ProductCategory.MOTORCYCLE_TIRE }));
  const input = { report, products, branchName: 'UNIDADE ÁGUA BRANCA', generatedAt: new Date('2026-12-01T03:10:00Z'), mode: 'stock' as const };
  const pdf = await buildMonthlyInventoryPdf(input);
  const pages = pdfPages(pdf);
  assert.ok(pages.length > 5);
  const allText = pages.map(page => page.text).join('\n');
  assert.match(allText, /190 registros · 18\.145 unidades/);
  assert.match(allText, /UNIDADE ÁGUA BRANCA/);
  assert.match(allText, /01\/12\/2026 às 00:10/);
  assert.doesNotMatch(allText, /W3|Diferença|Contado/);
  assert.match(pdf.toString('latin1'), /\/FontFile2/);
  for (const [index, page] of pages.entries()) {
    assert.equal((page.text.match(/Referência\nDescrição\nSaldo/g) ?? []).length, 1);
    assert.match(page.text, /Pneus de moto · Aro (14|17)/);
    assert.ok(page.text.includes(`Página ${index + 1} de ${pages.length}`));
    for (const match of page.text.matchAll(/REG(\d{3})/g)) assert.ok(page.text.includes(`FIM${match[1]}`));
  }
  assert.equal((allText.match(/REG\d{3}/g) ?? []).length, 190);
  assert.equal((allText.match(/FIM\d{3}/g) ?? []).length, 190);
  const one = pdfPages(await buildMonthlyInventoryPdf({ ...input, products: products.slice(0, 1) }));
  assert.equal(one.length, 1);
  assert.match(one[0].text, /REG000/);
  const empty = pdfPages(await buildMonthlyInventoryPdf({ ...input, branchName: 'UNIDADE B', products: [] }));
  assert.equal(empty.length, 1);
  assert.match(empty[0].text, /UNIDADE B[\s\S]*0 registros · 0 unidades[\s\S]*Nenhum pneu ativo/);
});

test('counts grouped item movements as one sale while preserving units and revenue', () => {
  const period = getPreviousMonthPeriod(new Date(2026, 7, 1, 8, 0));
  const groupedSales = [
    movement('grouped-one', new Date(2026, 6, 5, 10, 0), {
      saleGroupCode: '#V-000100',
      quantity: 1,
      totalValue: new Prisma.Decimal(100),
      paymentMethod: 'PIX',
    }),
    movement('grouped-two', new Date(2026, 6, 5, 10, 0), {
      saleGroupCode: '#V-000100',
      product: productTwo,
      productId: productTwo.id,
      quantity: 1,
      totalValue: new Prisma.Decimal(250),
      paymentMethod: 'PIX',
    }),
  ];

  const summary = summarizeMonthlyReport(period, groupedSales, [], 2, true);
  assert.equal(summary.saleCount, 1);
  assert.equal(summary.movementCounts.sale, 1);
  assert.equal(summary.sellers[0]?.saleCount, 1);
  assert.equal(summary.unitsSold, 2);
  assert.equal(summary.totalRevenue, 350);
  assert.equal(summary.paymentTotals.PIX, 350);
});

test('PDF numbers preserve mixed payments and distinguish unavailable commission from a confirmed zero', () => {
  const period = getPreviousMonthPeriod(new Date(2026, 7, 1, 8));
  const movements = [
    movement('no-value', new Date(2026, 6, 4, 11), { quantity: 1, paymentMethod: 'PIX', commissionPercent: new Prisma.Decimal(2) }),
    movement('mixed', new Date(2026, 6, 5, 10), { quantity: 2, totalValue: new Prisma.Decimal(1_234_567.89), paymentMethod: 'Misto',
      paymentDetails: '[{"method":"PIX","amount":100}]', commissionPercent: new Prisma.Decimal(1) }),
    movement('city-hall', new Date(2026, 6, 6, 10), { quantity: 1, totalValue: new Prisma.Decimal(100), paymentMethod: 'Nota', isCityHallSale: true }),
  ];
  const data = buildMonthlyPdfData({ period, movements, pendingSales: [], refunds: [], openPending: 3, commissionPercent: 2, showCommissions: true });
  assert.deepEqual(data.payments, [{ label: 'Misto', total: 1_234_567.89 }, { label: 'Nota', total: 100 }]);
  assert.equal(data.commission, null);
  assert.equal(data.days[0].commission, null);
  assert.equal(data.days[1].commission, 12345.68);
  assert.equal(data.days[2].commission, 0);
  assert.equal(data.openPending, 3);
});

test('sends only the financial summary in text and moves inventory details to a PDF', async () => {
  const period = getPreviousMonthPeriod(new Date(2026, 7, 1, 8, 0));
  const movements = [
    movement('sale-one', new Date(2026, 6, 5, 10, 0), {
      quantity: 2,
      previousStock: 2,
      newStock: 0,
      unitPrice: new Prisma.Decimal(300),
      totalValue: new Prisma.Decimal(600),
      paymentMethod: 'PIX',
    }),
    movement('sale-two', new Date(2026, 6, 10, 10, 0), {
      product: productTwo,
      user: maria,
      productId: productTwo.id,
      userId: maria.id,
      quantity: 1,
      previousStock: 1,
      newStock: 0,
      unitPrice: new Prisma.Decimal(300),
      totalValue: new Prisma.Decimal(300),
      paymentMethod: 'Misto',
      paymentDetails: JSON.stringify([
        { method: 'PIX', amount: 100 },
        { method: 'Dinheiro', amount: 200 },
      ]),
    }),
    movement('entry-two', new Date(2026, 6, 15, 10, 0), {
      type: MovementType.ENTRY,
      product: productTwo,
      productId: productTwo.id,
      quantity: 5,
      previousStock: 0,
      newStock: 5,
    }),
    movement('price-one', new Date(2026, 6, 20, 10, 0), {
      type: MovementType.PRICE_CHANGE,
      totalValue: new Prisma.Decimal(320),
    }),
  ];
  const previousMovements = [
    movement('previous-sale', new Date(2026, 5, 10, 10, 0), {
      quantity: 1,
      totalValue: new Prisma.Decimal(500),
      paymentMethod: 'Dinheiro',
    }),
  ];

  const summary = summarizeMonthlyReport(period, movements, previousMovements, 2, true);

  assert.equal(summary.totalRevenue, 900);
  assert.equal(summary.saleCount, 2);
  assert.equal(summary.unitsSold, 3);
  assert.deepEqual(summary.paymentTotals, {
    Dinheiro: 200,
    PIX: 700,
    Cartão: 0,
    Nota: 0,
  });
  assert.deepEqual(
    summary.sellers.map((seller) => [seller.name, seller.totalValue, seller.commission]),
    [
      ['João', 600, 12],
      ['Maria', 300, 6],
    ]
  );
  assert.equal(summary.bestSellers[0]?.reference, '175/70 R14');
  assert.equal(summary.zeroStockProducts.length, 2);
  assert.equal(
    summary.zeroStockProducts.find((product) => product.reference === '175/70 R14')?.endedAtZero,
    true
  );
  assert.equal(
    summary.zeroStockProducts.find((product) => product.reference === '185/65 R15')?.endedAtZero,
    false
  );

  const reports = formatMonthlyReport(summary);
  assert.equal(reports.length, 1);
  assert.match(reports[0]!, /FATURAMENTO MENSAL — JULHO\/2026/);
  assert.match(reports[0]!, /Faturamento: \*R\$900,00\*/);
  assert.match(reports[0]!, /Dinheiro: \*R\$200,00\*/);
  assert.doesNotMatch(reports.join('\n'), /DESEMPENHO DA EQUIPE|Comissão|Comissões/);
  assert.doesNotMatch(reports.join('\n'), /João|Maria/);

  const inventoryProducts = Array.from({ length: 80 }, (_, index) => ({
    id: `inventory-${index}`,
    reference: `${175 + index}/70 R14`,
    description: `PNEU PARA CONFERÊNCIA ${index + 1}`,
    stock: index + 1,
    stockLocation: index % 2 === 0 ? 'PMAIS' : 'W3',
  }));
  const pdf = await buildMonthlyInventoryPdf({
    mode: 'stock',
    report: summary,
    products: inventoryProducts,
    branchName: 'ATC PNEUS MONTEIRO',
    generatedAt: new Date(2026, 7, 1, 8, 0),
  });
  const pdfSource = pdf.toString('latin1');
  assert.equal(pdf.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.match(pdfSource, /%%EOF/);
  const pageCount = (pdfSource.match(/\/Type \/Page\b/g) ?? []).length;
  const mediaBoxes = [...pdfSource.matchAll(/\/MediaBox \[([^\]]+)\]/g)].map(
    (match) => match[1]
  );
  assert.ok(pageCount >= 2);
  assert.ok(pageCount <= 10, `PDF should not contain overflow pages; received ${pageCount}`);
  assert.equal(mediaBoxes.length, pageCount);
  assert.ok(mediaBoxes.every((mediaBox) => mediaBox === '0 0 595.28 841.89'));
  assert.ok(pdf.length > 5_000 && pdf.length < 2_000_000);

  const overflowPdf = await buildMonthlyInventoryPdf({
    report: {
      ...summary,
      zeroStockProducts: Array.from({ length: 35 }, (_, index) => ({
        ...summary.zeroStockProducts[0]!,
        reference: `ZERADO-${index + 1}`,
        description: `PNEU ZERADO PARA PAGINAÇÃO ${index + 1}`,
      })),
    },
    products: inventoryProducts,
    branchName: 'ATC PNEUS MONTEIRO',
    generatedAt: new Date(2026, 7, 1, 8, 0),
  });
  const overflowSource = overflowPdf.toString('latin1');
  const overflowPageCount = (overflowSource.match(/\/Type \/Page\b/g) ?? []).length;
  assert.ok(overflowPageCount >= 2 && overflowPageCount <= 5);
});

test('identifies passenger, truck and agricultural tire rims for inventory grouping', () => {
  assert.equal(getTireRim('175/70 R14'), 14);
  assert.equal(getTireRim('295/80R22.5'), 22.5);
  assert.equal(getTireRim('8.3/24'), 24);
  assert.equal(getTireRim('10-16.5'), 16.5);
  assert.equal(getTireRim('80/100-14'), 14);
  assert.equal(getTireRim('RODA 17.5X6.00'), 17.5);
  assert.equal(getTireRim('RODA'), null);
});

test('excludes city hall invoices from commission without removing their revenue', () => {
  const period = getCommissionPeriod(new Date(2026, 7, 20, 8, 0));
  const sales = [
    movement('city-hall-note', new Date(2026, 6, 25, 10, 0), {
      quantity: 2,
      totalValue: new Prisma.Decimal(600),
      paymentMethod: 'Nota',
      invoiceName: 'Prefeitura de Congo',
      isCityHallSale: true,
    }),
    movement('customer-note', new Date(2026, 7, 10, 10, 0), {
      quantity: 1,
      totalValue: new Prisma.Decimal(400),
      paymentMethod: 'Nota',
      invoiceName: 'Cliente Teste',
      isCityHallSale: false,
    }),
  ];

  const summary = summarizeCommissionReport(period, sales, 2);

  assert.equal(summary.sellers[0]?.totalValue, 1000);
  assert.equal(summary.sellers[0]?.commissionBase, 400);
  assert.equal(summary.sellers[0]?.standardCommissionBase, 400);
  assert.equal(summary.sellers[0]?.discountedCommissionBase, 0);
  assert.equal(summary.sellers[0]?.cityHallSalesValue, 600);
  assert.equal(summary.sellers[0]?.standardCommission, 8);
  assert.equal(summary.sellers[0]?.discountedCommission, 0);
  assert.equal(summary.sellers[0]?.commission, 8);
  const report = formatCommissionReport(summary);
  assert.match(report, /Período: 01\/07\/2026 a 31\/07\/2026/);
  assert.match(report, /TOTAL DA EQUIPE\*\nComissão de 2%: R\$8,00\n💰/);
  assert.doesNotMatch(report, /Vendas:|Itens:|Prefeitura|\(base/);
  assert.match(report, /Comissão total: \*R\$8,00\*/);
});

test('pays 2 percent on regular sales and 1 percent on discounted sales', () => {
  const period = getCommissionPeriod(new Date(2026, 8, 20, 8, 0));
  const sales = [
    movement('regular-sale', new Date(2026, 7, 10, 10, 0), {
      quantity: 1,
      totalValue: new Prisma.Decimal(1_000),
      commissionPercent: new Prisma.Decimal(2),
    }),
    movement('discounted-sale', new Date(2026, 7, 11, 10, 0), {
      quantity: 1,
      totalValue: new Prisma.Decimal(500),
      commissionPercent: new Prisma.Decimal(1),
    }),
    movement('city-hall-sale', new Date(2026, 7, 12, 10, 0), {
      quantity: 1,
      totalValue: new Prisma.Decimal(200),
      commissionPercent: new Prisma.Decimal(0),
      isCityHallSale: true,
    }),
  ];

  const summary = summarizeCommissionReport(period, sales, 2);
  const seller = summary.sellers[0]!;

  assert.equal(seller.totalValue, 1_700);
  assert.equal(seller.standardCommissionBase, 1_000);
  assert.equal(seller.standardCommission, 20);
  assert.equal(seller.discountedCommissionBase, 500);
  assert.equal(seller.discountedCommission, 5);
  assert.equal(seller.cityHallSalesValue, 200);
  assert.equal(seller.commission, 25);

  const report = formatCommissionReport(summary);
  assert.match(report, /João\*\nComissão de 2%: R\$20,00\nComissão de 1%: R\$5,00\n💰 Comissão total: \*R\$25,00\*/);
  const withSecondSeller = summarizeCommissionReport(period, [...sales,
    movement('second-seller-sale', new Date(2026, 7, 12, 10, 0), {
      user: maria, totalValue: new Prisma.Decimal(100), commissionPercent: new Prisma.Decimal(1),
    }),
  ], 2);
  const teamReport = formatCommissionReport(withSecondSeller, true);
  assert.match(teamReport, /PRÉVIA DE COMISSÕES/);
  assert.match(teamReport, /TOTAL DA EQUIPE\*\nComissão de 2%: R\$20,00\nComissão de 1%: R\$6,00\n💰 Comissão total: \*R\$26,00\*/);
  assert.match(teamReport, /Maria\*\nComissão de 1%: R\$1,00\n💰 Comissão total: \*R\$1,00\*/);
  assert.ok(teamReport.indexOf('Maria') < teamReport.indexOf('TOTAL DA EQUIPE'));
});

test('shows a rounding difference without changing the commission total', () => {
  const period = getCommissionPeriod(new Date(2026, 8, 20, 8, 0));
  const sales = [
    movement('round-two', new Date(2026, 7, 10), { totalValue: new Prisma.Decimal(0.25), commissionPercent: new Prisma.Decimal(2) }),
    movement('round-one', new Date(2026, 7, 11), { totalValue: new Prisma.Decimal(0.50), commissionPercent: new Prisma.Decimal(1) }),
  ];
  const report = formatCommissionReport(summarizeCommissionReport(period, sales, 2));
  assert.match(report, /Comissão de 2%: R\$0,01\nComissão de 1%: R\$0,01\nAjuste de arredondamento: -R\$0,01\n💰 Comissão total: \*R\$0,01\*/);
});

test('applies 1 percent by category to historical sales and preserves zero commission', () => {
  const period = getCommissionPeriod(new Date(2026, 8, 20));
  const categories = [
    ProductCategory.BATTERY, ProductCategory.INNER_TUBE, ProductCategory.MOTORCYCLE_INNER_TUBE,
    ProductCategory.RETREADED_TIRE, ProductCategory.MOTORCYCLE_RETREADED_TIRE,
  ];
  const sales = categories.flatMap((category) => [null, new Prisma.Decimal(2)].map((rate) =>
    movement(`${category}-${rate}`, new Date(2026, 7, 10), {
      product: { ...productOne, category }, quantity: 1,
      totalValue: new Prisma.Decimal(100), commissionPercent: rate,
      saleGroupCode: 'mixed-category-sale',
    })
  ));
  sales.push(movement('new-tire', new Date(2026, 7, 10), {
    quantity: 1, totalValue: new Prisma.Decimal(200), saleGroupCode: 'mixed-category-sale',
  }));
  sales.push(movement('no-commission-battery', new Date(2026, 7, 11), {
    product: { ...productOne, category: ProductCategory.BATTERY }, quantity: 1,
    totalValue: new Prisma.Decimal(300), commissionPercent: new Prisma.Decimal(0),
  }));
  for (const summary of [
    summarizeCommissionReport(period, sales, 2),
    summarizeMonthlyReport(period, sales, [], 2, false),
  ]) {
    const seller = summary.sellers[0]!;
    assert.equal(seller.totalValue, 1500);
    assert.equal(seller.saleCount, 2);
    assert.equal(seller.standardCommissionBase, 600);
    assert.equal(seller.discountedCommissionBase, 600);
    assert.equal(seller.cityHallSalesValue, 300);
    assert.equal(seller.commission, 18);
  }
});

test('reports retreaded tires at 2 percent without discount and 1 percent with discount', () => {
  const period = getCommissionPeriod(new Date(2026, 8, 20));
  const sales = [ProductCategory.RETREADED_TIRE, ProductCategory.MOTORCYCLE_RETREADED_TIRE]
    .flatMap((category) => [2, 1, 0].map((rate) =>
      movement(`${category}-${rate}`, new Date(2026, 7, 10), {
        product: { ...productOne, category }, quantity: 1,
        totalValue: new Prisma.Decimal(rate === 1 ? 90 : 100),
        commissionPercent: new Prisma.Decimal(rate),
      })
    ));
  for (const summary of [
    summarizeCommissionReport(period, sales, 2),
    summarizeMonthlyReport(period, sales, [], 2, false),
  ]) {
    const seller = summary.sellers[0]!;
    assert.equal(seller.totalValue, 580);
    assert.equal(seller.standardCommissionBase, 200);
    assert.equal(seller.discountedCommissionBase, 180);
    assert.equal(seller.cityHallSalesValue, 200);
    assert.equal(seller.commission, 5.8);
    assert.match(formatCommissionReport(summary), /Comissão total: \*R\$5,80\*/);
  }
});

test('keeps the financial message independent from stock-location configuration', () => {
  const period = getPreviousMonthPeriod(new Date(2026, 7, 1, 8, 0));
  const summary = summarizeMonthlyReport(
    period,
    [movement('zero-congo', new Date(2026, 6, 5), {
      quantity: 1,
      previousStock: 1,
      newStock: 0,
      totalValue: new Prisma.Decimal(300),
      paymentMethod: 'Dinheiro',
    })],
    [],
    2,
    false
  );

  assert.equal(formatMonthlyReport(summary).length, 1);
  assert.doesNotMatch(formatMonthlyReport(summary)[0]!, /📍 Local:/);
});

test('uses the previous calendar month and catches up after the first-day time', () => {
  const januaryPeriod = getPreviousMonthPeriod(new Date(2027, 0, 1, 8, 0));
  assert.equal(januaryPeriod.key, '2026-12');
  assert.equal(januaryPeriod.start.getFullYear(), 2026);
  assert.equal(januaryPeriod.start.getMonth(), 11);

  assert.equal(isMonthlyReportDue(new Date(2026, 7, 1, 7, 59), '08:00'), false);
  assert.equal(isMonthlyReportDue(new Date(2026, 7, 1, 8, 0), '08:00'), true);
  assert.equal(isMonthlyReportDue(new Date(2026, 7, 3, 12, 0), '08:00'), true);
  assert.equal(isMonthlyReportDue(new Date(2026, 7, 1, 8, 0), '25:00'), false);
});

test('closes commissions for the complete previous calendar month and sends on day 20', () => {
  const period = getCommissionPeriod(new Date(2026, 8, 20, 8, 0));
  assert.equal(period.key, '2026-08');
  assert.equal(period.start.getTime(), new Date(2026, 7, 1).getTime());
  assert.equal(period.end.getTime(), new Date(2026, 8, 1).getTime());

  assert.equal(isCommissionReportDue(new Date(2026, 8, 20, 7, 59), '08:00'), false);
  assert.equal(isCommissionReportDue(new Date(2026, 8, 20, 8, 0), '08:00'), true);
  assert.equal(isCommissionReportDue(new Date(2026, 8, 19, 12, 0), '08:00'), false);
  assert.equal(isCommissionReportDue(new Date(2026, 8, 25, 12, 0), '08:00'), true);
  assert.equal(isCommissionReportDue(new Date(2026, 8, 20, 8, 0), '25:00'), false);
});

test('monthly scheduler keeps management reports on the required private boss channel', () => {
  const source = readFileSync(
    path.join(process.cwd(), 'src', 'services', 'monthlyReportScheduler.ts'),
    'utf8'
  );
  assert.match(source, /sendRequiredBossTextNotification/);
  assert.match(source, /sendRequiredBossMediaNotification/);
  assert.match(source, /application\/pdf/);
  assert.match(source, /BOSS_PRIVATE_NUMBER/);
  assert.doesNotMatch(source, /sendOwnerNotification/);
  assert.doesNotMatch(source, /WHATSAPP_OFFICIAL_GROUP_ID/);
  assert.doesNotMatch(source, /message\.reply/);
});
