import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { Message } from 'whatsapp-web.js';

test('the boss closes their own reservations by number in the private chat', async (t) => {
  assert.equal(process.env.NODE_ENV, 'test');
  const root = await mkdtemp(path.join(os.tmpdir(), 'tireflow-boss-pending-'));
  const database = path.join(root, 'test.sqlite');
  await writeFile(database, '');
  process.env.DATABASE_URL = `file:${database.replaceAll('\\', '/')}`;
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { env: process.env, stdio: 'pipe' });
  const { prisma } = await import('../src/database/prisma.js');
  const { default: env } = await import('../src/config/env.js');
  const { BOSS_PENDING_STATE_PATH, PENDING_REMINDER_STATE_PATH } = await import('../src/config/appPaths.js');
  const { whatsappClient } = await import('../src/whatsapp/client.js');
  const { handleIncomingMessage } = await import('../src/whatsapp/messageHandler.js');
  const { clearSaleSession, getSaleSession, saveSaleSession } = await import('../src/utils/saleSessionStore.js');
  const { sendReminderIfDue } = await import('../src/services/pendingSaleReminderScheduler.js');
  const { sendPendingSaleEmployeeReminder } = await import('../src/services/pendingSaleEmployeeNotification.js');
  const { registerPendingSale, returnPendingSaleToStock, splitPendingSale } = await import('../src/services/pendingSaleService.js');
  const { readBossPendingState } = await import('../src/services/bossPendingService.js');

  const group = env.whatsappOfficialGroupId;
  const boss = '5583000000099@c.us';
  const bossLid = '770000000000099@lid';
  const seller = '5583000000013@c.us';
  const stranger = '5583000000055@c.us';
  const sent: { to: string; text: string }[] = [];
  t.mock.method(whatsappClient, 'getNumberId', async (number: string) => ({ _serialized: `${number}@c.us` }));
  let directoryDown = false;
  t.mock.method(whatsappClient, 'getContactLidAndPhone', async ([id]: string[]) => {
    if (directoryDown) throw new Error('Synthetic directory failure');
    return [id === bossLid || id === boss ? { lid: bossLid, pn: boss } : { lid: id, pn: id }];
  });
  t.mock.method(whatsappClient, 'getChatById', async () => ({ name: 'GRUPO TESTE' }));
  t.mock.method(whatsappClient, 'sendMessage', async (to: string, text: string) => { sent.push({ to, text }); return {}; });

  let nextMessage = 0;
  const send = async (body: string, from = boss, chat = from, photo = false) => {
    const id = `boss-pending-${++nextMessage}`;
    const replies: string[] = [];
    await handleIncomingMessage({ body, author: chat === from ? undefined : from, from: chat, fromMe: false,
      id: { id, _serialized: id, remote: chat, fromMe: false }, hasMedia: photo, type: photo ? 'image' : 'chat',
      mentionedIds: [], getMentions: async () => [], getContact: async () => ({ pushname: from === boss ? 'Patrão' : 'Vendedor' }),
      reply: async (reply: string) => { replies.push(reply); },
    } as unknown as Message);
    return replies.join('\n---\n');
  };
  const stock = async (id: string) => (await prisma.product.findUniqueOrThrow({ where: { id } })).stock;
  const open = () => prisma.pendingSale.findMany({ where: { status: 'OPEN' }, include: { items: true } });

  env.bossPrivateNumber = '5583000000099';
  try {
    const tire = await prisma.product.create({ data: { reference: '175/70 R13', description: 'MARCA A', stock: 20, cashPrice: 300, creditPrice: 317.4 } });
    const wide = await prisma.product.create({ data: { reference: '205/55 R16', description: 'MARCA B', stock: 20, cashPrice: 560, creditPrice: 592.48 } });
    const take = async (items: [typeof tire, number][], extra = {}, assignedPhone = bossLid) => {
      const pending = await registerPendingSale({
        items: items.map(([product, quantity]) => ({ productId: product.id, reference: product.reference, description: product.description,
          quantity, cashPrice: Number(product.cashPrice), creditPrice: Number(product.creditPrice), priceType: 'À vista' as const,
          unitPrice: Number(product.cashPrice), totalValue: Number(product.cashPrice) * quantity })),
        createdByPhone: seller, createdByName: 'Vendedor', assignedPhone, assignedName: 'Patrão',
        totalValue: items.reduce((sum, [product, quantity]) => sum + Number(product.cashPrice) * quantity, 0), ...extra });
      await sendPendingSaleEmployeeReminder(pending.assignedTo, { pendingSaleId: pending.id });
      return pending;
    };

    await t.test('private messages stay closed to everyone else and quiet without a question', async () => {
      assert.equal(await send('1'), '');
      assert.equal(await send('bom dia'), '');
      await take([[tire, 1]]);
      assert.equal(await send('1', stranger), '');
      assert.equal(await send('pendente', stranger), '');
      // Even the boss cannot run group commands in private.
      assert.match(await send('ajuste 1'), /Não entendi. Nada foi mudado/);
      assert.equal(await send('ajuste 1'), '');
      assert.match(await send('9'), /Não entendi/);
      assert.match(await send('3'), /DE VOLTA AO ESTOQUE[\s\S]*TUDO EM DIA/);
      assert.equal(await stock(tire.id), 20);
    });

    await t.test('sells part without a receipt, returns part and transfers the rest', async () => {
      sent.length = 0;
      await take([[tire, 4]]);
      assert.equal(await stock(tire.id), 16);
      assert.equal(sent.length, 1);
      assert.equal(sent[0]!.to, bossLid);
      assert.match(sent[0]!.text, /4x 175\/70 R13 — MARCA A[\s\S]*1️⃣ Vendi[\s\S]*4️⃣ Ainda estão comigo/);
      assert.match(sent[0]!.text, /R\$1200,00/);

      assert.match(await send('1'), /QUANTOS VOCÊ VENDEU/);
      assert.match(await send('9'), /Não entendi/);
      assert.match(await send('2'), /FORMAS DE PAGAMENTO/);
      assert.deepEqual((await open()).map((sale) => [sale.items[0]!.quantity, Number(sale.totalValue)]).sort(), [[2, 600], [2, 600]]);
      assert.match(await send('2'), /VOCÊ TEM O COMPROVANTE/);
      assert.match(await send('talvez'), /VOCÊ TEM O COMPROVANTE/);
      assert.match(await send('2'), /sem comprovante[\s\S]*Sem comprovante: \*PIX\*/i);
      sent.length = 0;
      const registered = await send('1');
      assert.match(registered, /VENDA REGISTRADA[\s\S]*Sem comprovante: \*PIX\*/);
      assert.match(registered, /2x 175\/70 R13/);
      assert.deepEqual(sent.map((entry) => entry.to), [group]);
      const sale = await prisma.movement.findFirstOrThrow({ where: { type: 'SALE' }, include: { user: true } });
      assert.equal(sale.quantity, 2);
      assert.equal(Number(sale.totalValue), 600);
      assert.equal(Number(sale.commissionPercent), 2);
      assert.equal(sale.user.phone, bossLid);
      assert.equal(await stock(tire.id), 16);

      assert.match(await send('3'), /QUANTOS VOCÊ DEVOLVEU/);
      assert.match(await send('1'), /DE VOLTA AO ESTOQUE[\s\S]*1x 175\/70 R13[\s\S]*Para onde foi\?/);
      assert.equal(await stock(tire.id), 17);
      sent.length = 0;
      assert.match(await send('2'), /BAIXA FEITA: OUTRA LOJA[\s\S]*TUDO EM DIA/);
      assert.match(sent[0]!.text, /LEVADOS PARA A OUTRA LOJA[\s\S]*Falta dar a \*entrada\*/);
      assert.equal(await stock(tire.id), 17);
      assert.equal((await open()).length, 0);
      const exit = await prisma.movement.findFirstOrThrow({ where: { observation: { startsWith: 'Baixa sem venda' } } });
      assert.deepEqual([exit.quantity, exit.previousStock, exit.newStock], [1, null, null]);
    });

    await t.test('accepts a photo, keeps the receipt mandatory in the group and survives an abandoned payment', async () => {
      await take([[wide, 1]]);
      assert.match(await send('1'), /FORMAS DE PAGAMENTO/);
      clearSaleSession(boss, boss); // Restart or 12 minutes without an answer.
      assert.match(await send('2'), /NÃO FOI CONCLUÍDA[\s\S]*Para onde foi/);
      assert.equal((await open()).length, 1);
      await send('1');
      assert.match(await send('cancelar'), /continua aberta/);
      assert.equal(await send('1'), '');
      assert.match(await send('pendente'), /Para onde foi/);
      await send('1');
      await send('1');
      assert.match(await send('1'), /Envie a foto/);
      assert.match(await send('', boss, boss, true), /Comprovante recebido/);
      assert.doesNotMatch(await send('1'), /Sem comprovante/);
      assert.equal((await open()).length, 0);

      const groupPending = await take([[wide, 1]]);
      const { mapPendingSaleToSaleSession } = await import('../src/commands/pendingSaleCommand.js');
      saveSaleSession(mapPendingSaleToSaleSession(groupPending, seller, group));
      await send('2', seller, group);
      assert.match(await send('2', seller, group), /Envie a \*nota\/comprovante\*/);
      assert.equal(getSaleSession(seller, group)?.step, 'awaiting_photo');
      clearSaleSession(seller, group);
      assert.match(await send('3'), /TUDO EM DIA/);
    });

    await t.test('asks about several products once and splits only when needed', async () => {
      const pending = await take([[tire, 2], [wide, 4]]);
      assert.match(await send('3'), /VOCÊ DEVOLVEU TUDO/);
      assert.match(await send('2'), /1\. .*175\/70 R13[\s\S]*2\. .*205\/55 R16/);
      assert.match(await send('2 9'), /Não entendi/);
      assert.match(await send('2 3'), /DE VOLTA[\s\S]*3x 205\/55 R16[\s\S]*2x 175\/70 R13[\s\S]*1x 205\/55 R16[\s\S]*Para onde foram/);
      assert.equal(Number((await prisma.pendingSale.findUniqueOrThrow({ where: { id: pending.id } })).totalValue), 1160);
      await send('3');
      assert.match(await send('1'), /TUDO EM DIA/);
      const discounted = await take([[tire, 2]], { originalTotalValue: 700, discountAmount: 100 });
      await assert.rejects(splitPendingSale(discounted.id, discounted.items[0]!.id, 1));
      assert.match(await send('3'), /DE VOLTA[\s\S]*TUDO EM DIA/);
    });

    await t.test('pauses after "still with me" and reaches the group only after three days', async () => {
      const first = await take([[tire, 1]]);
      const second = await take([[wide, 1]]);
      const createdAt = new Date('2026-12-01T12:00:00Z');
      await prisma.pendingSale.updateMany({ where: { id: { in: [first.id, second.id] } }, data: { createdAt } });
      sent.length = 0;
      await sendReminderIfDue(new Date('2026-12-02T19:00:00Z'));
      assert.deepEqual(sent, []);
      await sendReminderIfDue(new Date('2026-12-05T19:00:00Z'));
      assert.equal(sent.length, 1);
      assert.match(sent[0]!.text, /há 4 dias/);
      sent.length = 0;
      await sendReminderIfDue(new Date('2026-12-05T12:00:00Z'));
      assert.equal(sent.length, 1);
      assert.match(sent[0]!.text, /Faltam \*2\*[\s\S]*1️⃣ \*1x 175\/70 R13\*[\s\S]*2️⃣ \*1x 205\/55 R16\*/);
      // Any order: the newest first, back to the list, then the oldest.
      assert.match(await send('9'), /Não entendi/);
      assert.match(await send('2'), /1x 205\/55 R16[\s\S]*0️⃣ Escolher outro/);
      assert.match(await send('0'), /Faltam \*2\*/);
      assert.match(await send('2'), /205\/55 R16/);
      await send('1');
      assert.match(await send('cancelar'), /continua aberta[\s\S]*Faltam \*2\*/);
      assert.match(await send('1'), /1x 175\/70 R13/);
      assert.match(await send('4'), /AINDA ESTÁ COM VOCÊ[\s\S]*205\/55 R16[\s\S]*Para onde foi/);
      const paused = Object.keys((await readBossPendingState()).stillWithBossAt);
      assert.equal(paused.length, 1);
      await send('4');
      sent.length = 0;
      const morning = (days: number) => new Date(`${new Date(Date.now() + days * 86_400_000 - 3 * 3_600_000).toISOString().slice(0, 10)}T12:00:00Z`);
      await sendReminderIfDue(morning(1));
      assert.deepEqual(sent, []);
      await sendReminderIfDue(morning(2));
      assert.equal(sent.length, 1);
      assert.match(sent[0]!.text, /Faltam \*2\*/);
      await returnPendingSaleToStock(first.id, seller, 'Vendedor');
      await returnPendingSaleToStock(second.id, seller, 'Vendedor');
      assert.match(await send('1'), /TUDO EM DIA/);
    });

    await t.test('protects the boss reservation in the group and lets an administrator close it without a sale', async () => {
      await take([[tire, 1]]);
      const before = await stock(tire.id);
      await send('pendente', seller, group);
      assert.match(await send('1', seller, group), /Só \*Patrão\* ou um administrador/);
      await prisma.user.update({ where: { phone: seller }, data: { role: 'ADMIN' } });
      await send('pendente', seller, group);
      assert.match(await send('1', seller, group), /4️⃣ 🚚 Foram para a outra loja\n5️⃣ 🔧 Encerrar sem venda/);
      assert.match(await send('5', seller, group), /ENCERRADA SEM VENDA/);
      assert.equal(await stock(tire.id), before);
      assert.equal((await open()).length, 0);
      const employee = await take([[tire, 1]], {}, '5583000000077@c.us');
      await send('pendente', seller, group);
      assert.doesNotMatch(await send('1', seller, group), /outra loja|uso próprio/);
      await send('3', seller, group);
      assert.equal((await prisma.pendingSale.findUniqueOrThrow({ where: { id: employee.id } })).status, 'RETURNED');
    });

    await t.test('the monthly stock list knows the units that left without a sale', async () => {
      const { readCatalog } = await import('../src/control/stockCatalog.js');
      const product = await prisma.product.create({ data: { reference: '185/65 R15', description: 'MARCA C', stock: 9, cashPrice: 100, creditPrice: 105.8 } });
      const beforeOpening = new Date(Date.now() - 1000);
      const pending = await take([[product, 1]]);
      const movedAfter = async (countedAt: Date) => (await readCatalog(countedAt)).find((item) => item.id === product.id)?.movedAfter;
      assert.match(await send('2'), /OUTRA LOJA/);
      assert.equal(await movedAfter(beforeOpening), -1);
      // Counted after the boss took it: the list already excludes the unit.
      await prisma.pendingSale.update({ where: { id: pending.id }, data: { createdAt: new Date(beforeOpening.getTime() - 86_400_000) } });
      assert.equal(await movedAfter(beforeOpening), 0);
    });

    await t.test('denies access when WhatsApp cannot confirm the identity', async () => {
      const unknown = '770000000000123@lid';
      directoryDown = true;
      assert.equal(await send('pendente', unknown), '');
      directoryDown = false;
      assert.equal(await send('pendente', unknown), '');
    });
  } finally {
    env.bossPrivateNumber = '';
    await prisma.$disconnect();
    await rm(BOSS_PENDING_STATE_PATH, { force: true });
    await rm(PENDING_REMINDER_STATE_PATH, { force: true });
    await rm(root, { recursive: true, force: true });
  }
});
