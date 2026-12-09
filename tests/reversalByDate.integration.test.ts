import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Message } from 'whatsapp-web.js';

test('administrator reverses selected sales by local date without typing sale codes', async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(path.dirname(process.cwd()), path.resolve(os.tmpdir()));
  const root = await mkdtemp(path.join(os.tmpdir(), 'tireflow-reversal-date-'));
  const database = path.join(root, 'test.sqlite');
  await writeFile(database, '');
  process.env.DATABASE_URL = `file:${database.replaceAll('\\', '/')}`;
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { env: process.env, stdio: 'pipe' });
  const { prisma } = await import('../src/database/prisma.js');
  const { handleIncomingMessage } = await import('../src/whatsapp/messageHandler.js');
  const { getFinancialSession, clearFinancialSession } = await import('../src/utils/financialSessionStore.js');
  const financial = await import('../src/services/financialService.js');
  const adminPhone = '5583000000100@c.us';
  const sellerPhone = '5583000000200@lid';
  const group = '120363000000000@g.us';
  let nextMessage = 0;
  const send = async (body: string, author = adminPhone, chat = group) => {
    const replies: string[] = [];
    const id = `synthetic-reversal-date-${++nextMessage}`;
    await handleIncomingMessage({ author, body, from: chat, fromMe: false,
      id: { id, _serialized: id, remote: chat, fromMe: false },
      getContact: async () => ({ pushname: 'Synthetic User' }),
      reply: async (text: string) => { replies.push(text); } } as unknown as Message);
    return replies.join('\n');
  };
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-10-05T12:00:00-03:00') });
  try {
    await prisma.user.create({ data: { phone: adminPhone, name: 'Synthetic Admin', role: 'ADMIN' } });
    const seller = await prisma.user.create({ data: { phone: sellerPhone, name: 'Synthetic Seller' } });
    const a = await prisma.product.create({ data: { reference: '175/70 R14', description: 'SYNTHETIC A', stock: 5, cashPrice: 100, creditPrice: 105.8 } });
    const b = await prisma.product.create({ data: { reference: '185/65 R15', description: 'SYNTHETIC B', stock: 5, cashPrice: 50, creditPrice: 52.9 } });
    const seed = async (code: string, date: string, saleGroupCode: string | null = code, productId = a.id, quantity = 2, totalValue = 200) =>
      prisma.movement.create({ data: { code, saleGroupCode, type: 'SALE', productId, userId: seller.id,
        quantity, unitPrice: totalValue / quantity, totalValue, paymentMethod: 'Dinheiro', commissionPercent: 2, createdAt: new Date(date) } });
    await seed('#V-000001', '2026-09-02T00:00:00-03:00');
    await seed('#V-000002', '2026-09-02T00:00:00-03:00', '#V-000001', b.id, 1, 50);
    await seed('#V-000003', '2026-09-02T09:00:00-03:00', null);
    await seed('#V-000004', '2026-09-01T23:59:59-03:00');
    await seed('#V-000005', '2026-09-03T00:00:00-03:00');
    await seed('#V-000006', '2026-09-02T23:59:59-03:00', null);

    await t.test('only administrators can start a date search', async () => {
      assert.doesNotMatch(await send('menu', sellerPhone), /Estornar venda/);
      assert.match(await send('7', sellerPhone), /administradores ativos/);
      assert.match(await send('estorno', sellerPhone), /administradores ativos/);
      assert.match(await send('estorno 02/09/2026', sellerPhone), /administradores ativos/);
      assert.equal(getFinancialSession(sellerPhone, group), null);
    });
    await t.test('validates dates, empty days, cancellation and session isolation', async () => {
      assert.match(await send('estorno'), /DD\/MM\/AAAA/);
      for (const invalid of ['31/09/2026', '29/02/2026', '2026-09-02']) {
        assert.match(await send(invalid), /[Dd]ata inválida/);
      }
      assert.match(await send('01/01/2026'), /[Nn]enhuma venda/);
      assert.ok(getFinancialSession(adminPhone, group));
      assert.equal(getFinancialSession(adminPhone, 'another-group@g.us'), null);
      assert.match(await send('0'), /cancelada/);
      assert.equal(getFinancialSession(adminPhone, group), null);
      assert.equal(await prisma.saleReversal.count(), 0);
    });
    await t.test('lists local-day sales once per group with seller, time, products and totals', async () => {
      const list = await send('estorno 02/09/2026');
      assert.match(list, /Synthetic Seller/);
      assert.match(list, /00:00/);
      assert.match(list, /23:59/);
      assert.match(list, /SYNTHETIC A/);
      assert.match(list, /SYNTHETIC B/);
      assert.match(list, /250,00/);
      const action = getFinancialSession(adminPhone, group);
      assert.equal(action?.kind, 'reversal_flow');
      if (action?.kind !== 'reversal_flow' || action.flow.step !== 'sale') return assert.fail('Expected sale selection');
      assert.deepEqual(action.flow.saleCodes, ['#V-000001', '#V-000003', '#V-000006']);
      assert.match(await send('99'), /[Ss]elecione/);
      assert.match(await send('cancelar'), /cancelada/);
    });
    await t.test('a failed read can be retried and revoked administrators cannot continue a search', async () => {
      await send('estorno');
      const originalFindMany = prisma.movement.findMany;
      prisma.movement.findMany = (() => { throw new Error('Synthetic unavailable database'); }) as typeof originalFindMany;
      try {
        assert.match(await send('02/09/2026'), /consulta/);
        const action = getFinancialSession(adminPhone, group);
        assert.equal(action?.kind === 'reversal_flow' && action.flow.step, 'date');
        assert.equal(await prisma.saleReversal.count(), 0);
      } finally {
        prisma.movement.findMany = originalFindMany;
      }
      assert.match(await send('02/09/2026'), /VENDAS DE/);
      await prisma.user.update({ where: { phone: adminPhone }, data: { isActive: false } });
      try {
        assert.match(await send('1'), /administradores ativos/);
        assert.equal(getFinancialSession(adminPhone, group), null);
      } finally {
        await prisma.user.update({ where: { phone: adminPhone }, data: { isActive: true } });
      }
    });
    const september = await financial.previewFinancialClosing(adminPhone, '2026-09');
    await financial.closeFinancialMonth(adminPhone, '2026-09', september.hash);
    await financial.markClosingCommissionPaid(adminPhone, '2026-09', 1);
    const original = await prisma.movement.findMany({ where: { type: 'SALE' }, orderBy: { code: 'asc' } });
    await t.test('total reversal restores each selected product only after confirmation', async () => {
      assert.match(await send('menu'), /7️⃣ Estornar venda/);
      assert.match(await send('7'), /DD\/MM\/AAAA/);
      await send('02/09/2026');
      assert.match(await send('1'), /total/);
      assert.match(await send('total'), /[Ee]stoque/);
      assert.match(await send('sim'), /[Mm]otivo/);
      assert.match(await send('   '), /[Mm]otivo/);
      const preview = await send('Cliente desistiu');
      assert.match(preview, /250,00/);
      assert.match(preview, /recebidas 2/);
      assert.match(preview, /recebidas 1/);
      assert.equal(await prisma.saleReversal.count(), 0);
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: a.id } })).stock, 5);
      assert.match(await send('confirmar'), /ESTORNO REGISTRADO/);
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: a.id } })).stock, 7);
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: b.id } })).stock, 6);
      assert.equal(await prisma.commissionAdjustment.count(), 2);
      assert.equal(await prisma.saleReversalReturn.count(), 2);
      await send('confirmar');
      assert.equal(await prisma.saleReversal.count(), 1);
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: a.id } })).stock, 7);
    });
    await t.test('selection 2 is a sale, partial quantities are validated and no return leaves stock unchanged', async () => {
      await send('estorno 02/09/2026');
      assert.match(await send('2'), /total/);
      for (const invalid of ['1:3', '1:1,1:1', '0:1', '1:0', 'abc']) {
        assert.match(await send(invalid), /[Ii]ten|[Qq]uantidade|[Uu]se/);
      }
      await send('1:1');
      await send('não');
      assert.match(await send('Devolução pendente'), /100,00/);
      assert.match(await send('confirmar'), /ESTORNO REGISTRADO/);
      const reversal = await prisma.saleReversal.findFirstOrThrow({ orderBy: { code: 'desc' } });
      assert.equal(reversal.saleGroupCode, '#V-000006');
      assert.equal(Number(reversal.amount), 100);
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: a.id } })).stock, 7);
      assert.equal(await prisma.saleReversalReturn.count(), 2);
    });
    await t.test('revalidates balances when another administrator reverses a selected sale', async () => {
      await send('estorno 02/09/2026');
      await send('1');
      await send('total');
      await send('sim');
      await send('Synthetic conflict');
      await financial.registerSaleReversal({ actorPhone: adminPhone, operationId: 'synthetic-concurrent',
        saleCode: '#V-000003', reason: 'Concurrent synthetic return', selections: 'all' });
      const before = await prisma.saleReversal.count();
      assert.match(await send('confirmar'), /saldo|quantidade/);
      assert.equal(await prisma.saleReversal.count(), before);
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: a.id } })).stock, 7);
    });
    await t.test('preserves sales and paid closing, and deducts commissions in the next closing', async () => {
      assert.deepEqual(await prisma.movement.findMany({ where: { type: 'SALE' }, orderBy: { code: 'asc' } }), original);
      const paid = await financial.readFinancialClosing(adminPhone, '2026-09');
      assert.ok(paid.sellers[0].paidAt);
      t.mock.timers.setTime(new Date('2026-11-02T12:00:00-03:00').getTime());
      const october = await financial.previewFinancialClosing(adminPhone, '2026-10');
      assert.equal(october.snapshot.sellers.find(value => value.sellerId === seller.id)?.adjustments, -1100);
      await send('estorno 02/09/2026');
      const action = getFinancialSession(adminPhone, group);
      if (action?.kind !== 'reversal_flow' || action.flow.step !== 'sale') return assert.fail('Expected sale selection');
      assert.deepEqual(action.flow.saleCodes, ['#V-000006']);
      await send('cancelar');
    });
    await t.test('a sale crossing midnight includes all its items and does not depend on the server timezone', async () => {
      await seed('#V-000007', '2026-10-10T23:59:59-03:00');
      await seed('#V-000008', '2026-10-11T00:00:00-03:00', '#V-000007', b.id, 1, 50);
      for (const date of ['10/10/2026', '11/10/2026']) {
        const sales = await financial.findReversibleSalesByDate(adminPhone, date);
        assert.equal(sales.length, 1);
        assert.equal(sales[0].saleCode, '#V-000007');
        assert.equal(sales[0].items.length, 2);
        assert.equal(sales[0].amount, 250);
      }
      const utc = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module'], {
        env: { ...process.env, TZ: 'UTC' }, encoding: 'utf8', timeout: 20000,
        input: `const { findReversibleSalesByDate } = await import('./src/services/financialService.ts');
          const { prisma } = await import('./src/database/prisma.ts');
          try { console.log(JSON.stringify((await findReversibleSalesByDate('5583000000100@c.us', '02/09/2026')).map(sale => sale.saleCode))); }
          finally { await prisma.$disconnect(); }`,
      });
      assert.deepEqual(JSON.parse(utc.trim()), ['#V-000006']);
    });
  } finally {
    clearFinancialSession(adminPhone, group);
    t.mock.timers.reset();
    await prisma.$disconnect();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
});
