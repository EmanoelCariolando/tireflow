import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ProductCategory } from '@prisma/client';

test('daily tips rotate by unit and only send in the current Brasília slot', async (t) => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(path.dirname(process.cwd()), path.resolve(os.tmpdir()));
  const root = await mkdtemp(path.join(os.tmpdir(), 'tireflow-daily-tips-'));
  const database = path.join(root, 'test.sqlite');
  await writeFile(database, '');
  process.env.DATABASE_URL = `file:${database.replaceAll('\\', '/')}`;
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { env: process.env, stdio: 'pipe' });
  const { prisma } = await import('../src/database/prisma.js');
  const { default: env } = await import('../src/config/env.js');
  const { DAILY_TIPS_STATE_PATH } = await import('../src/config/appPaths.js');
  const { sendDailyTipIfDue } = await import('../src/services/dailyTipsScheduler.js');
  const { whatsappClient } = await import('../src/whatsapp/client.js');
  const group = env.whatsappOfficialGroupId;
  const settings = { dailyTipsEnabled: env.dailyTipsEnabled, dailyTipsTimes: env.dailyTipsTimes, whatsappOfficialGroupId: group };
  const messages: Array<{ to: string; text: string }> = [];
  const deliver = async (to: string, text: string) => { messages.push({ to, text }); return {}; };
  const send = t.mock.method(whatsappClient, 'sendMessage', deliver);
  const command = (text: string) => text.match(/\n\nDigite: \*([^*]+)\*$/)?.[1];
  const slot = (index: number) => new Date(Date.UTC(2026, 11, 5 + Math.floor(index / 2), index % 2 ? 17 : 11, index % 2 ? 0 : 30));

  try {
    await prisma.product.createMany({ data: Object.values(ProductCategory).map((category) => ({
      category, reference: `SYNTHETIC ${category}`, description: 'Test product', stock: 1, cashPrice: 100, creditPrice: 110,
    })) });
    assert.equal(env.dailyTipsEnabled, false);
    assert.deepEqual(env.dailyTipsTimes, ['08:30', '14:00']);
    await sendDailyTipIfDue(slot(0));
    assert.deepEqual(messages, []);
    env.dailyTipsEnabled = true;

    await sendDailyTipIfDue(new Date('2026-12-04T17:01:00Z'));
    await sendDailyTipIfDue(new Date('2026-12-05T11:29:59Z'));
    assert.deepEqual(messages, []);
    await Promise.all([sendDailyTipIfDue(slot(0)), sendDailyTipIfDue(slot(0))]);
    await sendDailyTipIfDue(new Date('2026-12-05T11:30:30Z'));
    assert.deepEqual(messages, [{ to: group, text: '💡 *DICA DO TIREFLOW*\n\n🔋 Procurando uma bateria de 60 amperes?\n\nDigite: *bateria 60*' }]);
    await sendDailyTipIfDue(new Date('2026-12-05T13:00:00Z'));
    assert.equal(messages.length, 1);
    await sendDailyTipIfDue(slot(1));
    assert.equal(messages[1].text, '💡 *DICA DO TIREFLOW*\n\n🛞 Procurando um pneu de determinada medida?\n\nDigite: *175 70 14*');

    const restarted = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module'], {
      env: { ...process.env, DAILY_TIPS_ENABLED: 'true', DAILY_TIPS_TIMES: '08:30,14:00', TZ: 'UTC' },
      encoding: 'utf8', timeout: 20_000,
      input: `const { prisma } = await import('./src/database/prisma.ts');
        const { sendDailyTipIfDue } = await import('./src/services/dailyTipsScheduler.ts');
        const { whatsappClient } = await import('./src/whatsapp/client.ts');
        const messages = [];
        whatsappClient.sendMessage = async (to, text) => { messages.push({ to, text }); return {}; };
        try {
          await sendDailyTipIfDue(new Date('2026-12-05T17:00:25Z'));
          await sendDailyTipIfDue(new Date('2026-12-06T11:30:00Z'));
          console.log(JSON.stringify(messages));
        } finally { await prisma.$disconnect(); }`,
    });
    const afterRestart = JSON.parse(restarted.trim().split('\n').at(-1)!);
    assert.deepEqual(afterRestart, [{ to: group, text: '💡 *DICA DO TIREFLOW*\n\n🏍️ Procurando pneus de moto aro 14?\n\nDigite: *MT 14*' }]);
    messages.push(...afterRestart);

    for (let index = 3; index < 21; index++) await sendDailyTipIfDue(slot(index));
    assert.ok(messages.every(({ to }) => to === group));
    assert.deepEqual(messages.slice(0, 18).map(({ text }) => command(text)), [
      'bateria 60', '175 70 14', 'MT 14', 'camara', 'protetor', 'coberto', 'camara mt', 'coberto mt',
      '0 185 65 15', '0 bateria 50', '0 MT 17', '0 camara', '0 protetor', '0 coberto', '0 camara mt', '0 coberto mt',
      'MT 80/100-14', '0 MT 90/90-18',
    ]);
    assert.deepEqual(messages.slice(18).map(({ text }) => command(text)), ['bateria 50', '185 65 15', 'MT 17']);

    await t.test('configurable times and active catalog are independent of another official group', async () => {
      env.whatsappOfficialGroupId = '120363000000001@g.us';
      env.dailyTipsTimes = ['10:30', '15:45'];
      await prisma.product.updateMany({ where: { category: { not: 'TIRE' } }, data: { isActive: false } });
      messages.length = 0;
      await sendDailyTipIfDue(slot(0));
      assert.deepEqual(messages, []);
      await sendDailyTipIfDue(new Date('2026-12-05T13:30:00Z'));
      await sendDailyTipIfDue(new Date('2026-12-05T18:45:00Z'));
      assert.deepEqual(messages.map(({ text }) => command(text)), ['175 70 14', '0 185 65 15']);
      assert.ok(messages.every(({ to }) => to === env.whatsappOfficialGroupId));
      await prisma.product.updateMany({ data: { isActive: false } });
      await sendDailyTipIfDue(new Date('2026-12-06T13:30:00Z'));
      assert.equal(messages.length, 2);
    });

    await t.test('isolates send failures and starts the next slot with a different tip', async () => {
      await prisma.product.updateMany({ where: { category: 'TIRE' }, data: { isActive: true } });
      const next = new Date('2026-12-06T13:30:00Z');
      const count = send.mock.callCount();
      send.mock.mockImplementationOnce(async () => { throw new Error('Synthetic send failure'); });
      await sendDailyTipIfDue(next);
      await sendDailyTipIfDue(next);
      assert.equal(send.mock.callCount(), count + 1);
      assert.equal(command(send.mock.calls.at(-1)!.arguments[1]), '185 65 15');
      assert.equal(messages.length, 2);
      await sendDailyTipIfDue(new Date('2026-12-06T18:45:00Z'));
      assert.equal(command(messages.at(-1)!.text), '0 175 70 14');
    });
  } finally {
    Object.assign(env, settings);
    await prisma.$disconnect();
    await rm(DAILY_TIPS_STATE_PATH, { force: true });
    await rm(root, { recursive: true, force: true });
  }
});

test('every catalog example is recognized by the corresponding product search parser', async () => {
  const { DAILY_SEARCH_TIPS } = await import('../src/services/dailyTipsCatalog.js');
  const { parseBatterySearchQuery } = await import('../src/services/batteryService.js');
  const { parseMotorcycleTireCommand } = await import('../src/commands/motorcycleTireCommand.js');
  const { parseInnerTubeCommand } = await import('../src/commands/innerTubeCommand.js');
  const { parseRetreadedTireCommand } = await import('../src/commands/retreadedTireCommand.js');
  const { isTireFlapCommand } = await import('../src/commands/tireFlapCommand.js');
  const { isStandaloneTireSizeCommand } = await import('../src/commands/pneuCommand.js');
  const { isZeroStockCommand } = await import('../src/commands/menuCommand.js');
  for (const tip of DAILY_SEARCH_TIPS) {
    for (const { command } of tip.examples) {
      const query = command.replace(/^0\s+/, '');
      assert.equal(isZeroStockCommand(command), tip.id.startsWith('zero-'), command);
      const category = parseBatterySearchQuery(query) ? 'BATTERY'
        : parseMotorcycleTireCommand(command) ? 'MOTORCYCLE_TIRE'
        : isTireFlapCommand(query) ? 'TIRE_FLAP'
        : parseInnerTubeCommand(query) ?? parseRetreadedTireCommand(query)
          ?? (isStandaloneTireSizeCommand(query) ? 'TIRE' : null);
      assert.equal(category, tip.category, command);
    }
  }
});
