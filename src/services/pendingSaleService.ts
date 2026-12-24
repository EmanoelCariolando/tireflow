import { MovementType, PendingSaleStatus, Prisma } from '@prisma/client';
import { prisma } from '../database/prisma.js';
import { movementRepository } from '../repositories/movementRepository.js';
import { productRepository } from '../repositories/productRepository.js';
import { userRepository } from '../repositories/userRepository.js';
import { generateMovementCode } from '../utils/generateMovementCode.js';
import type { SaleItem } from '../utils/saleSessionStore.js';
import { withInventoryMutationLock } from './inventoryMutationLock.js';
import { InsufficientStockError, SaleProductNotFoundError } from './saleService.js';
import { isSafeMonetaryValue } from '../utils/salePayment.js';
import { isValidStockQuantity } from '../utils/stockQuantity.js';

const pendingSaleInclude = {
  assignedTo: true,
  createdBy: true,
  items: {
    include: { product: true },
    orderBy: { position: 'asc' as const },
  },
} satisfies Prisma.PendingSaleInclude;

export type PendingSaleWithDetails = Prisma.PendingSaleGetPayload<{
  include: typeof pendingSaleInclude;
}>;

export interface RegisterPendingSaleInput {
  items: SaleItem[];
  createdByPhone: string;
  createdByName: string;
  assignedPhone: string;
  assignedName: string;
  totalValue: number;
  originalTotalValue?: number;
  discountPercent?: number;
  discountAmount?: number;
}

export interface ReturnedPendingSale {
  pendingSale: PendingSaleWithDetails;
  stocks: Array<{ productId: string; currentStock: number }>;
}

export const PENDING_EXIT_OBSERVATION = 'Baixa sem venda da pendência ';

export class PendingSaleNotOpenError extends Error {
  constructor() {
    super('Pending sale is no longer open.');
  }
}

export async function registerPendingSale(
  input: RegisterPendingSaleInput
): Promise<PendingSaleWithDetails> {
  validatePendingSaleInput(input);

  return withInventoryMutationLock(() => prisma.$transaction(async (tx) => {
    const requestedByProduct = new Map<string, number>();
    for (const item of input.items) {
      requestedByProduct.set(
        item.productId,
        (requestedByProduct.get(item.productId) ?? 0) + item.quantity
      );
    }

    for (const [productId, requestedQuantity] of requestedByProduct) {
      const product = await productRepository.findById(productId, tx);
      if (!product || !product.isActive) throw new SaleProductNotFoundError();
      if (product.stock < requestedQuantity) {
        throw new InsufficientStockError(product.stock, requestedQuantity, productId);
      }
    }

    const createdBy = await userRepository.upsertByPhone(
      input.createdByPhone,
      input.createdByName,
      tx
    );
    const assignedTo = input.assignedPhone === input.createdByPhone
      ? createdBy
      : await userRepository.upsertByPhone(input.assignedPhone, input.assignedName, tx);
    const sequence = await tx.pendingSale.count() + 1;
    const pendingSale = await tx.pendingSale.create({
      data: {
        code: `#PD-${String(sequence).padStart(6, '0')}`,
        createdBy: { connect: { id: createdBy.id } },
        assignedTo: { connect: { id: assignedTo.id } },
        totalValue: input.totalValue,
        originalTotalValue: input.originalTotalValue,
        discountPercent: input.discountPercent,
        discountAmount: input.discountAmount,
      },
    });

    for (const [position, item] of input.items.entries()) {
      const product = await productRepository.findById(item.productId, tx);
      if (!product || !product.isActive) throw new SaleProductNotFoundError();

      const stockUpdate = await productRepository.decreaseStockIfAvailable(
        item.productId,
        item.quantity,
        tx
      );
      if (stockUpdate.count === 0) {
        const freshProduct = await productRepository.findById(item.productId, tx);
        throw new InsufficientStockError(
          freshProduct?.stock ?? 0,
          requestedByProduct.get(item.productId) ?? item.quantity,
          item.productId
        );
      }

      const updatedProduct = await productRepository.findById(item.productId, tx);
      if (!updatedProduct) throw new SaleProductNotFoundError();

      await tx.pendingSaleItem.create({
        data: {
          pendingSaleId: pendingSale.id,
          position,
          productId: item.productId,
          reference: item.reference,
          description: item.description,
          quantity: item.quantity,
          cashPrice: item.cashPrice,
          creditPrice: item.creditPrice,
          tenInstallmentPrice: item.tenInstallmentPrice,
          priceType: item.priceType,
          unitPrice: item.unitPrice,
          totalValue: item.totalValue,
          previousStock: updatedProduct.stock + item.quantity,
          reservedStock: updatedProduct.stock,
        },
      });
    }

    return tx.pendingSale.findUniqueOrThrow({
      where: { id: pendingSale.id },
      include: pendingSaleInclude,
    });
  }));
}

export function findOpenPendingSales(assignedUserId?: string): Promise<PendingSaleWithDetails[]> {
  return prisma.pendingSale.findMany({
    where: { status: PendingSaleStatus.OPEN, assignedUserId },
    include: pendingSaleInclude,
    orderBy: [{ assignedTo: { name: 'asc' } }, { createdAt: 'asc' }],
  });
}

export function findOpenPendingAssignees(): Promise<Array<{ id: string; phone: string }>> {
  return prisma.user.findMany({
    where: { assignedPendingSales: { some: { status: PendingSaleStatus.OPEN } } },
    select: { id: true, phone: true },
    orderBy: { name: 'asc' },
  });
}

export function findOpenPendingSaleById(id: string): Promise<PendingSaleWithDetails | null> {
  return prisma.pendingSale.findFirst({
    where: { id, status: PendingSaleStatus.OPEN },
    include: pendingSaleInclude,
  });
}

export async function returnPendingSaleToStock(
  pendingSaleId: string,
  responsiblePhone: string,
  responsibleName: string
): Promise<ReturnedPendingSale> {
  return withInventoryMutationLock(() => prisma.$transaction(async (tx) => {
    const pendingSale = await tx.pendingSale.findUnique({
      where: { id: pendingSaleId },
      include: pendingSaleInclude,
    });
    if (!pendingSale || pendingSale.status !== PendingSaleStatus.OPEN) {
      throw new PendingSaleNotOpenError();
    }

    const claimed = await tx.pendingSale.updateMany({
      where: { id: pendingSaleId, status: PendingSaleStatus.OPEN },
      data: { status: PendingSaleStatus.RETURNED, resolvedAt: new Date() },
    });
    if (claimed.count !== 1) throw new PendingSaleNotOpenError();

    const responsible = await userRepository.upsertByPhone(
      responsiblePhone,
      responsibleName,
      tx
    );
    const adjustmentCount = await movementRepository.countByType(MovementType.ADJUSTMENT, tx);
    const stocks: ReturnedPendingSale['stocks'] = [];

    for (const [index, item] of pendingSale.items.entries()) {
      const productBefore = await productRepository.findById(item.productId, tx);
      if (!productBefore) throw new SaleProductNotFoundError();

      const productAfter = await tx.product.update({
        where: { id: item.productId },
        data: { stock: { increment: item.quantity } },
      });
      await movementRepository.create({
        code: generateMovementCode('A', adjustmentCount + index + 1),
        type: MovementType.ADJUSTMENT,
        product: { connect: { id: item.productId } },
        user: { connect: { id: responsible.id } },
        quantity: item.quantity,
        previousStock: productBefore.stock,
        newStock: productAfter.stock,
        observation: `Retorno da pendência ${pendingSale.code}`,
        reason: 'Produto não vendido e devolvido ao estoque',
      }, tx);
      stocks.push({ productId: item.productId, currentStock: productAfter.stock });
    }

    return {
      pendingSale: {
        ...pendingSale,
        status: PendingSaleStatus.RETURNED,
        resolvedAt: pendingSale.resolvedAt ?? new Date(),
      },
      stocks,
    };
  }));
}

export function canSplitPendingSale(pendingSale: PendingSaleWithDetails): boolean {
  // shortcut: a discounted reservation is resolved whole; split its discount too if partial closing is ever needed there.
  return pendingSale.originalTotalValue === null && pendingSale.discountAmount === null &&
    pendingSale.discountPercent === null &&
    pendingSale.items.reduce((sum, item) => sum + Math.round(Number(item.totalValue) * 100), 0) ===
      Math.round(Number(pendingSale.totalValue) * 100) &&
    pendingSale.items.every((item) => Number.isInteger(
      Number((Math.round(Number(item.totalValue) * 100) / item.quantity).toFixed(6))
    ));
}

/** Moves part of one item to its own open reservation, so each part can have a different outcome. Stock does not change. */
export async function splitPendingSale(
  pendingSaleId: string,
  itemId: string,
  quantity: number
): Promise<PendingSaleWithDetails> {
  return withInventoryMutationLock(() => prisma.$transaction(async (tx) => {
    const source = await tx.pendingSale.findUnique({ where: { id: pendingSaleId }, include: pendingSaleInclude });
    if (!source || source.status !== PendingSaleStatus.OPEN) throw new PendingSaleNotOpenError();
    const item = source.items.find((candidate) => candidate.id === itemId);
    if (!item || !Number.isInteger(quantity) || quantity <= 0 || quantity > item.quantity) {
      throw new Error('Invalid pending sale split.');
    }
    if (source.items.length === 1 && quantity === item.quantity) return source;
    if (!canSplitPendingSale(source)) throw new Error('A discounted pending sale cannot be split.');

    const unitInCents = Math.round(Number(item.totalValue) * 100) / item.quantity;
    const partTotal = Math.round(unitInCents * quantity) / 100;
    const remaining = item.quantity - quantity;
    const part = await tx.pendingSale.create({ data: {
      code: `#PD-${String(await tx.pendingSale.count() + 1).padStart(6, '0')}`,
      createdByUserId: source.createdByUserId,
      assignedUserId: source.assignedUserId,
      totalValue: partTotal,
      createdAt: source.createdAt,
      items: { create: {
        position: 0, productId: item.productId, reference: item.reference, description: item.description,
        quantity, cashPrice: item.cashPrice, creditPrice: item.creditPrice,
        tenInstallmentPrice: item.tenInstallmentPrice, priceType: item.priceType, unitPrice: item.unitPrice,
        totalValue: partTotal, previousStock: item.reservedStock + quantity, reservedStock: item.reservedStock,
      } },
    }, include: pendingSaleInclude });

    if (remaining === 0) await tx.pendingSaleItem.delete({ where: { id: item.id } });
    else await tx.pendingSaleItem.update({ where: { id: item.id }, data: {
      quantity: remaining,
      totalValue: Math.round(unitInCents * remaining) / 100,
      reservedStock: item.reservedStock + quantity,
    } });
    await tx.pendingSale.update({ where: { id: source.id }, data: {
      totalValue: (Math.round(Number(source.totalValue) * 100) - Math.round(partTotal * 100)) / 100,
    } });
    return part;
  }));
}

/** Closes a reservation whose products left the store without a sale. The stock already dropped when it was opened. */
export async function closePendingSaleWithoutSale(
  pendingSaleId: string,
  responsiblePhone: string,
  responsibleName: string,
  reason: string
): Promise<PendingSaleWithDetails> {
  return withInventoryMutationLock(() => prisma.$transaction(async (tx) => {
    const pendingSale = await tx.pendingSale.findUnique({ where: { id: pendingSaleId }, include: pendingSaleInclude });
    if (!pendingSale || pendingSale.status !== PendingSaleStatus.OPEN) throw new PendingSaleNotOpenError();
    // RETURNED means "closed without a sale"; the movement below tells whether the units came back.
    const claimed = await tx.pendingSale.updateMany({
      where: { id: pendingSaleId, status: PendingSaleStatus.OPEN },
      data: { status: PendingSaleStatus.RETURNED, resolvedAt: new Date() },
    });
    if (claimed.count !== 1) throw new PendingSaleNotOpenError();
    const responsible = await userRepository.upsertByPhone(responsiblePhone, responsibleName, tx);
    const adjustmentCount = await movementRepository.countByType(MovementType.ADJUSTMENT, tx);
    for (const [index, item] of pendingSale.items.entries()) {
      await movementRepository.create({
        code: generateMovementCode('A', adjustmentCount + index + 1),
        type: MovementType.ADJUSTMENT,
        product: { connect: { id: item.productId } },
        user: { connect: { id: responsible.id } },
        quantity: item.quantity,
        // No balance here: the reservation already recorded this exit.
        observation: `${PENDING_EXIT_OBSERVATION}${pendingSale.code}`,
        reason,
      }, tx);
    }
    return pendingSale;
  }));
}

function validatePendingSaleInput(input: RegisterPendingSaleInput): void {
  const itemTotalInCents = input.items.reduce(
    (total, item) => total + Math.round(item.totalValue * 100),
    0
  );
  if (
    input.items.length === 0 ||
    !input.createdByPhone ||
    !input.assignedPhone ||
    !isSafeMonetaryValue(input.totalValue) ||
    itemTotalInCents !== Math.round(input.totalValue * 100) ||
    input.items.some((item) =>
      !item.productId ||
      !isValidStockQuantity(item.quantity) ||
      item.quantity <= 0 ||
      !isSafeMonetaryValue(item.unitPrice) ||
      !isSafeMonetaryValue(item.totalValue)
    )
  ) {
    throw new Error('Invalid pending sale data.');
  }
}

export function decimalToNumber(value: Prisma.Decimal | null): number | undefined {
  return value === null ? undefined : value.toNumber();
}
