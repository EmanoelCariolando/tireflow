import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { Message } from 'whatsapp-web.js';

test('the boss gets one weekly purchase suggestion built from sales and shortage searches', async (t) => {
  assert.equal(path.dirname(process.cwd()), path.resolve(os.tmpdir()));
  const root = await mkdtemp(path.join(os.tmpdir(), 'tireflow-purchase-'));
  const database = path.join(root, 'test.sqlite');
  await writeFile(database, '');
  process.env.DATABASE_URL = `file:${database.replaceAll('\\', '/')}`;
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { env: process.env, stdio: 'pipe' });
  const { prisma } = await import('../src/database/prisma.js');
  const { default: env } = await import('../src/config/env.js');
  const { PURCHASE_SUGGESTION_STATE_PATH } = await import('../src/config/appPaths.js');
  const { whatsappClient } = await import('../src/whatsapp/client.js');
  const { buildPurchaseSuggestion, recordShortageSearch, sendPurchaseSuggestionIfDue } =
    await import('../src/services/purchaseSuggestionService.js');
  const { handlePneuCommand } = await import('../src/commands/pneuCommand.js');
  const { handleMotorcycleTireCommand } = await import('../src/commands/motorcycleTireCommand.js');
  const { findActiveProductsByReference } = await import('../src/services/productService.js');
  const bossNumber = env.bossPrivateNumber;
  env.bossPrivateNumber = '5583000000009';
  const boss = '5583000000009@c.us';
  t.mock.method(whatsappClient, 'getNumberId', async () => ({ _serialized: boss }));
  const sent: string[] = [];
  let failure: Error | undefined;
  t.mock.method(whatsappClient, 'sendMessage', async (to: string, text: string) => {
    assert.equal(to, boss);
    if (failure) throw failure;
    sent.push(text);
    return {};
  });
  // 28/12/2026 is a Monday; 08:00 in Brasília is 11:00 UTC.
  const monday = new Date('2026-12-28T11:00:00Z');
  const daysBefore = (days: number) => new Date(monday.getTime() - days * 86_400_000);
  let sequence = 0;

  try {
    const user = await prisma.user.create({ data: { name: 'Synthetic', phone: '5583000000001@c.us' } });
    const product = (reference: string, description: string, stock: number, category: 'TIRE' | 'MOTORCYCLE_TIRE' = 'TIRE') =>
      prisma.product.create({ data: { reference, description, stock, category, cashPrice: 100, creditPrice: 110 } });
    const sale = (productId: string, quantity: number, createdAt: Date) => prisma.movement.create({ data: {
      code: `V-${++sequence}`, type: 'SALE', productId, userId: user.id, quantity, totalValue: 100, createdAt } });

    const hot = await product('175/70 R13', 'HOT A', 2);
    await product('175/70 R13', 'HOT B', 1);
    const plenty = await product('185/65 R15', 'PLENTY', 40);
    const old = await product('195/60 R15', 'OLD SALES', 0);
    const refunded = await product('205/55 R16', 'REFUNDED', 1);
    await product('195/55 R16', 'WANTED A', 0);
    await product('195/55 R16', 'WANTED B', 1);
    await product('195/55 R16', 'WANTED C', 9);
    await product('225/45 R17', 'HALF A', 0);
    await product('225/45 R17', 'HALF B', 5);
    await product('90/90-18', 'MOTO', 0, 'MOTORCYCLE_TIRE');
    await sale(hot.id, 14, daysBefore(3));
    await sale(plenty.id, 14, daysBefore(3));
    await sale(old.id, 14, daysBefore(31));
    const undone = await sale(refunded.id, 5, daysBefore(3));
    await prisma.saleReversal.create({ data: {
      code: 'E-1', operationId: 'op', requestHash: 'h', requestJson: '{}', saleGroupCode: 'g', authorizedById: user.id,
      reason: 'test', amount: 10, items: { create: { movementId: undone.id, position: 0, quantity: 2, amount: 10, paymentDetails: '[]' } } } });

    const search = (reference: string, now: Date) => recordShortageSearch(() => findActiveProductsByReference(reference), now);
    await Promise.all([search('195/55 R16', daysBefore(2)), search('225/45 R17', daysBefore(2)), search('195/55 R16', daysBefore(2))]);
    assert.doesNotMatch((await buildPurchaseSuggestion(monday))!, /PROCURADO/, 'one day of searches is not enough');
    await search('195/55 R16', daysBefore(1));
    await search('225/45 R17', daysBefore(1));

    const text = (await buildPurchaseSuggestion(monday))!;
    assert.match(text, /\*175\/70 R13\*\nVendeu \*14\* em 30 dias\. Restam \*3\*, para uns 6 dias\./);
    assert.match(text, /\*195\/55 R16\*\nProcurado em \*2 dias\* diferentes\. \*2 das 3\* opções acabaram ou só têm 1\./);
    assert.doesNotMatch(text, /185\/65|195\/60|205\/55|225\/45/);

    await sendPurchaseSuggestionIfDue(new Date('2026-12-27T15:00:00Z'));
    await sendPurchaseSuggestionIfDue(new Date('2026-12-28T10:59:00Z'));
    assert.equal(sent.length, 0);
    failure = new Error('offline');
    await sendPurchaseSuggestionIfDue(monday);
    failure = undefined;
    await Promise.all([sendPurchaseSuggestionIfDue(monday), sendPurchaseSuggestionIfDue(monday)]);
    await sendPurchaseSuggestionIfDue(new Date('2026-12-28T15:00:00Z'));
    assert.equal(sent.length, 1);
    assert.match(sent[0], /SUGESTÃO DE COMPRA/);

    // The real searches feed the same list, and a broken state never breaks a search.
    const replies: string[] = [];
    const message = { author: 'u', from: 'c', reply: async (reply: string) => { replies.push(reply); } } as unknown as Message;
    await rm(PURCHASE_SUGGESTION_STATE_PATH);
    await writeFile(PURCHASE_SUGGESTION_STATE_PATH, 'not json');
    await handlePneuCommand(message, '195 55 16');
    await handleMotorcycleTireCommand(message, 'mt 90/90-18');
    await handleMotorcycleTireCommand(message, '0 mt 90/90-18');
    const state = JSON.parse(await readFile(PURCHASE_SUGGESTION_STATE_PATH, 'utf8'));
    assert.deepEqual(state.searches.map((item: { references: string[]; days: string[] }) => [item.references, item.days.length]),
      [[['195/55 R16'], 1], [['90/90-18'], 1]]);
    assert.match(replies[0], /WANTED B/);

    await prisma.product.updateMany({ data: { stock: 100 } });
    assert.equal(await buildPurchaseSuggestion(monday), null);
  } finally {
    env.bossPrivateNumber = bossNumber;
    await prisma.$disconnect();
    await rm(PURCHASE_SUGGESTION_STATE_PATH, { force: true });
    await rm(root, { recursive: true, force: true });
  }
});
