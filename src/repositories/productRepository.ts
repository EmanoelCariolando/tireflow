import { prisma } from '../database/prisma.js';
import { ProductCategory, type Prisma } from '@prisma/client';
import { getTenInstallmentPriceUpdate } from '../utils/productPricing.js';

type PrismaClientOrTransaction = Prisma.TransactionClient | typeof prisma;

export const productRepository = {
  findActiveCategories(client: PrismaClientOrTransaction = prisma) {
    return client.product.groupBy({ by: ['category'], where: { isActive: true } });
  },

  findById(id: string, client: PrismaClientOrTransaction = prisma) {
    return client.product.findUnique({
      where: { id },
    });
  },

  findActiveByReference(reference: string, client: PrismaClientOrTransaction = prisma) {
    return client.product.findMany({
      where: {
        reference,
        isActive: true,
      },
      orderBy: {
        description: 'asc',
      },
    });
  },

  findActiveByReferences(references: string[], client: PrismaClientOrTransaction = prisma) {
    return client.product.findMany({
      where: {
        category: ProductCategory.TIRE,
        reference: {
          in: references,
        },
        isActive: true,
      },
      orderBy: [
        { reference: 'asc' },
        { description: 'asc' },
      ],
    });
  },

  findAvailableByReferences(references: string[], client: PrismaClientOrTransaction = prisma) {
    return client.product.findMany({
      select: {
        id: true,
        reference: true,
        description: true,
        category: true,
        batteryBrand: true,
        stock: true,
        stockLocation: true,
        cashPrice: true,
        creditPrice: true,
        tenInstallmentPrice: true,
        imagePath: true,
      },
      where: {
        category: ProductCategory.TIRE,
        reference: {
          in: references,
        },
        isActive: true,
        stock: {
          gt: 0,
        },
      },
      orderBy: [
        { reference: 'asc' },
        { description: 'asc' },
      ],
    });
  },

  findActiveMotorcycleTires(
    zeroStock: boolean,
    client: PrismaClientOrTransaction = prisma
  ) {
    return client.product.findMany({
      select: {
        id: true,
        reference: true,
        description: true,
        category: true,
        batteryBrand: true,
        stock: true,
        stockLocation: true,
        cashPrice: true,
        creditPrice: true,
        tenInstallmentPrice: true,
        imagePath: true,
      },
      where: {
        category: ProductCategory.MOTORCYCLE_TIRE,
        isActive: true,
        stock: zeroStock ? { lte: 0 } : { gt: 0 },
      },
      orderBy: [{ reference: 'asc' }, { description: 'asc' }],
    });
  },

  findDistinctActiveReferences(client: PrismaClientOrTransaction = prisma) {
    return client.product.findMany({
      distinct: ['reference'],
      select: {
        reference: true,
      },
      where: {
        category: ProductCategory.TIRE,
        isActive: true,
      },
      orderBy: {
        reference: 'asc',
      },
    });
  },

  findActiveBatteries(client: PrismaClientOrTransaction = prisma) {
    return client.product.findMany({
      select: {
        id: true,
        reference: true,
        description: true,
        category: true,
        batteryBrand: true,
        stock: true,
        stockLocation: true,
        cashPrice: true,
        creditPrice: true,
        tenInstallmentPrice: true,
        imagePath: true,
      },
      where: {
        category: ProductCategory.BATTERY,
        isActive: true,
      },
      orderBy: [
        { batteryBrand: 'asc' },
        { reference: 'asc' },
        { description: 'asc' },
      ],
    });
  },

  findByReferenceAndDescription(
    reference: string,
    description: string,
    client: PrismaClientOrTransaction = prisma
  ) {
    return client.product.findFirst({
      where: {
        reference,
        description,
      },
    });
  },

  findByReferencesAndDescription(
    references: string[],
    description: string,
    client: PrismaClientOrTransaction = prisma
  ) {
    return client.product.findFirst({
      where: {
        reference: {
          in: references,
        },
        description,
      },
      orderBy: {
        createdAt: 'asc',
      },
    });
  },

  create(data: Prisma.ProductCreateInput, client: PrismaClientOrTransaction = prisma) {
    return client.product.create({
      data,
    });
  },

  updateDescriptionIfUnchanged(
    id: string,
    expectedDescription: string,
    description: string,
    client: PrismaClientOrTransaction = prisma
  ) {
    return client.product.updateMany({
      where: { id, isActive: true, description: expectedDescription },
      data: { description },
    });
  },

  updateStock(id: string, stock: number, client: PrismaClientOrTransaction = prisma) {
    return client.product.update({
      where: { id },
      data: { stock },
    });
  },

  updateImagePathIfActive(
    id: string,
    imagePath: string,
    client: PrismaClientOrTransaction = prisma
  ) {
    return client.product.updateMany({
      where: {
        id,
        isActive: true,
      },
      data: {
        imagePath,
      },
    });
  },

  updateStockLocationIfActive(
    id: string,
    stockLocation: string,
    client: PrismaClientOrTransaction = prisma
  ) {
    return client.product.updateMany({
      where: {
        id,
        isActive: true,
      },
      data: {
        stockLocation,
      },
    });
  },

  decreaseStockIfAvailable(
    id: string,
    quantity: number,
    client: PrismaClientOrTransaction = prisma
  ) {
    return client.product.updateMany({
      where: {
        id,
        isActive: true,
        stock: {
          gte: quantity,
        },
      },
      data: {
        stock: {
          decrement: quantity,
        },
      },
    });
  },

  increaseStockIfActive(
    id: string,
    quantity: number,
    client: PrismaClientOrTransaction = prisma
  ) {
    return client.product.updateMany({
      where: {
        id,
        isActive: true,
      },
      data: {
        stock: {
          increment: quantity,
        },
      },
    });
  },

  setStockIfActive(
    id: string,
    stock: number,
    client: PrismaClientOrTransaction = prisma
  ) {
    return client.product.updateMany({
      where: {
        id,
        isActive: true,
      },
      data: {
        stock,
      },
    });
  },

  async updatePricesIfActive(
    id: string,
    cashPrice: number,
    creditPrice: number,
    client: PrismaClientOrTransaction = prisma
  ) {
    const product = await client.product.findUnique({ where: { id }, select: { cashPrice: true } });
    if (!product) return { count: 0 };
    return client.product.updateMany({
      where: {
        id,
        isActive: true,
      },
      data: {
        cashPrice,
        creditPrice,
        ...getTenInstallmentPriceUpdate(product.cashPrice, cashPrice),
      },
    });
  },

  findActiveForStockReport(client: PrismaClientOrTransaction = prisma) {
    return client.product.findMany({
      where: {
        isActive: true,
      },
      orderBy: [
        { stock: 'asc' },
        { reference: 'asc' },
        { description: 'asc' },
      ],
    });
  },

  findActiveWithPositiveStock(client: PrismaClientOrTransaction = prisma) {
    return client.product.findMany({
      select: {
        id: true,
        reference: true,
        description: true,
        category: true,
        batteryBrand: true,
        stock: true,
        stockLocation: true,
      },
      where: {
        isActive: true,
        stock: {
          gt: 0,
        },
      },
      orderBy: [
        { stockLocation: 'asc' },
        { reference: 'asc' },
        { description: 'asc' },
      ],
    });
  },
};
