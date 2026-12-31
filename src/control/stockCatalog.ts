import { MovementType, PendingSaleStatus, ProductCategory } from '@prisma/client';
import { prisma } from '../database/prisma.js';
import { PENDING_EXIT_OBSERVATION } from '../services/pendingSaleService.js';
import type { StockCategory, StockListKind } from './stockPdf.js';
import type { CatalogProduct } from './stockPlan.js';

export const PANEL_USER = { phone: 'painel', name: 'Painel TireFlow' };

const CATEGORIES: Record<StockListKind, StockCategory[]> = {
  tires: [ProductCategory.TIRE], motorcycle: [ProductCategory.MOTORCYCLE_TIRE],
  tubes: [ProductCategory.INNER_TUBE, ProductCategory.MOTORCYCLE_INNER_TUBE, ProductCategory.TIRE_FLAP],
};

/** Kept apart from stockTask, which is a worker and starts reading stdin as soon as it is loaded. */
export async function readCatalog(countedAt: Date, kind: StockListKind = 'tires'): Promise<CatalogProduct[]> {
  const [products, reserved, moved, exits] = await Promise.all([
    prisma.product.findMany({ where: { category: { in: CATEGORIES[kind] } }, orderBy: { id: 'asc' },
      select: { id: true, reference: true, description: true, category: true, stock: true, stockLocation: true, isActive: true,
        cashPrice: true, tenInstallmentPrice: true } }),
    prisma.pendingSaleItem.groupBy({ by: ['productId'], where: { pendingSale: { status: PendingSaleStatus.OPEN } }, _sum: { quantity: true } }),
    prisma.movement.findMany({ where: { createdAt: { gt: countedAt }, type: { not: MovementType.PRICE_CHANGE },
      // Corrections made by a previous list are not sales or arrivals.
      user: { phone: { not: PANEL_USER.phone } }, previousStock: { not: null }, newStock: { not: null } },
      select: { productId: true, previousStock: true, newStock: true } }),
    prisma.movement.findMany({ where: { createdAt: { gt: countedAt }, observation: { startsWith: PENDING_EXIT_OBSERVATION } },
      select: { observation: true } }),
  ]);
  const reservedBy = new Map(reserved.map(item => [item.productId, item._sum.quantity ?? 0]));
  const movedBy = new Map<string, number>();
  for (const { productId, previousStock, newStock } of moved) {
    movedBy.set(productId, (movedBy.get(productId) ?? 0) + newStock! - previousStock!);
  }
  // Reservations closed without a sale carry no balance; their units left the store when the reservation was opened.
  const left = await prisma.pendingSaleItem.findMany({ where: { pendingSale: { createdAt: { gt: countedAt },
    code: { in: [...new Set(exits.map(exit => exit.observation!.slice(PENDING_EXIT_OBSERVATION.length)))] } } },
    select: { productId: true, quantity: true } });
  for (const { productId, quantity } of left) movedBy.set(productId, (movedBy.get(productId) ?? 0) - quantity);
  return products.map(product => ({ ...product, category: product.category as StockCategory, cashPrice: Number(product.cashPrice), hasTen: Number(product.tenInstallmentPrice) > 0,
    reserved: reservedBy.get(product.id) ?? 0, movedAfter: movedBy.get(product.id) ?? 0 }));
}
