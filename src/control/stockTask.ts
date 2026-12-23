import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { MovementType, PendingSaleStatus, ProductCategory } from '@prisma/client';
import { PROJECT_ROOT } from '../config/appPaths.js';
import env from '../config/env.js';
import { resolveSqliteDatabasePath } from '../database/databasePath.js';
import { withDatabaseMaintenanceLock } from '../database/maintenanceLock.js';
import { disconnectPrisma, prisma } from '../database/prisma.js';
import { movementRepository } from '../repositories/movementRepository.js';
import { userRepository } from '../repositories/userRepository.js';
import { generateMovementCode } from '../utils/generateMovementCode.js';
import { parseStockLocationChoice } from '../utils/stockLocation.js';
import { readStockPdf, StockListError } from './stockPdf.js';
import { buildStockPlan, resolveStockPlan, StockPlanError, type CatalogProduct, type RememberedNames } from './stockPlan.js';
import type { StockPreview, StockResult, StockTaskRequest } from './stockUpdate.js';

const STATE_FILE = path.join(PROJECT_ROOT, 'data', 'stock-list-state.json');
const UNITS = ['CONGO', 'MONTEIRO'];
const PANEL_USER = { phone: 'painel', name: 'Painel TireFlow' };

interface State { names: RememberedNames; last: { hash: string; countedAt: string; appliedAt: string } | null }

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

async function readCatalog(countedAt: Date): Promise<CatalogProduct[]> {
  const [products, reserved, moved] = await Promise.all([
    prisma.product.findMany({ where: { category: ProductCategory.TIRE }, orderBy: { id: 'asc' },
      select: { id: true, reference: true, description: true, stock: true, stockLocation: true, isActive: true } }),
    prisma.pendingSaleItem.groupBy({ by: ['productId'], where: { pendingSale: { status: PendingSaleStatus.OPEN } }, _sum: { quantity: true } }),
    prisma.movement.findMany({ where: { createdAt: { gt: countedAt }, type: { not: MovementType.PRICE_CHANGE },
      // Corrections made by a previous list are not sales or arrivals.
      user: { phone: { not: PANEL_USER.phone } }, previousStock: { not: null }, newStock: { not: null } },
      select: { productId: true, previousStock: true, newStock: true } }),
  ]);
  const reservedBy = new Map(reserved.map(item => [item.productId, item._sum.quantity ?? 0]));
  const movedBy = new Map<string, number>();
  for (const { productId, previousStock, newStock } of moved) {
    movedBy.set(productId, (movedBy.get(productId) ?? 0) + newStock! - previousStock!);
  }
  return products.map(product => ({ ...product, reserved: reservedBy.get(product.id) ?? 0, movedAfter: movedBy.get(product.id) ?? 0 }));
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
  const mentioned = UNITS.filter(unit => `${request.fileName} ${pdf.title}`.toUpperCase().includes(unit));
  if (mentioned.length && UNITS.some(unit => branch.includes(unit)) && !mentioned.some(unit => branch.includes(unit))) {
    throw new StockListError(`Este PDF parece ser da loja ${mentioned.join(' / ')}, mas este painel é de ${env.branchName}. Nada foi alterado.`);
  }
  const state = await readState();
  if (state.last && countedAt.getTime() < Date.parse(state.last.countedAt)) {
    throw new StockListError('Já foi aplicada uma contagem mais nova que esta. Aplicar uma lista antiga estragaria o estoque.');
  }
  const catalog = await readCatalog(countedAt);
  const plan = buildStockPlan(pdf, catalog, state.names);
  const recognized = plan.rows.filter(row => row.status !== 'new' && row.status !== 'blocked').length;
  if (recognized < plan.rows.length / 2) {
    throw new StockListError(`Só ${recognized} de ${plan.rows.length} pneus do PDF existem neste cadastro. Confira se o PDF é desta loja. Nada foi alterado.`);
  }
  const warnings: string[] = [];
  if (state.last?.hash === hash) warnings.push('Este mesmo PDF já foi aplicado antes nesta loja.');
  if (pdf.listDate && pdf.listDate !== request.countedDay) {
    warnings.push(`O PDF diz ${pdf.listDate.split('-').reverse().join('/')}, mas você informou outro dia para a contagem.`);
  }
  if (Date.now() - countedAt.getTime() > 7 * 86_400_000) warnings.push('A contagem tem mais de 7 dias. Confira se é a lista mais recente.');
  if (pdf.printedTotal !== null && pdf.printedTotal !== pdf.sum) {
    warnings.push(`O total impresso no PDF é ${pdf.printedTotal}, mas a soma das linhas dá ${pdf.sum}. O painel usa o número de cada linha.`);
  }
  return { hash, countedAt, state, catalog, plan, warnings, sum: pdf.sum };
}

async function preview(request: StockTaskRequest): Promise<StockPreview> {
  const { plan, warnings, sum, catalog } = await prepare(request);
  return { ...plan, warnings, sum, unitName: env.branchName, locations: env.inventoryLocationsEnabled,
    currentStock: catalog.filter(product => product.isActive).reduce((total, product) => total + product.stock, 0) };
}

async function apply(request: StockTaskRequest): Promise<StockResult> {
  return withDatabaseMaintenanceLock(resolveSqliteDatabasePath(), async () => {
    const { hash, countedAt, state, catalog, plan } = await prepare(request);
    if (plan.fingerprint !== request.fingerprint) {
      throw new StockListError('O estoque mudou enquanto você conferia. Nada foi alterado. O painel vai reler o PDF; confira e confirme de novo.', 'changed');
    }
    const { changes, creations, links, skipped } = resolveStockPlan(plan, request.decisions ?? [], catalog);
    const writes = changes.filter(change => change.from !== change.to);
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
      for (const { name: _name, ...data } of creations) {
        const product = await tx.product.create({ data: { ...data, category: ProductCategory.TIRE } });
        if (data.stock) await record(product.id, 0, data.stock);
      }
    }, { timeout: 120_000, maxWait: 10_000 });

    let remembered = true;
    try {
      const next: State = { names: { ...state.names, ...links }, last: { hash, countedAt: countedAt.toISOString(), appliedAt: new Date().toISOString() } };
      await writeFile(`${STATE_FILE}.tmp`, JSON.stringify(next, null, 2), 'utf8');
      await rename(`${STATE_FILE}.tmp`, STATE_FILE);
    } catch { remembered = false; }
    return { changed: writes.length, unchanged: changes.length - writes.length, created: creations.length, skipped, remembered };
  });
}

async function main(): Promise<unknown> {
  // Keep the worker protocol separate from library diagnostics.
  for (const method of ['log', 'info', 'warn', 'error'] as const) console[method] = () => undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const request = JSON.parse(Buffer.concat(chunks).toString('utf8')) as StockTaskRequest;
  for (const decision of request.decisions ?? []) {
    if (decision.action === 'create' && decision.stockLocation !== null && !parseStockLocationChoice(decision.stockLocation)) {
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
