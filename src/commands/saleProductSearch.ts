import { ProductCategory, type Product } from '@prisma/client';
import env from '../config/env.js';
import { prisma } from '../database/prisma.js';
import { productRepository } from '../repositories/productRepository.js';
import { findActiveBatteries, parseBatterySearchQuery } from '../services/batteryService.js';
import { hasProductImageFile } from '../services/productPhotoStorage.js';
import type { QueriedProduct } from '../utils/lastQueryStore.js';
import { formatBatteryList } from './batteryCommand.js';
import { formatInnerTubeList, parseInnerTubeCommand } from './innerTubeCommand.js';
import { getMotorcycleTireRim, parseMotorcycleTireCommand } from './motorcycleTireCommand.js';
import { formatProductList } from './pneuCommand.js';
import { formatRetreadedTireList, parseRetreadedTireCommand } from './retreadedTireCommand.js';
import { isTireFlapCommand } from './tireFlapCommand.js';

export interface SaleProductSearch {
  label: string;
  products: QueriedProduct[];
  /** Lista mostrada ao vendedor (recebe os produtos já descontados do carrinho). */
  format: (products: QueriedProduct[]) => string;
}

type ProductRow = Pick<Product, 'id' | 'reference' | 'description' | 'category' | 'batteryBrand' | 'imagePath' | 'stockLocation' | 'stock' | 'cashPrice' | 'creditPrice' | 'tenInstallmentPrice'>;

function toQueried(row: ProductRow): QueriedProduct {
  return {
    ...row,
    cashPrice: Number(row.cashPrice),
    creditPrice: Number(row.creditPrice),
    tenInstallmentPrice: row.tenInstallmentPrice == null ? null : Number(row.tenInstallmentPrice),
    hasPhoto: hasProductImageFile(row.imagePath),
  };
}

async function findInStock(category: ProductCategory): Promise<QueriedProduct[]> {
  const rows = await prisma.product.findMany({
    where: { category, isActive: true, stock: { gt: 0 } },
    orderBy: [{ reference: 'asc' }, { description: 'asc' }],
  });
  return rows.map(toQueried);
}

/** Interpreta o texto como bateria, câmara, protetor, coberto ou moto. Retorna null para medida de pneu comum. */
export async function searchNonTireProductsForSale(body: string): Promise<SaleProductSearch | null> {
  const text = body.trim();

  const battery = parseBatterySearchQuery(text);
  if (battery) {
    const products = (await findActiveBatteries(battery)).filter((product) => product.stock > 0);
    return { label: `bateria ${battery.label}`, products,
      format: (list) => formatBatteryList(list, battery.label, false, env.inventoryLocationsEnabled) };
  }

  const tubeCategory = parseInnerTubeCommand(text);
  if (tubeCategory) {
    return { label: 'câmara de ar', products: await findInStock(tubeCategory),
      format: (list) => formatInnerTubeList(list, tubeCategory) };
  }

  if (isTireFlapCommand(text)) {
    return { label: 'protetor', products: await findInStock(ProductCategory.TIRE_FLAP),
      format: (list) => formatProductList(list, 'PROTETORES').replace(/^🛞/, '🛡️') };
  }

  const retreaded = parseRetreadedTireCommand(text);
  if (retreaded) {
    return { label: 'pneu coberto', products: await findInStock(retreaded),
      format: (list) => formatRetreadedTireList(list, retreaded) };
  }

  const motorcycle = parseMotorcycleTireCommand(text);
  if (motorcycle) {
    const products = (await productRepository.findActiveMotorcycleTires(false))
      .filter((row) => getMotorcycleTireRim(row.reference) === motorcycle.rim)
      .map(toQueried);
    return { label: `pneu de moto aro ${motorcycle.rim}`, products,
      format: (list) => formatProductList(list, `PNEUS DE MOTO — ARO ${motorcycle.rim}`) };
  }

  return null;
}
