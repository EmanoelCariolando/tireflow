import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { extractText, getDocumentProxy } from 'unpdf';
import type { MessageMedia } from 'whatsapp-web.js';

test('day 20 sends only each employee’s own finalized commission in private', async (t) => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(path.dirname(process.cwd()), path.resolve(os.tmpdir()));
  const root = await mkdtemp(path.join(os.tmpdir(), 'tireflow-employee-commissions-'));
  const database = path.join(root, 'test.sqlite');
  await writeFile(database, '');
  process.env.DATABASE_URL = `file:${database.replaceAll('\\', '/')}`;
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { env: process.env, stdio: 'pipe' });
  const { prisma } = await import('../src/database/prisma.js');
  const { default: env } = await import('../src/config/env.js');
  const { DATA_DIRECTORY, MONTHLY_REPORT_STATE_PATH } = await import('../src/config/appPaths.js');
  const { closeFinancialMonth, markClosingCommissionPaid, previewFinancialClosing } = await import('../src/services/financialService.js');
  const { sendReportsIfDue } = await import('../src/services/monthlyReportScheduler.js');
  const { sendEmployeeCommissionsForPeriod } = await import('../src/services/monthlyEmployeeCommissionService.js');
  const { whatsappClient } = await import('../src/whatsapp/client.js');

  const pdfs: { to: string; name: string; caption: string; text: string }[] = [];
  const readPdf = async (to: string, media: MessageMedia, caption = '') => {
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(Buffer.from(media.data, 'base64'))), { mergePages: true });
    pdfs.push({ to, name: media.filename ?? '', caption, text: text.replace(/\s+/g, ' ') });
  };
  const period = '2026-11';
  const due = new Date('2026-12-20T11:00:00Z');
  const amanda = '5583000000011@lid';
  const bruno = '5583000000012@c.us';
  const boss = '5583000000099@c.us';
  const originalEnv = { monthlyReportTime: env.monthlyReportTime, bossPrivateNumber: env.bossPrivateNumber };
  env.monthlyReportTime = '08:00';
  env.bossPrivateNumber = boss.split('@')[0];
  const delivered: { to: string; text: string }[] = [];
  const attempted: string[] = [];
  let bossFails = true;
  let brunoFailures = 2;
  t.mock.method(whatsappClient, 'getNumberId', async () => ({ _serialized: boss }));
  t.mock.method(whatsappClient, 'sendMessage', async (to: string, text: string | MessageMedia, options?: { caption?: string }) => {
    attempted.push(to);
    if (to === boss && bossFails) throw new Error('Synthetic owner send failure');
    if (to === bruno && brunoFailures > 0) {
      brunoFailures--;
      throw new Error('Synthetic employee send failure');
    }
    if (typeof text === 'string') delivered.push({ to, text });
    else await readPdf(to, text, options?.caption);
    return {};
  });
  t.mock.timers.enable({ apis: ['Date'], now: due });

  try {
    await mkdir(path.dirname(MONTHLY_REPORT_STATE_PATH), { recursive: true });
    await writeFile(MONTHLY_REPORT_STATE_PATH, JSON.stringify({ periodKey: period, sentParts: 2, completed: true }));
    const admin = await prisma.user.create({ data: { name: 'Admin', phone: boss, role: 'ADMIN' } });
    const product = await prisma.product.create({ data: {
      reference: 'SYNTHETIC', description: 'Synthetic commission item', cashPrice: 100, creditPrice: 100,
    } });
    const addSale = (sellerId: string, rate: number, total: number, code: string) => prisma.movement.create({ data: {
      code, userId: sellerId, productId: product.id, type: 'SALE', quantity: 1,
      totalValue: total, commissionPercent: rate, createdAt: new Date(`${period}-25T15:00:00Z`),
    } });
    const user = (name: string, phone: string, isActive = true) => prisma.user.create({ data: { name, phone, isActive } });
    const first = await user('Amanda', amanda);
    const second = await user('Bruno', bruno);
    const inactive = await user('Inactive', '5583000000013@c.us', false);
    const group = await user('Group', '120363000000001@g.us');
    const zero = await user('Zero', '5583000000014@lid');
    await addSale(first.id, 1, 500, 'TEST-1');
    await addSale(first.id, 2, 2000, 'TEST-2');
    await addSale(second.id, 2, 600, 'TEST-3');
    await addSale(inactive.id, 1, 1200, 'TEST-4');
    await addSale(group.id, 1, 1400, 'TEST-5');
    await addSale(zero.id, 0, 100, 'TEST-6');

    await sendReportsIfDue(new Date('2026-12-20T10:59:59Z'));
    assert.deepEqual(attempted, []);
    await sendReportsIfDue(due);
    assert.deepEqual(attempted, [boss, boss]);
    assert.deepEqual(delivered, []);

    const closing = await previewFinancialClosing(admin.phone, period);
    const closed = await closeFinancialMonth(admin.phone, period, closing.hash);
    await Promise.all([sendReportsIfDue(due), sendReportsIfDue(due)]);
    assert.deepEqual(delivered.map(entry => entry.to), [amanda]);
    assert.match(delivered[0].text, /SUA COMISSÃO — 11\/2026/);
    assert.match(delivered[0].text, /\*Amanda\*\nComissão de 2%: R\$40,00\nComissão de 1%: R\$5,00\n/);
    assert.match(delivered[0].text, /Comissão total: \*R\$45,00\*/);
    assert.match(delivered[0].text, /\*Pagamento aguardando registro\.\*/);
    assert.doesNotMatch(delivered[0].text, /Bruno|Inactive|Group|TOTAL DA EQUIPE|R\$12,00/);
    assert.equal(attempted.filter(to => to === bruno).length, 2);
    assert.deepEqual(pdfs.map(({ to, name }) => [to, name]), [[amanda, 'Suas vendas e comissão 11-2026.pdf']]);
    assert.match(pdfs[0].text, /Suas vendas e comissão Amanda .*Mês fechado.*R\$ 45,00/);
    assert.match(pdfs[0].caption, /SUAS VENDAS — 11\/2026[\s\S]*vendas que geraram a sua comissão/);
    assert.match(pdfs[0].text, /TEST-1 .*R\$ 500,00 1% R\$ 5,00.*TEST-2 .*R\$ 2\.000,00 2% R\$ 40,00/);
    assert.doesNotMatch(pdfs[0].text, /Bruno|Inactive|Group|TEST-[3-6]|Resumo por vendedor/);

    const retryAt = new Date('2026-12-21T01:30:00Z');
    t.mock.timers.setTime(retryAt.getTime());
    const closingSellers = await prisma.financialClosingSeller.findMany({ where: { closingId: closed.id }, orderBy: { sellerId: 'asc' } });
    await markClosingCommissionPaid(admin.phone, period, closingSellers.findIndex(row => row.sellerId === second.id) + 1);
    bossFails = false;
    await sendReportsIfDue(retryAt);
    assert.equal(delivered.filter(({ to }) => to === amanda).length, 1);
    const brunoMessage = delivered.find(({ to }) => to === bruno)?.text ?? '';
    assert.match(brunoMessage, /\*Bruno\*\nComissão de 2%: R\$12,00\n💰/);
    assert.match(brunoMessage, /\*Pagamento registrado em 20\/12\/2026\.\*/);
    assert.doesNotMatch(brunoMessage, /Amanda|TOTAL DA EQUIPE|R\$45,00/);
    assert.ok(delivered.find(({ to }) => to === boss)?.text.endsWith(closed.commissionText));
    assert.ok(attempted.every(to => [amanda, bruno, boss].includes(to)));

    assert.equal(pdfs.filter(({ to }) => to === amanda).length, 1);
    assert.match(pdfs.find(({ to }) => to === bruno)?.text ?? '', /TEST-3 .*R\$ 600,00 2% R\$ 12,00/);
    const bossPdf = pdfs.find(({ to }) => to === boss)!;
    assert.equal(bossPdf.name, 'Vendas das comissões 11-2026.pdf');
    assert.match(bossPdf.text, /Vendas das comissões .*R\$ 83,00.*R\$ 5\.800,00.*Resumo por vendedor/);
    assert.match(bossPdf.caption, /^🏢 .+\n\n📄 \*VENDAS DAS COMISSÕES — 11\/2026\*/);
    for (let index = 1; index <= 6; index++) assert.match(bossPdf.text, new RegExp(`TEST-${index}`));

    // A commission sent before the PDF existed left an empty marker and must stay quiet.
    const markers = path.join(DATA_DIRECTORY, 'commission-employee-deliveries');
    const before = attempted.length;
    for (const marker of await readdir(markers)) await writeFile(path.join(markers, marker), '');
    assert.equal(await sendEmployeeCommissionsForPeriod(period), true);
    assert.equal(attempted.length, before);

    const restarted = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module'], {
      env: { ...process.env, TZ: 'UTC', MONTHLY_REPORT_TIME: '08:00', MONTHLY_COMMISSION_PERCENT: '2' },
      encoding: 'utf8', timeout: 20_000,
      input: `const { prisma } = await import('./src/database/prisma.ts');
        const { isCommissionReportDue, sendReportsIfDue } = await import('./src/services/monthlyReportScheduler.ts');
        const { whatsappClient } = await import('./src/whatsapp/client.ts');
        const attempted = [];
        whatsappClient.sendMessage = async (to) => { attempted.push(to); return {}; };
        try {
          const date = new Date('2026-12-20T11:00:00Z');
          if (!isCommissionReportDue(date, '08:00')) throw new Error('Expected the Brasília slot');
          await sendReportsIfDue(date);
          console.log(JSON.stringify(attempted));
        } finally { await prisma.$disconnect(); }`,
    });
    assert.deepEqual(JSON.parse(restarted.trim().split('\n').at(-1)!), []);
  } finally {
    Object.assign(env, originalEnv);
    t.mock.timers.reset();
    await prisma.$disconnect();
    await rm(root, { recursive: true, force: true });
  }
});
