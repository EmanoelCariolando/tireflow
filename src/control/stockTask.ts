import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { MovementType } from '@prisma/client';
import { PROJECT_ROOT } from '../config/appPaths.js';
import env from '../config/env.js';
import { resolveSqliteDatabasePath } from '../database/databasePath.js';
import { withDatabaseMaintenanceLock } from '../database/maintenanceLock.js';
import { disconnectPrisma, prisma } from '../database/prisma.js';
import { movementRepository } from '../repositories/movementRepository.js';
import { userRepository } from '../repositories/userRepository.js';
import { generateMovementCode } from '../utils/generateMovementCode.js';
import { normalizeStockLocation, parseStockLocationChoice } from '../utils/stockLocation.js';
import { PANEL_USER, readCatalog } from './stockCatalog.js';
import { readStockPdf, StockListError, type StockListKind } from './stockPdf.js';
import { buildStockPlan, resolveStockPlan, StockPlanError, type RememberedNames } from './stockPlan.js';
import type { StockPreview, StockResult, StockTaskRequest } from './stockUpdate.js';

const STATE_FILE = path.join(PROJECT_ROOT, 'data', 'stock-list-state.json');
const UNITS = ['CONGO', 'MONTEIRO'];

interface Applied { hash: string; countedAt: string; appliedAt: string }
/** `last` is the tire list; the others came later and each one has its own calendar. */
interface State { names: RememberedNames; last: Applied | null; others?: Partial<Record<StockListKind, Applied>> }

async function readState(): Promise<State> {
  let text: string;
  try { text = await readFile(STATE_FILE, 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { names: {}, last: null };
    throw error;
  }
  const state = JSON.parse(text) as State;
  if (!state || typeof state.names !== 'object' || !state.names) throw new Error('Invalid stock list state.');
  return state;
}

async function prepare(request: StockTaskRequest) {
  const bytes = new Uint8Array(Buffer.from(request.pdf, 'base64'));
  const hash = createHash('sha256').update(bytes).digest('hex');
  const countedAt = new Date(request.countedAt);
  if (!Number.isFinite(countedAt.getTime()) || countedAt.getTime() > Date.now() + 60_000) {
    throw new StockListError('A data e a hora da contagem não podem estar no futuro.');
  }
  const pdf = await readStockPdf(bytes);
  const branch = env.branchName.toUpperCase();
  // "CONGO/P.MAIS/W3" in a title lists storage places, not the store.
  const title = pdf.title.replace(/CONGO(?=\s*\/\s*P\.?\s*MAIS)/i, '');
  const mentioned = UNITS.filter(unit => `${request.fileName} ${title}`.toUpperCase().includes(unit));
  if (mentioned.length && UNITS.some(unit => branch.includes(unit)) && !mentioned.some(unit => branch.includes(unit))) {
    throw new StockListError(`Este PDF parece ser da loja ${mentioned.join(' / ')}, mas este painel é de ${env.branchName}. Nada foi alterado.`);
  }
  const state = await readState();
  const last = pdf.kind === 'tires' ? state.last : state.others?.[pdf.kind];
  if (last && countedAt.getTime() < Date.parse(last.countedAt)) {
    throw new StockListError('Já foi aplicada uma contagem mais nova que esta. Aplicar uma lista antiga estragaria o estoque.');
  }
  const catalog = await readCatalog(countedAt, pdf.kind);
  const plan = buildStockPlan(pdf, catalog, state.names);
  const recognized = plan.rows.filter(row => row.status !== 'new' && row.status !== 'blocked').length;
  // A store that never had this kind of product starts from an empty catalog.
  const starting = pdf.kind !== 'tires' && catalog.length < plan.rows.length / 2;
  if (!starting && recognized < plan.rows.length / 2) {
    throw new StockListError(`Só ${recognized} de ${plan.rows.length} produtos do PDF existem neste cadastro. Confira se o PDF é desta loja. Nada foi alterado.`);
  }
  const warnings: string[] = [];
  if (last?.hash === hash) warnings.push('Este mesmo PDF já foi aplicado antes nesta loja.');
  if (pdf.listDate && pdf.listDate !== request.countedDay) {
    warnings.push(`O PDF diz ${pdf.listDate.split('-').reverse().join('/')}, mas você informou outro dia para a contagem.`);
  }
  if (Date.now() - countedAt.getTime() > 7 * 86_400_000) warnings.push('A contagem tem mais de 7 dias. Confira se é a lista mais recente.');
  if (pdf.kind === 'motorcycle') warnings.push('Este PDF não traz o preço 10X. O painel calculou: à vista + 9,2%.');
  if (pdf.printedTotal === null) warnings.push(`O PDF não mostra o total. Confira se ${pdf.sum} unidades é a soma certa da lista.`);
  else if (pdf.printedTotal !== pdf.sum) {
    warnings.push(`O total impresso no PDF é ${pdf.printedTotal}, mas a soma das linhas dá ${pdf.sum}. O painel usa o número de cada linha.`);
  }
  return { kind: pdf.kind, hash, countedAt, state, catalog, plan, warnings, sum: pdf.sum };
}

async function preview(request: StockTaskRequest): Promise<StockPreview> {
  const { plan, warnings, sum, catalog } = await prepare(request);
  return { ...plan, warnings, sum, unitName: env.branchName, locations: env.inventoryLocationsEnabled,
    currentStock: catalog.filter(product => product.isActive).reduce((total, product) => total + product.stock, 0) };
}

async function apply(request: StockTaskRequest): Promise<StockResult> {
  return withDatabaseMaintenanceLock(resolveSqliteDatabasePath(), async () => {
    const { kind, hash, countedAt, state, catalog, plan } = await prepare(request);
    if (plan.fingerprint !== request.fingerprint) {
      throw new StockListError('O estoque mudou enquanto você conferia. Nada foi alterado. O painel vai reler o PDF; confira e confirme de novo.', 'changed');
    }
    const { changes, creations, links, skipped } = resolveStockPlan(plan, request.decisions ?? [], catalog);
    const writes = changes.filter(change => change.from !== change.to);
    const priced = changes.filter(change => change.ten);
    const reason = `Contagem do estoque em ${countedAt.toLocaleDateString('pt-BR')} (PDF)`;
    await prisma.$transaction(async tx => {
      const user = await userRepository.upsertByPhone(PANEL_USER.phone, PANEL_USER.name, tx);
      let sequence = await movementRepository.countByType(MovementType.ADJUSTMENT, tx);
      const record = (productId: string, previousStock: number, newStock: number) => tx.movement.create({ data: {
        code: generateMovementCode('A', sequence += 1), type: MovementType.ADJUSTMENT, productId, userId: user.id,
        quantity: Math.abs(newStock - previousStock), previousStock, newStock, reason,
      } });
      for (const { productId, from, to } of writes) {
        const updated = await tx.product.updateMany({ where: { id: productId, stock: from, isActive: true }, data: { stock: to } });
        if (updated.count !== 1) throw new Error('Stock changed during the update.');
        await record(productId, from, to);
      }
      for (const { productId, ten } of priced) {
        await tx.product.update({ where: { id: productId }, data: { tenInstallmentPrice: ten } });
      }
      for (const { name: _name, ...data } of creations) {
        const product = await tx.product.create({ data });
        if (data.stock) await record(product.id, 0, data.stock);
      }
    }, { timeout: 120_000, maxWait: 10_000 });

    let remembered = true;
    try {
      const applied = { hash, countedAt: countedAt.toISOString(), appliedAt: new Date().toISOString() };
      const next: State = { ...state, names: { ...state.names, ...links },
        ...(kind === 'tires' ? { last: applied } : { others: { ...state.others, [kind]: applied } }) };
      await writeFile(`${STATE_FILE}.tmp`, JSON.stringify(next, null, 2), 'utf8');
      await rename(`${STATE_FILE}.tmp`, STATE_FILE);
    } catch { remembered = false; }
    return { changed: writes.length, unchanged: changes.length - writes.length, created: creations.length, priced: priced.length, skipped, remembered };
  });
}

const isKnownLocation = (location: string) => normalizeStockLocation(location) === location
  && location.split(' / ').every(place => parseStockLocationChoice(place) === place);

async function main(): Promise<unknown> {
  // Keep the worker protocol separate from library diagnostics.
  for (const method of ['log', 'info', 'warn', 'error'] as const) console[method] = () => undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const request = JSON.parse(Buffer.concat(chunks).toString('utf8')) as StockTaskRequest;
  for (const decision of request.decisions ?? []) {
    if (decision.action === 'create' && decision.stockLocation !== null && !isKnownLocation(decision.stockLocation)) {
      throw new StockListError('Local de estoque inválido.');
    }
  }
  return process.argv[2] === 'apply' ? apply(request) : preview(request);
}

main().catch(error => {
  if (error instanceof StockListError) return { error: error.message, code: error.code };
  if (error instanceof StockPlanError) return { error: error.message };
  process.exitCode = 1;
  return { error: null };
}).then(value => process.stdout.write(JSON.stringify(value))).finally(disconnectPrisma);
