import type { ProductCategory } from '@prisma/client';
import { isBatteryCategory, isInnerTubeCategory, isTireFlapCategory } from './productCategory.js';

export function formatSupplierQuestion(): string {
  return [
    '🚚 *FORNECEDOR*',
    'Informe o fornecedor:',
  ].join('\n');
}

export function formatQuantityQuestion(category?: ProductCategory): string {
  return [
    '📦 *QUANTIDADE*',
    isTireFlapCategory(category) ? 'Quantos protetores?' : isInnerTubeCategory(category) ? 'Quantas câmaras de ar?' : isBatteryCategory(category) ? 'Quantas baterias?' : 'Quantos pneus?',
  ].join('\n');
}

export function formatCashPriceQuestion(): string {
  return [
    '💰 *PREÇO À VISTA*',
    'Digite o preço à vista:',
  ].join('\n');
}

export function formatAdditionalTireQuestion(): string {
  return [
    '➕ *ADICIONAR PRODUTO*',
    '*Digite a medida do pneu ou o produto:*',
    'Ex.: *275 80 22.5*, *bateria 60*, *camara*, *protetor*, *coberto*, *mt 17*',
  ].join('\n');
}

export function formatStockLocationQuestion(allowSkip = false): string {
  return [
    '📍 *LOCALIZAÇÃO*',
    'Informe o local:',
    '1️⃣ *W3*',
    '2️⃣ *PMAIS*',
    '3️⃣ *CG*',
    ...(allowSkip ? ['', 'Sem local definido: *pular*'] : []),
  ].join('\n');
}
