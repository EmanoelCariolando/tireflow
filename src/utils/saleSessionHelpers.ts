import type { QueriedProduct } from './lastQueryStore.js';
import { allocateAmountByWeights } from './saleAllocation.js';
import type { SaleItem, SalePriceType, SaleSession } from './saleSessionStore.js';

export interface PersistedSaleItem {
  productId: string;
  quantity: number;
  unitPrice: number;
  totalValue: number;
}

export function hasSaleDiscount(session: SaleSession): boolean {
  return Boolean(
    (session.discountPercent !== undefined && session.discountPercent > 0) ||
    (session.discountAmount !== undefined && session.discountAmount > 0)
  );
}

export function getItemDiscountInCents(item: SaleItem): number {
  return Math.round((item.discountValue ?? 0) * 100);
}

export function getItemNetTotalInCents(item: SaleItem): number {
  return Math.round(item.totalValue * 100) - getItemDiscountInCents(item);
}

/** Recalcula os totais da venda a partir dos descontos de cada item. */
export function withSaleItems(session: SaleSession, items: SaleItem[]): SaleSession {
  const originalInCents = items.reduce((total, item) => total + Math.round(item.totalValue * 100), 0);
  const discountInCents = items.reduce((total, item) => total + getItemDiscountInCents(item), 0);
  const samePercent = items.every((item) => item.discountPercent !== undefined &&
    item.discountPercent === items[0]?.discountPercent);
  return {
    ...session,
    items,
    totalValue: (originalInCents - discountInCents) / 100,
    originalTotalValue: discountInCents > 0 ? originalInCents / 100 : undefined,
    discountPercent: discountInCents > 0 && samePercent ? items[0]!.discountPercent : undefined,
    discountAmount: discountInCents > 0 && !samePercent ? discountInCents / 100 : undefined,
  };
}

export function appendPricedSaleItem(
  session: SaleSession,
  priceType: SalePriceType
): SaleSession {
  const unitPrice = priceType === '10X' ? session.tenInstallmentPrice : priceType === 'À vista' ? session.cashPrice : session.creditPrice;
  if (unitPrice == null || !Number.isFinite(unitPrice) || unitPrice <= 0) throw new Error('Preço selecionado indisponível.');
  const newItem: SaleItem = {
    productId: session.productId,
    reference: session.reference,
    description: session.description,
    category: session.category,
    batteryBrand: session.batteryBrand,
    quantity: session.quantity,
    cashPrice: session.cashPrice,
    creditPrice: session.creditPrice,
    tenInstallmentPrice: session.tenInstallmentPrice,
    priceType,
    unitPrice,
    totalValue: session.quantity * unitPrice,
  };
  const items = [...getExplicitSaleItems(session), newItem];
  const sharedPriceType = items.every((item) => item.priceType === items[0]?.priceType)
    ? items[0]?.priceType
    : undefined;

  return { ...withSaleItems(session, items), priceType: sharedPriceType, unitPrice };
}

export function getExplicitSaleItems(session: SaleSession): SaleItem[] {
  return session.items ? session.items.map((item) => ({ ...item })) : [];
}

export function getSaleItems(session: SaleSession): SaleItem[] {
  const items = getExplicitSaleItems(session);
  if (items.length > 0) {
    return items;
  }

  if (session.unitPrice === undefined || session.totalValue === undefined) {
    return [];
  }

  const priceType = session.priceType ??
    (session.unitPrice === session.creditPrice ? 'A prazo' : 'À vista');
  const baseTotalValue = session.originalTotalValue ?? session.totalValue;
  return [{
    productId: session.productId,
    reference: session.reference,
    description: session.description,
    category: session.category,
    batteryBrand: session.batteryBrand,
    quantity: session.quantity,
    cashPrice: session.cashPrice,
    creditPrice: session.creditPrice,
    tenInstallmentPrice: session.tenInstallmentPrice,
    priceType,
    unitPrice: baseTotalValue / session.quantity,
    totalValue: baseTotalValue,
  }];
}

export function getReservedSaleQuantity(items: SaleItem[], productId: string): number {
  return items
    .filter((item) => item.productId === productId)
    .reduce((total, item) => total + item.quantity, 0);
}

export function adjustAvailableProductsForSaleCart(
  products: QueriedProduct[],
  items: SaleItem[]
): QueriedProduct[] {
  return products
    .map((product) => ({
      ...product,
      stock: Math.max(0, product.stock - getReservedSaleQuantity(items, product.id)),
    }))
    .filter((product) => product.stock > 0);
}

export function buildPersistedSaleItems(session: SaleSession): PersistedSaleItem[] {
  const items = getSaleItems(session);
  const baseTotalsInCents = items.map(getItemNetTotalInCents);
  const allocatedTotalsInCents = allocateAmountByWeights(
    Math.round((session.totalValue ?? 0) * 100),
    baseTotalsInCents
  );

  return items.map((item, index) => {
    const totalValue = allocatedTotalsInCents[index]! / 100;
    return {
      productId: item.productId,
      quantity: item.quantity,
      unitPrice: totalValue / item.quantity,
      totalValue,
    };
  });
}
