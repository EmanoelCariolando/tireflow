import { ProductCategory } from '@prisma/client';
import type { Message } from 'whatsapp-web.js';
import { productRepository } from '../repositories/productRepository.js';
import { hasProductImageFile } from '../services/productPhotoStorage.js';
import { buildReferenceCandidates } from '../services/productService.js';
import { clearAllOperationSessions } from '../utils/operationSessionCoordinator.js';
import { clearMenuSession } from '../utils/menuSessionStore.js';
import { getMessageChatId, getMessageUserId } from '../utils/messageContext.js';
import { normalizeTireSize } from '../utils/normalizeTireSize.js';
import { clearLastQuery, saveLastQuery, type QueriedProduct } from '../utils/lastQueryStore.js';
import { saveProductActionSession } from '../utils/productActionSessionStore.js';
import { formatProductChoiceQuestion, formatProductList } from './pneuCommand.js';
import { recordShortageSearch } from '../services/purchaseSuggestionService.js';

export interface MotorcycleTireQuery {
  rim: number;
  reference?: string;
  zeroStock: boolean;
}

export function parseMotorcycleTireCommand(body: string): MotorcycleTireQuery | null {
  const match = body.trim().match(/^(0\s+)?mt\s+(.+)$/i);
  if (!match) return null;

  const [, zero, size] = match;
  const zeroStock = Boolean(zero);
  if (/^\d{1,2}$/.test(size)) {
    const rim = Number(size);
    return rim > 0 ? { rim, zeroStock } : null;
  }
  if (!/^\d[\d\s/.,xR-]*C?$/i.test(size)) return null;

  const reference = normalizeMotorcycleReference(size);
  const rim = reference ? getMotorcycleTireRim(reference) : null;
  return reference && rim ? { rim, reference, zeroStock } : null;
}

function normalizeMotorcycleReference(value: string): string | null {
  return normalizeTireSize(value)
    ?.replace(/^(\d{2,3}\/\d{2,3})(?:\/| R)/, '$1-')
    .replace(/^(\d{1,2}\.\d)\.(?=\d{2}$)/, '$1-') ?? null;
}

export function getMotorcycleTireRim(reference: string): number | null {
  const match = reference.trim().toUpperCase().replace(/,/g, '.').match(/(?:R|[-/])\s*(\d{1,2})(?:\.\d+)?C?$/);
  if (!match) return null;
  const rim = Number(match[1]);
  return Number.isSafeInteger(rim) && rim > 0 ? rim : null;
}

export async function findMotorcycleTires(query: MotorcycleTireQuery) {
  const rows = await productRepository.findActiveMotorcycleTires(query.zeroStock);
  if (!query.reference) {
    return rows.filter((row) => getMotorcycleTireRim(row.reference) === query.rim);
  }

  const references = new Set(buildReferenceCandidates(query.reference).map(normalizeMotorcycleReference));
  references.delete(null);
  return rows.filter((row) => references.has(normalizeMotorcycleReference(row.reference)));
}

export function describeMotorcycleTireQuery(query: MotorcycleTireQuery): string {
  return query.reference ? `medida ${query.reference}` : `aro ${query.rim}`;
}

export async function handleMotorcycleTireCommand(
  message: Message,
  body: string
): Promise<void> {
  const query = parseMotorcycleTireCommand(body);
  if (!query) return;

  const userId = getMessageUserId(message);
  const chatId = getMessageChatId(message);
  clearLastQuery(userId, chatId);
  clearAllOperationSessions(userId, chatId);
  clearMenuSession(userId, chatId);

  try {
    const rows = await findMotorcycleTires(query);
    if (query.reference && !query.zeroStock) {
      await recordShortageSearch(async () => [...rows, ...await findMotorcycleTires({ ...query, zeroStock: true })]);
    }
    const description = describeMotorcycleTireQuery(query);
    const products: QueriedProduct[] = rows
      .map((row) => ({
        ...row,
        cashPrice: Number(row.cashPrice),
        creditPrice: Number(row.creditPrice),
        tenInstallmentPrice:
          row.tenInstallmentPrice == null ? null : Number(row.tenInstallmentPrice),
        hasPhoto: hasProductImageFile(row.imagePath),
      }));

    if (products.length === 0) {
      await message.reply(
        query.zeroStock
          ? `✅ Nenhum pneu de moto *${description}* está zerado.`
          : `📦 Nenhum pneu de moto *${description}* disponível em estoque.`
      );
      return;
    }

    const title = `PNEUS DE MOTO — ${description.toUpperCase()}${query.zeroStock ? ' — ESTOQUE ZERO' : ''}`;
    saveLastQuery(userId, chatId, `mt ${query.reference ?? query.rim}`, products);
    await message.reply(formatProductList(products, title));
    saveProductActionSession(
      userId,
      chatId,
      'awaiting_product',
      undefined,
      query.zeroStock ? 'zero_stock' : undefined
    );
    await message.reply(formatProductChoiceQuestion(ProductCategory.MOTORCYCLE_TIRE));
  } catch (error) {
    clearLastQuery(userId, chatId);
    console.error('[MOTORCYCLE TIRE]', error);
    await message.reply('❌ Erro na consulta de pneus de moto. Tente novamente.');
  }
}
