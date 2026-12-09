import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import type { Message } from 'whatsapp-web.js';

test('pending sales notify only their assignees through the private WhatsApp queue', async (t) => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(path.dirname(process.cwd()), path.resolve(os.tmpdir()));
  const root = await mkdtemp(path.join(os.tmpdir(), 'tireflow-employee-reminders-'));
  const database = path.join(root, 'test.sqlite');
  await writeFile(database, '');
  process.env.DATABASE_URL = `file:${database.replaceAll('\\', '/')}`;
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { env: process.env, stdio: 'pipe' });
  const { prisma } = await import('../src/database/prisma.js');
  const { default: env } = await import('../src/config/env.js');
  const { PENDING_REMINDER_STATE_PATH } = await import('../src/config/appPaths.js');
  const { whatsappClient } = await import('../src/whatsapp/client.js');
  const { handleIncomingMessage } = await import('../src/whatsapp/messageHandler.js');
  const { saveSaleSession } = await import('../src/utils/saleSessionStore.js');
  const { sendReminderIfDue } = await import('../src/services/pendingSaleReminderScheduler.js');
  const { sendPendingSaleEmployeeReminder } = await import('../src/services/pendingSaleEmployeeNotification.js');
  const { registerPendingSale, returnPendingSaleToStock } = await import('../src/services/pendingSaleService.js');
  const { registerSaleItems } = await import('../src/services/saleService.js');

  const group = env.whatsappOfficialGroupId;
  const branchName = env.branchName;
  const amanda = '5583000000011@lid';
  const bruno = '5583000000012@c.us';
  const seller = '5583000000013@c.us';
  const deliveries: { to: string; text: string; mentions?: string[] }[] = [];
  const attempts: string[] = [];
  const failures = new Map<string, number>();
  const groupLookup = t.mock.method(whatsappClient, 'getChatById', async (id: string) => {
    assert.equal(id, group);
    return { name: 'ATC PNEUS CONGO' };
  });
  const numberLookup = t.mock.method(whatsappClient, 'getNumberId', async () => { throw new Error('Unexpected number lookup'); });
  const sendMessage = t.mock.method(whatsappClient, 'sendMessage', async (to: string, text: string, options?: { mentions?: string[] }) => {
    attempts.push(to);
    const remaining = failures.get(to) ?? 0;
    if (remaining > 0) {
      failures.set(to, remaining - 1);
      throw new Error('Synthetic send failure');
    }
    deliveries.push({ to, text, mentions: options?.mentions });
    return {};
  });

  let nextMessage = 0;
  const send = async (body: string, mentioned?: { id: string; name: string }, chat = group, author = seller) => {
    const id = `synthetic-employee-reminder-${++nextMessage}`;
    const replies: string[] = [];
    await handleIncomingMessage({ body, author, from: chat, fromMe: false,
      id: { id, _serialized: id, remote: chat, fromMe: false },
      mentionedIds: mentioned ? [mentioned.id] : [],
      getMentions: async () => mentioned ? [{ id: { _serialized: mentioned.id }, pushname: mentioned.name }] : [],
      getContact: async () => ({ pushname: 'Synthetic Seller' }),
      reply: async (reply: string) => { replies.push(reply); },
    } as unknown as Message);
    return replies.join('\n');
  };
  const waitFor = async (condition: () => boolean | Promise<boolean>) => {
    for (let attempt = 0; attempt < 300; attempt++) {
      if (await condition()) return;
      await delay(10);
    }
    assert.fail('Expected queued private notification to finish');
  };

  try {
    const tire = await prisma.product.create({ data: { reference: '225/55 R18', description: 'SPEED MAX 98V', stock: 10, cashPrice: 100, creditPrice: 110 } });
    const battery = await prisma.product.create({ data: { reference: 'M60GD', description: '60AH', category: 'BATTERY', stock: 5, cashPrice: 100, creditPrice: 110 } });
    const other = await prisma.product.create({ data: { reference: '175/70 R14', description: 'PNEU BRUNO', stock: 5, cashPrice: 100, creditPrice: 110 } });
    const openPending = async (product: typeof tire, quantity: number, assignee: { id: string; name: string }) => {
      saveSaleSession({ userId: seller, chatId: group, step: 'awaiting_payment', productId: product.id,
        reference: product.reference, description: product.description, category: product.category, priceType: 'À vista',
        quantity, cashPrice: 100, creditPrice: 110, unitPrice: 100, totalValue: 100 * quantity, updatedAt: Date.now() });
      assert.match(await send('8'), /RESPONSÁVEL PELA PENDÊNCIA/);
      assert.match(await send(`@${assignee.name}`, assignee), /PENDÊNCIA — CONFIRMAR/);
      assert.match(await send('confirmar'), /PENDÊNCIA REGISTRADA/);
      return prisma.pendingSale.findFirstOrThrow({ where: { items: { some: { productId: product.id } } },
        orderBy: { code: 'desc' }, include: { assignedTo: true } });
    };

    const first = await openPending(tire, 2, { id: amanda, name: 'Amanda' });
    await waitFor(() => deliveries.length === 1);
    assert.equal(deliveries[0].to, amanda);
    assert.match(deliveries[0].text, /Olá, Amanda! Você possui \*1 venda pendente de confirmação\.\*/);
    assert.match(deliveries[0].text, /🛞 \*2x 225\/55 R18 — SPEED MAX 98V\*/);
    assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: tire.id } })).stock, 8);
    const second = await openPending(battery, 1, { id: amanda, name: 'Amanda' });
    await waitFor(() => deliveries.length === 2);
    assert.match(deliveries[1].text, /2 vendas pendentes/);
    assert.match(deliveries[1].text, /SPEED MAX 98V/);
    assert.match(deliveries[1].text, /🔋 \*1x M60GD — 60AH\*/);
    await sendPendingSaleEmployeeReminder(second.assignedTo, { pendingSaleId: second.id });
    assert.equal(deliveries.length, 2);

    failures.set(bruno, 2);
    const third = await openPending(other, 1, { id: bruno, name: 'Bruno' });
    await waitFor(async () => attempts.filter((to) => to === bruno).length === 2 &&
      await prisma.pendingReminderDelivery.count({ where: { eventKey: `sale:${third.id}` } }) === 0);
    assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: other.id } })).stock, 4);
    assert.equal((await prisma.pendingSale.findUniqueOrThrow({ where: { id: third.id } })).status, 'OPEN');
    assert.equal(deliveries.length, 2);
    await prisma.pendingSale.update({ where: { id: first.id }, data: { createdAt: new Date('2026-11-19T12:32:00Z') } });
    await prisma.pendingSale.update({ where: { id: second.id }, data: { createdAt: new Date('2026-12-04T14:16:00Z') } });

    deliveries.length = 0;
    attempts.length = 0;
    await sendReminderIfDue(new Date('2026-12-05T11:59:59Z'));
    await sendReminderIfDue(new Date('2026-12-05T12:30:00Z'));
    assert.deepEqual(attempts, []);
    failures.set(bruno, 2);
    const morning = new Date('2026-12-05T12:00:00Z');
    await Promise.all([sendReminderIfDue(morning), sendReminderIfDue(morning)]);
    assert.deepEqual(deliveries.map((entry) => entry.to), [amanda]);
    assert.equal(deliveries.find((entry) => entry.to === amanda)?.text, [
      '⏳ *LEMBRETE DE PENDÊNCIAS*',
      'Olá, Amanda! Você possui *2 vendas pendentes de confirmação.*',
      '🛞 *2x 225/55 R18 — SPEED MAX 98V*\n📅 Pendente desde: 19/11 às 09:32',
      '🔋 *1x M60GD — 60AH*\n📅 Pendente desde: 04/12 às 11:16',
      'Digite *pendente* no grupo *ATC PNEUS CONGO*, selecione o produto e informe a situação.',
    ].join('\n\n'));
    assert.equal(groupLookup.mock.calls.every((call) => call.arguments[0] === group), true);
    await sendReminderIfDue(new Date('2026-12-05T12:00:30Z'));
    assert.deepEqual(deliveries.map((entry) => entry.to), [amanda, bruno]);
    assert.match(deliveries.at(-1)!.text, /Olá, Bruno!.*1 venda pendente/);
    assert.match(deliveries.at(-1)!.text, /PNEU BRUNO/);
    assert.doesNotMatch(deliveries.at(-1)!.text, /Amanda|M60GD|R\$/);
    assert.equal(numberLookup.mock.callCount(), 0);

    attempts.length = 0;
    failures.set(group, 1);
    const afternoon = new Date('2026-12-05T19:00:00Z');
    await sendReminderIfDue(afternoon);
    assert.deepEqual(attempts, [group]);
    assert.equal(deliveries.length, 2);
    await sendReminderIfDue(afternoon);
    assert.deepEqual(deliveries.map((entry) => entry.to), [amanda, bruno, group]);
    assert.deepEqual(deliveries[2].mentions, [amanda, bruno]);
    assert.match(deliveries[2].text, /Existem \*3 vendas em aberto\*/);

    const restart = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module'], {
      env: { ...process.env, TZ: 'UTC' }, encoding: 'utf8', timeout: 20_000,
      input: `const { prisma } = await import('./src/database/prisma.ts');
        const { sendReminderIfDue } = await import('./src/services/pendingSaleReminderScheduler.ts');
        const { sendPendingSaleEmployeeReminder } = await import('./src/services/pendingSaleEmployeeNotification.ts');
        const { whatsappClient } = await import('./src/whatsapp/client.ts');
        let sent = 0;
        whatsappClient.sendMessage = async () => { sent++; return {}; };
        whatsappClient.getChatById = async () => ({ name: 'ATC PNEUS CONGO' });
        try {
          const pending = await prisma.pendingSale.findUniqueOrThrow({ where: { code: '#PD-000001' }, include: { assignedTo: true } });
          await sendPendingSaleEmployeeReminder(pending.assignedTo, { pendingSaleId: pending.id });
          await sendReminderIfDue(new Date('2026-12-05T12:00:30Z'));
          await sendReminderIfDue(new Date('2026-12-05T19:00:30Z'));
          console.log(sent);
        } finally { await prisma.$disconnect(); }`,
    });
    assert.equal(restart.trim().split('\n').at(-1), '0');

    await send('pendente');
    await send('1');
    assert.match(await send('2'), /PENDÊNCIA MANTIDA/);
    await send('pendente');
    await send('2');
    assert.match(await send('3'), /PENDÊNCIA ENCERRADA/);
    await registerSaleItems({ items: [{ productId: other.id, quantity: 1, unitPrice: 100, totalValue: 100 }],
      sellerPhone: bruno, sellerName: 'Bruno', totalValue: 100, paymentMethod: 'PIX', pendingSaleId: third.id });

    deliveries.length = 0;
    await sendReminderIfDue(new Date('2026-12-06T12:00:00Z'));
    assert.deepEqual(deliveries.map((entry) => entry.to), [amanda]);
    assert.match(deliveries[0].text, /1 venda pendente.*\n\n🛞/);
    assert.doesNotMatch(deliveries[0].text, /M60GD|Bruno/);
    await sendReminderIfDue(new Date('2026-12-06T19:00:00Z'));
    assert.deepEqual(deliveries.map((entry) => entry.to), [amanda, group]);
    assert.deepEqual(deliveries[1].mentions, [amanda]);

    await returnPendingSaleToStock(first.id, seller, 'Synthetic Seller');
    deliveries.length = 0;
    await sendReminderIfDue(new Date('2026-12-07T12:00:00Z'));
    await sendReminderIfDue(new Date('2026-12-07T19:00:00Z'));
    assert.deepEqual(deliveries, []);
    assert.equal(await send('pendente', undefined, amanda, amanda), '');

    await t.test('uses the unit fallback name and preserves the claim when WhatsApp never acknowledges the send', async (timeoutTest) => {
      env.whatsappOfficialGroupId = '120363000000001@g.us';
      env.branchName = 'ATC PNEUS MONTEIRO';
      const pending = await registerPendingSale({
        items: [{ productId: tire.id, reference: tire.reference, description: tire.description, quantity: 1,
          cashPrice: 100, creditPrice: 110, unitPrice: 100, totalValue: 100, priceType: 'À vista' }],
        createdByPhone: seller, createdByName: 'Synthetic Seller', assignedPhone: amanda, assignedName: 'Amanda', totalValue: 100,
      });
      groupLookup.mock.mockImplementation(async () => { throw new Error('Synthetic group name unavailable'); });
      const dispatch = Promise.withResolvers<string>();
      const lateAck = Promise.withResolvers<object>();
      let sendCount = 0;
      sendMessage.mock.mockImplementation(async (destination: string, body: string) => {
        assert.equal(destination, amanda);
        sendCount++;
        dispatch.resolve(body);
        return lateAck.promise;
      });
      timeoutTest.mock.timers.enable({ apis: ['setTimeout'] });
      try {
        const event = { pendingSaleId: pending.id };
        const attempt = assert.rejects(sendPendingSaleEmployeeReminder(pending.assignedTo, event), /timed out/);
        assert.match(await dispatch.promise, /no grupo \*ATC PNEUS MONTEIRO\*/);
        timeoutTest.mock.timers.tick(20_000);
        await attempt;
        await sendPendingSaleEmployeeReminder(pending.assignedTo, event);
        assert.equal(sendCount, 1);
      } finally {
        lateAck.resolve({});
        timeoutTest.mock.timers.reset();
      }
    });
  } finally {
    env.whatsappOfficialGroupId = group;
    env.branchName = branchName;
    await prisma.$disconnect();
    await rm(PENDING_REMINDER_STATE_PATH, { force: true });
    await rm(root, { recursive: true, force: true });
  }
});
