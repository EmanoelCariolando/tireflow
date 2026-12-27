import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildTodayReport,
  buildLowStockOperationalReport,
  formatTodayReport,
  summarizeDailyZeroStock,
} from '../src/services/reportService.js';
import { movementRepository } from '../src/repositories/movementRepository.js';
import { pendingSaleReportRepository, type ReportPendingSale } from '../src/repositories/pendingSaleReportRepository.js';
import { productRepository } from '../src/repositories/productRepository.js';
import { handleLowStockCommand } from '../src/commands/lowStockCommand.js';
import { handleSaleCommand, handleSaleConversation } from '../src/commands/saleCommand.js';
import { clearAllOperationSessions } from '../src/utils/operationSessionCoordinator.js';
import { clearLastQuery } from '../src/utils/lastQueryStore.js';
import type { Message } from 'whatsapp-web.js';

const referenceDate = new Date('2026-07-27T12:00:00-03:00');

test('daily zero stock uses reservation day, not later settlement, and preserves financial totals', async t => {
  const pending: ReportPendingSale = { code: 'PD-TEST', status: 'SOLD',
    createdAt: new Date(2026, 6, 27, 10), resolvedAt: new Date(2026, 6, 28, 10), completedSaleGroupCode: 'V-TEST',
    createdBy: { name: 'A' }, assignedTo: { name: 'B' }, items: [{ productId: 'p', reference: '175/70 R14',
      description: 'RESERVA', quantity: 2, previousStock: 2, reservedStock: 0, product: { category: 'TIRE', stockLocation: null } }],
  };
  t.mock.method(pendingSaleReportRepository, 'findByDateRange', async () => [pending]);
  type ReportMovements = Awaited<ReturnType<typeof movementRepository.findByDateRange>>;
  let movements: ReportMovements = [];
  t.mock.method(movementRepository, 'findByDateRange', async () => movements);
  const opening = await buildTodayReport(referenceDate);
  assert.match(opening, /ESTOQUE ZERADO NO DIA[\s\S]*RESERVA/);
  assert.match(opening, /FATURAMENTO: R\$0,00/);
  movements = [{ productId: 'p', type: 'SALE', saleGroupCode: 'V-TEST',
    createdAt: pending.resolvedAt, previousStock: 2, newStock: 0, quantity: 2, totalValue: 200,
    paymentMethod: 'PIX', paymentDetails: null, userId: 'b', user: { name: 'B' },
    product: { reference: '175/70 R14', description: 'RESERVA' } },
    { productId: 'p', type: 'SALE', saleGroupCode: 'V-TEST', createdAt: pending.resolvedAt, quantity: 1, totalValue: 50,
      paymentMethod: 'PIX', paymentDetails: null, userId: 'b', user: { name: 'B' }, product: {} },
    { productId: 'p', type: 'SALE', code: 'M-A', createdAt: pending.resolvedAt, quantity: 1, totalValue: 300,
      paymentMethod: 'PIX', paymentDetails: null, userId: 'a', user: { name: 'A' }, product: {} }] as unknown as ReportMovements;
  const closing = await buildTodayReport(new Date(2026, 6, 28, 12));
  assert.doesNotMatch(closing, /🔴.*RESERVA/);
  assert.match(closing, /FATURAMENTO: R\$550,00/);
  assert.match(closing, /👤 A: \*1 venda\* \| \*R\$300,00\*\n👤 B: \*1 venda\* \| \*R\$250,00\*/);
  pending.status = 'RETURNED'; pending.completedSaleGroupCode = null;
  movements = [];
  assert.doesNotMatch(await buildTodayReport(new Date(2026, 6, 28, 12)), /🔴.*RESERVA/);
});

test('low stock preserves 10x in both the listing and a legitimate indexed sale', async t => {
  const product = { id: 'low-10x', reference: '175/70 R14', description: 'LOW STOCK', category: 'TIRE',
    stock: 2, minStock: 3, stockLocation: null, cashPrice: 100, creditPrice: 105.8, tenInstallmentPrice: 120 as number | null };
  t.mock.method(productRepository, 'findActiveForStockReport', async () => [product]);
  t.mock.method(productRepository, 'findById', async () => ({ ...product, isActive: true }));
  const result = await buildLowStockOperationalReport();
  assert.equal(result.products[0]?.tenInstallmentPrice, 120);
  assert.match(result.report, /10[xX].*R\$120,00/);
  const replies: string[] = [];
  const message = { author: 'low-user', from: 'low-chat', reply: async (text: string) => { replies.push(text); } } as unknown as Message;
  try {
    await handleLowStockCommand(message);
    await handleSaleCommand(message, 'venda 1 1');
    assert.match(replies.at(-1)!, /10[xX]/);
    await handleSaleConversation(message, '3');
    assert.match(replies.at(-1)!, /120,00/);
  } finally { clearAllOperationSessions('low-user', 'low-chat'); clearLastQuery('low-user', 'low-chat'); }
  product.tenInstallmentPrice = null;
  assert.doesNotMatch((await buildLowStockOperationalReport()).report, /💳 10x:/);
});

test('formats an empty daily report as a reduced report', () => {
  const report = formatTodayReport({
    referenceDate,
    hasMovements: false,
    paymentTotals: {
      Dinheiro: 0,
      PIX: 0,
      Cartão: 0,
      Nota: 0,
    },
    totalRevenue: 0,
    sellers: [],
    refundTotal: 0,
    movementCounts: {
      sale: 0,
      entry: 0,
      adjustment: 0,
      priceChange: 0,
    },
    zeroStockProducts: [],
  });

  assert.equal(
    report,
    [
      '📊 *RELATÓRIO DO DIA*',
      '27/07/2026',
      '',
      '✅ *SEM MOVIMENTAÇÕES NO DIA*',
      '',
      '_TireFlow • Relatório automático_',
    ].join('\n')
  );

  assert.doesNotMatch(report, /FATURAMENTO|PAGAMENTOS|Vendas|MAIS VENDIDO|ESTOQUE ZERADO/);
});

test('highlights revenue, movement numbers and the best-selling tire', () => {
  const report = formatTodayReport({
    referenceDate,
    hasMovements: true,
    paymentTotals: {
      Dinheiro: 300,
      PIX: 600,
      Cartão: 320,
      Nota: 0,
    },
    totalRevenue: 1170,
    sellers: [{ name: 'Ana', sales: 1, total: 320 }, { name: 'Bruno', sales: 3, total: 900 }],
    refundTotal: 50,
    movementCounts: {
      sale: 4,
      entry: 2,
      adjustment: 1,
      priceChange: 3,
    },
    bestSeller: {
      reference: '175/70 R14',
      description: 'PIRELLI FORMULA EVO',
      quantity: 3,
    },
    zeroStockProducts: [
      {
        reference: '175/70 R14',
        description: 'PIRELLI FORMULA EVO',
        stockLocation: null,
      },
      {
        reference: '185/65 R15',
        description: 'CONTINENTAL POWERCONTACT',
        stockLocation: null,
      },
    ],
  });

  assert.match(report, /💰 \*FATURAMENTO: R\$1170,00\*/);
  assert.match(report, /👥 \*VENDEDORES\*\n👤 Ana: \*1 venda\* \| \*R\$320,00\*\n👤 Bruno: \*3 vendas\* \| \*R\$900,00\*\n↩️ Estornos do dia: \*-R\$50,00\*\n\n📊/);
  assert.match(report, /🛒 Vendas: \*4\*[\s\S]*📥 Entradas: \*2\*/);
  assert.match(report, /🧮 Ajustes: \*1\*[\s\S]*🏷️ Preços: \*3\*/);
  assert.match(report, /🛞 \*175\/70 R14 — PIRELLI FORMULA EVO\*/);
  assert.match(report, /Quantidade: \*3 unidades\*/);
  assert.match(report, /ESTOQUE ZERADO NO DIA/);
  assert.match(report, /🔴 \*175\/70 R14\* — \*PIRELLI FORMULA EVO\*/);
  assert.match(report, /🔴 \*185\/65 R15\* — \*CONTINENTAL POWERCONTACT\*/);
  assert.doesNotMatch(report, /Situação:/);
  assert.doesNotMatch(report, /Sem movimentações registradas/);
  assert.doesNotMatch(report, /Nenhum pneu ficou com estoque 0/);
});

test('lists only products that reached zero during the day, including those later replenished', () => {
  type DailyMovement = Parameters<typeof summarizeDailyZeroStock>[0][number];
  const movement = (
    productId: string,
    reference: string,
    previousStock: number,
    newStock: number,
    createdAt: string
  ): DailyMovement => ({
    productId,
    previousStock,
    newStock,
    createdAt: new Date(createdAt),
    product: {
      reference,
      description: `PNEU ${reference}`,
      stockLocation: null,
    },
  }) as unknown as DailyMovement;

  const summary = summarizeDailyZeroStock([
    movement('replenished', '175/70 R14', 2, 0, '2026-07-27T10:00:00-03:00'),
    movement('replenished', '175/70 R14', 0, 5, '2026-07-27T11:00:00-03:00'),
    movement('still-zero', '185/65 R15', 1, 0, '2026-07-27T12:00:00-03:00'),
    movement('already-zero', '195/55 R16', 0, 0, '2026-07-27T13:00:00-03:00'),
    movement('positive', '205/55 R16', 5, 3, '2026-07-27T14:00:00-03:00'),
  ]);

  assert.deepEqual(
    summary.map(({ reference }) => reference),
    ['175/70 R14', '185/65 R15']
  );
});
