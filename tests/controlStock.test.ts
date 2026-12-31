import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import PDFDocument from 'pdfkit';
import { readStockPdf } from '../src/control/stockPdf.js';
import { applyStockList, createStockTask, StockChangedError, type StockTask, type StockTaskRequest } from '../src/control/stockUpdate.js';
import { ControlError, createPanelHandler } from '../src/control/server.js';

type Line = [name: string, cash: number, sold: number | '', had: number | '', entered: number | '', left: number];
const brl = (value: number) => value.toLocaleString('pt-BR', { minimumFractionDigits: 2 });

/** Same column positions as the supplier's spreadsheet. */
async function pdfWith(lines: Line[], options: { title?: string; total?: number; header?: boolean } = {}): Promise<Buffer> {
  const doc = new PDFDocument({ size: [612, 792], margin: 0 });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<void>(resolve => doc.on('end', resolve));
  doc.fontSize(9);
  const cell = (text: string, center: number, y: number) => doc.text(text, center - doc.widthOfString(text) / 2, y, { lineBreak: false });
  doc.text(options.title ?? 'ATACADAO ATUALIZADO 23/12/2026', 200, 20, { lineBreak: false });
  if (options.header !== false) {
    doc.text('PNEUS E RODAS', 14, 40, { lineBreak: false });
    cell('10 X', 340, 40); cell('6 X', 396, 40); cell('A VISTA', 455, 40);
  }
  lines.forEach(([name, cash, sold, had, entered, left], index) => {
    const y = 60 + index * 16;
    doc.text(name, 14, y, { lineBreak: false });
    cell(brl(Math.round(cash * 109.2) / 100), 346, y); cell(brl(Math.round(cash * 105) / 100), 405, y); cell(brl(cash), 463, y);
    if (sold !== '') cell(String(sold), 497, y);
    if (had !== '') cell(String(had), 519, y);
    if (entered !== '') cell(String(entered), 540, y);
    cell(String(left), 576, y);
  });
  if (options.total !== undefined) cell(brl(options.total), 579, 70 + lines.length * 16);
  doc.end();
  await done;
  return Buffer.concat(chunks);
}

test('the PDF reader checks each line and refuses another layout', async () => {
  const lines: Line[] = Array.from({ length: 20 }, (_, index) => [`P13 175/70/13 MARCA ${index}`, 200 + index, 1, 4, 2, 5]);
  lines[3] = ['P14 175/70/14 CONTA ERRADA', 300, 1, 4, 2, 9];
  lines[4] = ['P17.5 215/75/17.5 SEM MOVIMENTO', 1079, '', 12, '', 12];
  const pdf = await readStockPdf(new Uint8Array(await pdfWith(lines, { total: 100 })));
  assert.equal(pdf.rows.length, 20);
  assert.equal(pdf.listDate, '2026-12-23');
  assert.equal(pdf.printedTotal, 100);
  assert.deepEqual(pdf.rows.filter(row => row.problem).map(row => row.name), ['175/70/14 CONTA ERRADA']);
  assert.deepEqual([pdf.rows[4]!.name, pdf.rows[4]!.left, pdf.rows[4]!.cashPrice], ['215/75/17.5 SEM MOVIMENTO', 12, 1079]);
  await assert.rejects(async () => readStockPdf(new Uint8Array(await pdfWith(lines, { header: false }))), /padrão conhecido/);
  await assert.rejects(() => readStockPdf(new TextEncoder().encode('%PDF-1.4 lixo')), /abrir o PDF/);
  await assert.rejects(async () => readStockPdf(new Uint8Array(await pdfWith(lines.map(line => [...line.slice(0, 5), 99] as unknown as Line)))), /formato do PDF pode ter mudado/);
});

test('the panel takes the moment of the list from the PDF and never invents one', async () => {
  const source = await readFile('src/control/public/stock.js', 'utf8');
  const body = source.match(/function pdfCreatedAt[\s\S]*?\n}/)?.[0];
  assert.ok(body);
  const createdAt = new Function(`${body.replaceAll('\r', '')}; return pdfCreatedAt;`)() as (content: string) => Date | null;
  const iso = (value: string) => createdAt(`<< /CreationDate (${value}) >>`)?.toISOString();
  assert.equal(iso("D:20261223105853-03'00'"), '2026-12-23T13:58:53.000Z');
  assert.equal(iso("D:20261223105853-03'00"), '2026-12-23T13:58:53.000Z');
  assert.equal(iso('D:20261223135853Z'), '2026-12-23T13:58:53.000Z');
  assert.equal(createdAt('/CreationDate (D:20261223105853)')?.getHours(), 10);
  assert.equal(createdAt('/CreationDate (D:20261399105853)'), null);
  assert.equal(createdAt('%PDF-1.7'), null);
});

test('stock lists change only what was recognized or decided, in one transaction', { timeout: 120_000 }, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(path.dirname(process.cwd()), path.resolve(os.tmpdir()));
  const root = await mkdtemp(path.join(os.tmpdir(), 'tireflow-stock-list-'));
  const database = path.join(root, 'test.sqlite');
  const stateFile = path.resolve('data/stock-list-state.json');
  await writeFile(database, '');
  process.env.DATABASE_URL = `file:${database.replaceAll('\\', '/')}`;
  process.env.BRANCH_NAME = 'ATC PNEUS CONGO';
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { env: process.env, stdio: 'pipe' });
  const { prisma } = await import('../src/database/prisma.js');
  t.after(async () => { await prisma.$disconnect(); await rm(stateFile, { force: true }); await rm(root, { recursive: true, force: true }); });

  const countedAt = new Date(Date.now() - 3_600_000);
  const add = (reference: string, description: string, stock: number, extra = {}) =>
    prisma.product.create({ data: { reference, description, stock, cashPrice: 200, creditPrice: 210, stockLocation: 'W3', ...extra } });
  const plain = await add('175/70 R13', 'IRIS ECORIS', 10);
  const same = await add('175/70 R14', 'ONYX NY806', 4, { tenInstallmentPrice: 230 });
  const busy = await add('185/65 R15', 'DYNAMO MH01', 6);
  const renamed = await add('195/55 R16', 'PANGEA 10 LONAS', 3);
  const twin = await add('205/55 R16', 'KUMHO KH27', 7);
  const inactive = await add('205/60 R16', 'PARADO', 0, { isActive: false });
  const absent = await add('225/45 R17', 'FORA DA LISTA', 5);
  const user = await prisma.user.create({ data: { name: 'Amanda', phone: '5583000000011' } });
  await prisma.movement.create({ data: { code: '#V-000001', type: 'SALE', productId: busy.id, userId: user.id, quantity: 2, previousStock: 9, newStock: 7, totalValue: 400 } });
  await prisma.pendingSale.create({ data: { code: '#PD-000001', createdBy: { connect: { id: user.id } }, assignedTo: { connect: { id: user.id } }, totalValue: 200, originalTotalValue: 200, discountPercent: 0, discountAmount: 0,
    items: { create: { position: 0, product: { connect: { id: busy.id } }, reference: 'x', description: 'x', quantity: 1, cashPrice: 200, creditPrice: 210, tenInstallmentPrice: 218.4, priceType: 'CASH', unitPrice: 200, totalValue: 200, previousStock: 7, reservedStock: 6 } } } });

  const lines: Line[] = [
    ['P13 175/70/13 ECOIRIS', 200, 2, 10, '', 8],
    ['P14 175/70/14 ONIX NY-806', 200, '', 4, '', 4],
    ['P15 185/65/15 DYNAMO MH01', 200, '', 9, '', 9],
    ['P16 195/55/16 PANGEA RUNGER 10LONAS', 200, '', 3, 2, 5],
    ['P16 205/55/16 KUNHO KH27', 200, '', 7, '', 1],
    ['P16 205/55/16 KUMHO KH-27', 200, '', 7, '', 2],
    ['P16 205/60/16 PARADO', 200, '', 1, '', 1],
    ['P18 235/60/18 MARCA NOVA HT', 500, '', '', 4, 4],
  ];
  // Matched fillers keep this list recognizable as belonging to the store, and keep unreadable lines rare.
  for (let index = 0; index < 8; index += 1) {
    await add('165/70 R13', `FILLER ${index}`, 1);
    lines.push([`P13 165/70/13 FILLER ${index}`, 200, '', 1, '', 1]);
  }
  const task = createStockTask(process.cwd(), path.resolve('src/control/stockTask.ts'), ['--import', 'tsx']);
  const request = async (overrides: Partial<StockTaskRequest> = {}, rows = lines): Promise<StockTaskRequest> => ({
    pdf: (await pdfWith(rows)).toString('base64'), fileName: 'PNEUS CONGO 23.12.26.pdf', countedAt: countedAt.toISOString(), countedDay: '2026-12-23', ...overrides });
  const stockOf = async (id: string) => (await prisma.product.findUniqueOrThrow({ where: { id } })).stock;
  const base = await request();

  await assert.rejects(async () => task('preview', await request({ fileName: 'PNEUS MONTEIRO.pdf' })), /loja MONTEIRO/);
  await assert.rejects(async () => task('preview', await request({ countedAt: new Date(Date.now() + 86_400_000).toISOString() })), /futuro/);
  await assert.rejects(async () => task('preview', await request({}, lines.slice(0, 1).concat(Array.from({ length: 9 }, (_, i) => [`P20 900/20 OUTRA ${i}`, 1, '', 1, '', 1] as Line)))), /Só 1 de 10/);

  const plan = await task('preview', base);
  assert.deepEqual(plan.rows.slice(0, 8).map(row => row.status), ['ready', 'ready', 'decide', 'new', 'blocked', 'blocked', 'blocked', 'new']);
  // 9 counted, 2 sold afterwards, 1 reserved.
  assert.deepEqual(plan.rows[2]!.options.map(option => option.to), [6, 9]);
  assert.equal(plan.rows[3]!.options[0]!.productId, renamed.id);
  assert.ok(plan.absent.some(product => product.id === absent.id));
  assert.equal(await prisma.movement.count(), 1, 'preview never writes');

  const decisions: StockTaskRequest['decisions'] = [
    { index: 2, action: 'set', productId: busy.id, to: 6 },
    { index: 3, action: 'set', productId: renamed.id, to: 5 },
    { index: 7, action: 'create', reference: '235/60/18', description: 'Marca Nova HT', stockLocation: 'CG' },
  ];
  const approved = { ...base, fingerprint: plan.fingerprint, decisions };
  await assert.rejects(() => task('apply', { ...approved, decisions: decisions.slice(0, 2) }), /Falta decidir/);
  await assert.rejects(() => task('apply', { ...approved, decisions: [...decisions.slice(0, 2), { index: 7, action: 'create', reference: '175/70 R13', description: 'Ecoiris', stockLocation: null }] }), /já existe no cadastro/);
  await assert.rejects(() => task('apply', { ...approved, decisions: [decisions[0]!, decisions[1]!, { index: 7, action: 'set', productId: renamed.id, to: 5 }] }), /não vale mais|mesmo pneu/);
  await prisma.product.update({ where: { id: plain.id }, data: { stock: 9 } });
  await assert.rejects(() => task('apply', approved), (error: Error) => error instanceof StockChangedError);
  await prisma.product.update({ where: { id: plain.id }, data: { stock: 10 } });
  assert.equal(await prisma.movement.count(), 1);
  assert.equal(await stockOf(renamed.id), 3, 'a refused list changes nothing');

  const result = await task('apply', approved);
  assert.deepEqual(result, { changed: 2, unchanged: 10, created: 1, priced: 11, skipped: 3, remembered: true });
  assert.deepEqual(await Promise.all([plain, same, busy, renamed, twin, inactive, absent].map(product => stockOf(product.id))), [8, 4, 6, 5, 7, 0, 5]);
  const created = await prisma.product.findFirstOrThrow({ where: { reference: '235/60 R18' } });
  assert.deepEqual([created.description, created.stock, created.stockLocation, Number(created.cashPrice), Number(created.creditPrice), Number(created.tenInstallmentPrice), created.category],
    ['MARCA NOVA HT', 4, 'CG', 500, 525, 546, 'TIRE']);
  assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: plain.id } })).stockLocation, 'W3');
  const ten = async (id: string) => Number((await prisma.product.findUniqueOrThrow({ where: { id } })).tenInstallmentPrice);
  assert.deepEqual(await Promise.all([plain, same, twin].map(product => ten(product.id))), [218.4, 230, 0], 'only a missing 10X is filled, and only on recognized lines');
  const history = await prisma.movement.findMany({ where: { type: 'ADJUSTMENT' }, orderBy: { code: 'asc' } });
  assert.deepEqual(history.map(item => [item.previousStock, item.newStock, item.quantity]), [[10, 8, 2], [3, 5, 2], [0, 4, 4]]);
  assert.equal(await prisma.movement.count({ where: { type: 'SALE' } }), 1, 'sales, the base of commissions, stay untouched');

  const again = await task('preview', base);
  assert.ok(again.warnings.some(warning => warning.includes('já foi aplicado')));
  assert.equal(again.rows[3]!.status, 'ready', 'the owner’s link is remembered');
  assert.equal(again.rows[7]!.status, 'ready', 'a registered tire is recognized next time');
  assert.equal(again.rows[0]!.options[0]!.to, 8, 'corrections by the panel are not counted as sales');
  await assert.rejects(async () => task('preview', await request({ countedAt: new Date(countedAt.getTime() - 1000).toISOString() })), /contagem mais nova/);
});

test('the bot is stopped only while saving and always comes back', async () => {
  const run = async (options: { backup?: 'verified' | 'failed'; task?: () => Promise<never>; state?: 'online' | 'offline' }) => {
    const calls: string[] = [];
    let state = options.state ?? 'online';
    const service = {
      status: async () => ({ state, pid: null, uptimeSeconds: null, canControl: true }),
      control: async (action: 'start' | 'stop' | 'restart') => { calls.push(action); state = action === 'stop' ? 'offline' : 'online'; return { message: '' }; },
    };
    const createBackup = async () => { calls.push('backup'); return { createdAt: null, verifiedAt: null, verification: options.backup ?? 'verified' as const, photoFiles: 0 }; };
    const task = (async () => { calls.push('apply'); return options.task ? options.task() : { changed: 1, unchanged: 0, created: 0, skipped: 0, remembered: true }; }) as unknown as StockTask;
    const outcome = await applyStockList({} as StockTaskRequest, { service, createBackup, task }).catch((error: Error) => error);
    return { calls, outcome };
  };
  assert.deepEqual((await run({})).calls, ['stop', 'backup', 'apply', 'start']);
  assert.deepEqual((await run({ state: 'offline' })).calls, ['backup', 'apply']);
  const backup = await run({ backup: 'failed' });
  assert.deepEqual(backup.calls, ['stop', 'backup', 'start']);
  assert.match((backup.outcome as Error).message, /O estoque não foi alterado/);
  const changed = await run({ task: async () => { throw new StockChangedError('mudou'); } });
  assert.deepEqual(changed.calls, ['stop', 'backup', 'apply', 'start']);
  assert.ok(changed.outcome instanceof StockChangedError);
  const unknown = await run({ task: async () => { throw new Error('killed'); } });
  assert.match((unknown.outcome as Error).message, /não recebeu a confirmação/);
  assert.ok(unknown.outcome instanceof ControlError);
});

test('stock routes require the panel token, a real PDF and an explicit confirmation', async () => {
  const seen: string[] = [];
  const handler = createPanelHandler({ port: 4280, status: async () => ({}), logs: async () => [], action: async () => ({}),
    stock: { preview: async upload => { seen.push(upload.fileName); return {}; }, apply: async () => { seen.push('apply'); return {}; } } });
  const origin = 'http://127.0.0.1:4280';
  const { token } = await (await handler(new Request(`${origin}/api/session`, { headers: { host: '127.0.0.1:4280' } }))).json() as { token: string };
  const post = async (route: string, body: BodyInit, headers: Record<string, string>, key = token) =>
    (await handler(new Request(`${origin}/api/${route}`, { method: 'POST', body, headers: { host: '127.0.0.1:4280', origin, 'x-control-token': key, ...headers } }))).status;
  const upload = { 'content-type': 'application/pdf', 'x-counted-at': '2026-12-23T18:00:00.000Z', 'x-counted-day': '2026-12-23', 'x-file-name': 'Lista%20m%C3%AAs.pdf' };
  assert.equal(await post('stock-preview', '%PDF-1.7', upload, 'x'.repeat(64)), 403);
  assert.equal(await post('stock-preview', 'PK zip', upload), 400);
  assert.equal(await post('stock-preview', '%PDF-1.7', { ...upload, 'x-counted-at': 'ontem' }), 400);
  assert.equal(await post('stock-preview', `%PDF-${'x'.repeat(10 * 1024 * 1024)}`, upload), 413);
  assert.equal(await post('stock-preview', '%PDF-1.7', upload), 200);
  const json = { 'content-type': 'application/json' };
  const approval = { confirmed: true, fingerprint: 'a'.repeat(64), decisions: [{ index: 0, action: 'skip' }] };
  assert.equal(await post('stock-apply', JSON.stringify({ ...approval, confirmed: false }), json), 400);
  assert.equal(await post('stock-apply', JSON.stringify({ ...approval, decisions: [{ index: 0, action: 'delete' }] }), json), 400);
  assert.equal(await post('stock-apply', JSON.stringify(approval), json), 200);
  assert.deepEqual(seen, ['Lista mês.pdf', 'apply']);
});
