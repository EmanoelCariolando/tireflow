import assert from 'node:assert/strict';
import test from 'node:test';
import { ProductCategory } from '@prisma/client';
import { prisma } from '../src/database/prisma.js';
import type { Message, MessageMedia } from 'whatsapp-web.js';
import { productRepository } from '../src/repositories/productRepository.js';
import { movementRepository } from '../src/repositories/movementRepository.js';
import { pendingSaleReportRepository } from '../src/repositories/pendingSaleReportRepository.js';
import { buildCurrentStockReportPdf, buildInventoryReportPdf } from '../src/services/monthlyReportService.js';
import { handleCurrentStockReportCommand, handleMonthlyInventoryReportConversation } from '../src/commands/monthlyInventoryReportCommand.js';
import { getMonthlyInventoryReportSession, clearMonthlyInventoryReportSession } from '../src/utils/monthlyInventoryReportSessionStore.js';
import { handleMenuCommand, handleMenuSelection } from '../src/commands/menuCommand.js';
import { pdfPages } from './pdfText.js';

function pdfText(buffer: Buffer): string {
  return pdfPages(buffer).map(page => page.text).join('\n');
}

test('stock PDF reads current tires without consulting movement history; monthly PDF never queries current stock', async (t) => {
  t.mock.method(pendingSaleReportRepository, 'findByDateRange', async () => { throw new Error('Must not load pending sales'); });
  t.mock.method(movementRepository, 'findByDateRange', async () => { throw new Error('History unavailable'); });
  t.mock.method(productRepository, 'findActiveWithPositiveStock', async () => [
    { id: 't', category: ProductCategory.TIRE, reference: '175/70 R14', description: 'PNEU TESTE ATUAL', stock: 7, stockLocation: null },
    { id: 'mt', category: ProductCategory.MOTORCYCLE_TIRE, reference: '90/90-21', description: 'PNEU MOTO ATUAL', stock: 2, stockLocation: null },
    { id: 'b', category: ProductCategory.BATTERY, reference: '60AH', description: 'BATERIA EXCLUIDA', stock: 3, stockLocation: null },
  ]);
  const stock = await buildCurrentStockReportPdf(new Date(2026, 8, 28, 18));
  const text = pdfText(stock.pdfBuffer);
  assert.match(text, /Backup diário de estoque/);
  assert.match(text, /2 registros · 9 unidades/);
  assert.match(text, /Referência\nDescrição\nSaldo/);
  assert.match(text, /PNEU TESTE ATUAL/);
  assert.match(text, /PNEU MOTO ATUAL/);
  assert.doesNotMatch(text, /BATERIA EXCLUIDA|Produtos mais vendidos|Contado|Diferença|Conferência/i);
  assert.equal(stock.pdfFileName, 'pneus-estoque-atual-2026-09-28.pdf');
  t.mock.restoreAll();
  const pendingQuery = t.mock.method(pendingSaleReportRepository, 'findByDateRange', async () => []);
  t.mock.method(pendingSaleReportRepository, 'countOpenAt', async () => 0);
  t.mock.method(productRepository, 'findActiveWithPositiveStock', async () => { throw new Error('Must not load stock'); });
  t.mock.method(movementRepository, 'findByDateRange', async () => []);
  const findRefunds = prisma.saleReversal.findMany;
  prisma.saleReversal.findMany = (async () => []) as typeof findRefunds;
  t.after(() => { prisma.saleReversal.findMany = findRefunds; });
  const monthly = await buildInventoryReportPdf({ start: new Date(2026, 8, 1), end: new Date(2026, 8, 29), key: 'test' });
  assert.match(pdfText(monthly.pdfBuffer), /Produtos mais vendidos/);
  assert.equal(pendingQuery.mock.callCount(), 1);
  assert.doesNotMatch(pdfText(monthly.pdfBuffer), /CONTADO|PNEUS EM ESTOQUE ATUAL/);
});

test('menu stock option skips dates, supports retry, sends PDF and clears session', async () => {
  const replies: unknown[] = [];
  const message = { author: 'stock-user', from: 'stock-group@g.us', reply: async (content: unknown) => { replies.push(content); } } as unknown as Message;
  let attempts = 0;
  const dependencies = {
    now: () => new Date(2026, 8, 28),
    buildReport: async () => { throw new Error('Monthly builder must not run'); },
    buildStockReport: async () => {
      if (++attempts === 1) throw new Error('Temporary failure');
      return { pdfBuffer: Buffer.from('%PDF-test'), pdfFileName: 'estoque.pdf' };
    },
    createPdfMedia: () => ({ mimetype: 'application/pdf' }) as MessageMedia,
  };
  try {
    await handleMenuCommand(message);
    await handleMenuSelection(message, '6');
    assert.equal(getMonthlyInventoryReportSession(message.author!, message.from)?.mode, 'stock');
    assert.doesNotMatch(String(replies.at(-1)), /DATA INICIAL|Escolher período/);
    await handleMonthlyInventoryReportConversation(message, '1', dependencies);
    assert.equal(getMonthlyInventoryReportSession(message.author!, message.from)?.step, 'awaiting_confirmation');
    await handleMonthlyInventoryReportConversation(message, '1', dependencies);
    assert.deepEqual(replies.at(-1), { mimetype: 'application/pdf' });
    assert.equal(getMonthlyInventoryReportSession(message.author!, message.from), null);
    await handleCurrentStockReportCommand(message);
    await handleMonthlyInventoryReportConversation(message, '0', dependencies);
    assert.equal(attempts, 2);
    assert.equal(getMonthlyInventoryReportSession(message.author!, message.from), null);
  } finally {
    clearMonthlyInventoryReportSession(message.author!, message.from);
  }
});
