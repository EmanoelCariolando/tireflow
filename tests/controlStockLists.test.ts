import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import PDFDocument from 'pdfkit';
import { readStockPdf } from '../src/control/stockPdf.js';
import { createStockTask, type StockTaskRequest } from '../src/control/stockUpdate.js';

type Line = [name: string, cash: number | null, sold: number | '', had: number | '', left: number | '', place?: string];
const brl = (value: number) => value.toLocaleString('pt-BR', { minimumFractionDigits: 2 });
/** Column centers of the two spreadsheets: credit, cash, sold, had, left, location. */
const CENTERS = { motorcycle: [385, 427, 459, 477, 507, 540], tubes: [284, 327, 356, 373, 430, 480] };

async function pdfWith(kind: keyof typeof CENTERS, title: string, lines: Line[], total: number): Promise<string> {
  const doc = new PDFDocument({ size: [612, 792], margin: 0 });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<void>(resolve => doc.on('end', resolve));
  doc.fontSize(8).text(title, 47, 20, { lineBreak: false });
  const cell = (text: string, column: number, y: number) => text && doc.text(text, CENTERS[kind][column]! - doc.widthOfString(text) / 2, y, { lineBreak: false });
  lines.forEach(([name, cash, sold, had, left, place], index) => {
    const y = 40 + index * 16;
    if (name) doc.text(name, 39, y, { lineBreak: false });
    cell(cash === null ? '-' : brl(Math.round(cash * 105.8) / 100), 0, y);
    if (cash !== null) cell(brl(cash), 1, y);
    cell(String(sold), 2, y); cell(String(had), 3, y); cell(String(left), 4, y); cell(place ?? '', 5, y);
  });
  cell(brl(total), 4, 48 + lines.length * 16);
  doc.end();
  await done;
  return Buffer.concat(chunks).toString('base64');
}

test('motorcycle tires and tubes enter a store that never had them, each with its own list', { timeout: 120_000 }, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(path.dirname(process.cwd()), path.resolve(os.tmpdir()));
  const root = await mkdtemp(path.join(os.tmpdir(), 'tireflow-stock-kinds-'));
  const database = path.join(root, 'test.sqlite');
  await writeFile(database, '');
  process.env.DATABASE_URL = `file:${database.replaceAll('\\', '/')}`;
  process.env.BRANCH_NAME = 'ATC PNEUS MONTEIRO';
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { env: process.env, stdio: 'pipe' });
  // controlStock.test runs at the same time; each needs its own data/stock-list-state.json.
  const installation = path.resolve('stock-kinds');
  await cp('src', path.join(installation, 'src'), { recursive: true });
  await mkdir(path.join(installation, 'data'));
  const { prisma } = await import('../src/database/prisma.js');
  t.after(async () => { await prisma.$disconnect(); await rm(installation, { recursive: true, force: true }); await rm(root, { recursive: true, force: true }); });
  const tire = await prisma.product.create({ data: { reference: '90/90 R18', description: 'CRUISER', stock: 9, cashPrice: 1, creditPrice: 1 } });

  const task = createStockTask(process.cwd(), path.join(installation, 'src/control/stockTask.ts'), ['--import', 'tsx']);
  const later = new Date(Date.now() - 3_600_000);
  const request = (pdf: string, minutes = 0, fileName = 'PNEUS MONTEIRO 30.12.26.pdf'): StockTaskRequest =>
    ({ pdf, fileName, countedAt: new Date(later.getTime() - minutes * 60_000).toISOString(), countedDay: '2026-12-30' });

  const motorcycles: Line[] = [
    ['PNEU MT 17 110/90/17 M/C 60P MARCA (TRASEIRO)', 289, '', 3, 3, 'CG'],
    ['PNEU MT 14 80/100 x 14 ST200', 189, '', '', 0, '-'],
    ['PNEU MT 18 MODELO CB015 90/90/18 M/C 57P', 150, 3, 5, 2, 'W3'],
    ['PNEU MT 17 275/17 M/C 47P', 189, '', '', ''],
    ['PNEU MT 18 90/90/18 CRUISER', 149, '', 1, 1],
  ];
  const motorcycleRequest = request(await pdfWith('motorcycle', 'PNEUS MOTOS MONTEIRO 30/12/2026', motorcycles, 6));
  const first = await task('preview', motorcycleRequest);
  assert.deepEqual(first.rows.map(row => [row.fresh, row.create!.reference, row.create!.description, row.left, row.create!.stockLocation]), [
    [true, '110/90-17', 'M/C 60P MARCA (TRASEIRO)', 3, 'CG'], [true, '80/100-14', 'ST200', 0, null],
    [true, '90/90-18', 'MODELO CB015 M/C 57P', 2, 'W3'], [true, '2.75-17', 'M/C 47P', 0, null], [true, '90/90-18', 'CRUISER', 1, null],
  ]);
  assert.deepEqual([first.currentStock, first.sum, first.absent, first.warnings], [0, 6, [], ['Este PDF não traz o preço 10X. O painel calculou: à vista + 9,2%.']], 'car tires are another list');
  assert.deepEqual(first.rows.map(row => row.create!.tenInstallmentPrice), [315.59, 206.39, 163.8, 206.39, 162.71]);
  const registerAll = (plan: typeof first): StockTaskRequest['decisions'] => plan.rows.filter(row => row.create).map(({ index, create }) =>
    ({ index, action: 'create', reference: create!.reference, description: create!.description, stockLocation: create!.stockLocation }));
  assert.equal((await task('apply', { ...motorcycleRequest, fingerprint: first.fingerprint, decisions: registerAll(first) })).created, 5);
  const saved = await prisma.product.findFirstOrThrow({ where: { reference: '110/90-17' } });
  assert.equal(Number(saved.tenInstallmentPrice), 315.59);
  // Registered before the panel calculated it: reading the same list again offers the 10X.
  await prisma.product.update({ where: { id: saved.id }, data: { tenInstallmentPrice: null } });
  const offered = (await task('preview', motorcycleRequest)).rows.map(row => row.options[0]?.ten);
  assert.deepEqual(offered, [315.59, undefined, undefined, undefined, undefined]);

  const tubes: Line[] = [
    ['CAM MOTO 18 80/100 MARCA', 20, 1, 10, 9, 'CG/P.MAIS'],
    ['', null, '', '', 0],
    ['CAM CARRO 16.5', 139, '', 1, 1, 'CGW3'],
    ['CAM AGRICOLA 14.00R24 TR179A', 459, '', 1, 4, 'CG/W3'],
    ['PROTETOR 16', 49, '', 5, 5, 'OUTRO'],
    ['MANCAL PRA GRADE', 699, 2, 3, 1, 'W3'],
  ];
  const tubesPdf = await pdfWith('tubes', 'CAMARAS AGRI. E MOTO CONGO/P.MAIS/W3. 30/12/26', tubes, 20);
  // Older than the motorcycle list on purpose: one list does not close the calendar of the other.
  const tubesRequest = request(tubesPdf, 5);
  const second = await task('preview', tubesRequest);
  assert.deepEqual(second.rows.map(row => [row.status, row.fresh ?? false, row.create?.category, row.create?.stockLocation]), [
    ['new', true, 'MOTORCYCLE_INNER_TUBE', 'CG / PMAIS'], ['new', true, 'INNER_TUBE', 'CG / W3'],
    ['new', false, 'INNER_TUBE', 'CG / W3'], ['new', true, 'TIRE_FLAP', null], ['blocked', false, undefined, undefined],
  ]);
  assert.match(second.rows[2]!.reason!, /conta não fecha/);
  assert.deepEqual([second.sum, second.warnings], [20, []]);
  const wrongPlace = registerAll(second)!.map(decision => ({ ...decision, stockLocation: 'CG / LUA' }));
  await assert.rejects(() => task('apply', { ...tubesRequest, fingerprint: second.fingerprint, decisions: wrongPlace }), /Local de estoque inválido/);
  assert.deepEqual(await task('apply', { ...tubesRequest, fingerprint: second.fingerprint, decisions: registerAll(second) }),
    { changed: 0, unchanged: 0, created: 4, priced: 0, skipped: 1, remembered: true });
  assert.equal(await prisma.product.count({ where: { category: { in: ['INNER_TUBE', 'MOTORCYCLE_INNER_TUBE', 'TIRE_FLAP'] }, tenInstallmentPrice: null } }), 4);
  const tube = await prisma.product.findFirstOrThrow({ where: { category: 'MOTORCYCLE_INNER_TUBE' } });
  assert.deepEqual([tube.description, tube.stock, tube.stockLocation, Number(tube.cashPrice), Number(tube.creditPrice)], ['CAM MOTO 18 80/100 MARCA', 9, 'CG / PMAIS', 20, 21.16]);
  assert.match(tube.reference, /^CAM-MOTO-18-80-100-MARCA-[0-9A-F]{8}$/);
  assert.equal((await prisma.product.findFirstOrThrow({ where: { category: 'TIRE_FLAP' } })).reference, 'PROTETOR-16');

  for (const [again, count] of [[await task('preview', motorcycleRequest), 5], [await task('preview', tubesRequest), 3]] as const) {
    assert.equal(again.rows.filter(row => row.status === 'ready').length, count, 'the next list recognizes everything');
    assert.ok(again.warnings.some(warning => warning.includes('já foi aplicado')));
  }
  await assert.rejects(async () => task('preview', request(await pdfWith('motorcycle', 'PNEUS MOTOS CONGO 30/12/2026', motorcycles, 6), 0, 'MOTOS.pdf')), /loja CONGO/);
  await assert.rejects(async () => task('preview', request(await pdfWith('motorcycle', 'PNEUS MOTOS 30/12/2026', Array.from({ length: 8 }, (_, i) => [`PNEU MT 21 90/90/21 OUTRO ${i}`, 9, '', 1, 1]), 8))), /Só 0 de 8/);
  assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: tire.id } })).stock, 9);
});

test('the Monteiro tire list is read with its 10 X price, place and side notes', async () => {
  const doc = new PDFDocument({ size: [612, 842], margin: 0 });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<void>(resolve => doc.on('end', resolve));
  doc.fontSize(8);
  const centers = [300, 354, 410, 442, 464, 507, 536];
  const line = (y: number, name: string, ...cells: string[]) => {
    if (name) doc.text(name, 5, y, { lineBreak: false });
    cells.forEach((text, column) => text && doc.text(text, centers[column]! - doc.widthOfString(text) / 2, y, { lineBreak: false }));
  };
  doc.text('MONTEIRO 30/12/2026', 208, 20, { lineBreak: false });
  line(40, '', '10 X', '6 X', 'A VISTA');
  line(56, 'P13 165/70/13 ECOIRIS', '337,43', '324,45', '309,00', '3', '5', '2', 'CG');
  line(72, 'P17.5 215/75/17.5 DIRECIONAL ROADX RH 621', '1.090,91', '1.048,95', '999,00', '', '4', '4', 'P.MAIS');
  line(88, 'P18 265/60/18 ATLAS TIRE AT760 114H', '-', '-', '', '', '', '0');
  line(104, 'P15 195/65/15 CONTA ERRADA', '337,43', '324,45', '309,00', '1', '5', '5');
  line(120, 'RODAS');
  line(136, 'RODA 22.5X7.50 8 FUROS SPM', '763,31', '733,95', '699,00', '', '4', '4', 'W3');
  line(152, '', '', '', '', '', '', '0');
  line(168, '', '', '', '', '', '', '###');
  doc.addPage().fontSize(8);
  for (const [text, x] of [['-', 54], ['4', 198], ['4', 277], ['27/05/2024', 320], ['NOVO', 377]] as const) doc.text(text, x, 40, { lineBreak: false });
  doc.end();
  await done;
  const pdf = await readStockPdf(new Uint8Array(Buffer.concat(chunks)));
  assert.deepEqual([pdf.kind, pdf.listDate, pdf.title, pdf.printedTotal], ['tires', '2026-12-30', 'MONTEIRO 30/12/2026', null]);
  assert.deepEqual(pdf.rows.map(row => [row.name, row.tenInstallmentPrice, row.creditPrice, row.cashPrice, row.left, row.stockLocation, !!row.problem]), [
    ['165/70/13 ECOIRIS', 337.43, 324.45, 309, 2, 'CG', false],
    ['215/75/17.5 DIRECIONAL ROADX RH 621', 1090.91, 1048.95, 999, 4, 'PMAIS', false],
    ['265/60/18 ATLAS TIRE AT760 114H', 0, 0, 0, 0, null, true],
    ['195/65/15 CONTA ERRADA', 337.43, 324.45, 309, 5, null, true],
    ['RODA 22.5X7.50 8 FUROS SPM', 763.31, 733.95, 699, 4, 'W3', false],
  ]);
});
