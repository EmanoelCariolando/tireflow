import { Message } from 'whatsapp-web.js';
import { normalizeTireSize } from '../utils/normalizeTireSize.js';
import { clearLastQuery, saveLastQuery, QueriedProduct } from '../utils/lastQueryStore.js';
import { formatCurrency } from '../utils/formatCurrency.js';
import { getMessageChatId, getMessageUserId } from '../utils/messageContext.js';
import { clearAllOperationSessions } from '../utils/operationSessionCoordinator.js';
import { formatStockLocationLine, normalizeStockLocation } from '../utils/stockLocation.js';
import {
  findActiveProductsByReference,
  findAvailableProductsByReference,
  findSuggestedActiveReferences,
} from '../services/productService.js';
import { recordShortageSearch } from '../services/purchaseSuggestionService.js';
import env from '../config/env.js';
import { clearMenuSession } from '../utils/menuSessionStore.js';
import { saveProductActionSession } from '../utils/productActionSessionStore.js';
import { ProductCategory } from '@prisma/client';
import { isBatteryCategory, isInnerTubeCategory, isTireFlapCategory } from '../utils/productCategory.js';
import { formatSimilarProductSearchHelp } from './productSearchHelp.js';

/**
 * Pneu Command - Fase 6 (Consulta real no banco)
 * 
 * Responsibilities:
 * - Detect a standalone tire size
 * - Normalize the tire size (175/70 R14 etc.)
 * - Return a numbered list of active matching products with stock
 * - Save the last query in memory for 9 minutes
 * 
 * Does NOT start any sale/operation by itself.
 * Sale is handled by saleCommand.
 */

export function formatProductList(
  products: QueriedProduct[],
  normalized: string,
  showStockLocation?: boolean
): string {
  let text = `🛞 *${normalized}*\n\n`;
  const locationsEnabled = showStockLocation ?? env.inventoryLocationsEnabled;

  products.forEach((product, index) => {
    const num = index + 1;
    const label = product.category === ProductCategory.MOTORCYCLE_TIRE
      ? `${product.reference} — ${product.description}`
      : product.description;
    text += `${num}️⃣ *${label}*\n`;
    text += `📦 Estoque: *${product.stock}*\n`;
    if (locationsEnabled) {
      const stockLocationLine =
        formatStockLocationLine(product.stockLocation, true) ?? '📍 Local: *não cadastrado*';
      text += `${stockLocationLine}\n`;
    }
    text += `💰 À vista: *${formatCurrency(product.cashPrice)}*\n`;
    text += `💳 A prazo: *${formatCurrency(product.creditPrice)}*\n`;
    if (product.hasPhoto) text += '📷\n';

    if (index < products.length - 1) {
      text += '\n';
    }
  });

  if (
    locationsEnabled &&
    products.some((product) => !normalizeStockLocation(product.stockLocation))
  ) {
    text += '\n📍 Para cadastrar o local:\nlocal <número>\nExemplo: local 1';
  }

  return text;
}

export function formatProductChoiceQuestion(category?: ProductCategory): string {
  if (isTireFlapCategory(category)) return '*ESCOLHA UM PROTETOR 🛡️*\n*Digite o número do protetor:*';
  if (isInnerTubeCategory(category)) {
    return '*ESCOLHA UMA CÂMARA DE AR ⭕*\n*Digite o número da câmara:*';
  }
  if (isBatteryCategory(category)) {
    return [
      '*ESCOLHA UMA BATERIA 🔋*',
      '*Digite o número da bateria:*',
    ].join('\n');
  }

  return [
    '*ESCOLHA UM PNEU 🛞*',
    '*Digite o número do pneu:*',
  ].join('\n');
}

export function isPneuHelpCommand(body: string): boolean {
  return /^(pneu|pneus)$/i.test(body.trim());
}

export function isPneuCommand(body: string): boolean {
  const normalized = body.trim().toLowerCase();
  return normalized.startsWith('pneu ') && !formatSimilarProductSearchHelp(body);
}

export async function handleLegacyPneuCommandNotice(message: Message): Promise<void> {
  await message.reply(
    [
      'ℹ️ *CONSULTA DE PNEUS*',
      '',
      'Carros: digite apenas a medida. Ex.: *175 70 14*',
      'Motos por aro: *mt 21*',
      'Motos zerados: *0 mt 21*',
      'Motos por medida: *mt 80/100-14* ou *0 mt 80/100-14* para estoque zerado.',
    ].join('\n')
  );
}

/**
 * A standalone size is a shortcut for the existing "pneu <medida>" query.
 * Rely on the query normalizer so ordinary text is not mistaken for a lookup.
 */
export function isStandaloneTireSizeCommand(body: string): boolean {
  return normalizeTireSize(body) !== null;
}

export function isTireSizeLikeCommand(body: string): boolean {
  const value = body.trim().toUpperCase();
  if (!value || !/^[0-9.,/\-\sRXCL]+$/.test(value)) return false;
  return (value.match(/\d+(?:[.,]\d+)?/g) ?? []).length >= 2;
}

export function formatReferenceSuggestions(suggestions: string[]): string {
  if (suggestions.length === 0) return '';

  return [
    'Você quis dizer:',
    '',
    ...suggestions.map((reference) => `- ${reference}`),
    '',
    '*Digite novamente a medida correta:*',
  ].join('\n');
}

export function formatResolvedReferenceNotice(
  normalized: string,
  products: QueriedProduct[]
): string {
  const references = [...new Set(products.map((product) => product.reference))];
  if (references.length === 0 || references.includes(normalized)) return '';

  if (references.length === 1) {
    return `🔎 Medida encontrada como: *${references[0]}*`;
  }

  return `🔎 Referências equivalentes: ${references
    .map((reference) => `*${reference}*`)
    .join(', ')}`;
}

function formatInvalidMeasure(suggestions: string[]): string {
  return [
    '❌ *MEDIDA INVÁLIDA*',
    ...(suggestions.length > 0 ? ['', formatReferenceSuggestions(suggestions)] : []),
    ...(suggestions.length === 0 ? ['', '*Digite novamente a medida correta:*'] : []),
  ].join('\n');
}

export async function handlePneuHelpCommand(message: Message): Promise<void> {
  await handleLegacyPneuCommandNotice(message);
}

export async function handlePneuCommand(message: Message, rawMeasure: string): Promise<void> {
  const startedAt = Date.now();

  const userId = getMessageUserId(message);
  const chatId = getMessageChatId(message);
  clearLastQuery(userId, chatId);
  clearAllOperationSessions(userId, chatId);

  try {
    const normalized = normalizeTireSize(rawMeasure);

    if (!normalized) {
      const suggestions = await findSuggestedActiveReferences(rawMeasure);
      await message.reply(formatInvalidMeasure(suggestions));
      return;
    }

    const queryStartedAt = Date.now();
    const matches = await findAvailableProductsByReference(normalized);
    const queryMs = Date.now() - queryStartedAt;
    await recordShortageSearch(() => findActiveProductsByReference(normalized));

    if (matches.length === 0) {
      const activeMatches = await findActiveProductsByReference(normalized);

      if (activeMatches.length > 0) {
        const totalStock = activeMatches.reduce((sum, product) => sum + product.stock, 0);
        const replyStartedAt = Date.now();
        const referenceNotice = formatResolvedReferenceNotice(normalized, activeMatches);
        const noticePrefix = referenceNotice ? `${referenceNotice}\n\n` : '';

        if (totalStock <= 0) {
          await message.reply(`${noticePrefix}📦 *${normalized}* — estoque *0*.`);
        } else {
          await message.reply(
            `${noticePrefix}⚠️ Nenhum pneu de *${normalized}* disponível.`
          );
        }

        const replyMs = Date.now() - replyStartedAt;
        console.log(
          `[PNEU] ${message.from} -> ${normalized} (0 disponíveis, ${activeMatches.length} ativos, estoque=${totalStock}) queryMs=${queryMs} replyMs=${replyMs} totalMs=${
            Date.now() - startedAt
          }`
        );
        return;
      }

      const replyStartedAt = Date.now();
      const suggestions = await findSuggestedActiveReferences(rawMeasure);
      const suggestionText = formatReferenceSuggestions(suggestions);
      await message.reply(
        `🔎 Nenhum pneu encontrado para *${normalized}*.` +
          (suggestionText ? `\n\n${suggestionText}` : '')
      );
      const replyMs = Date.now() - replyStartedAt;
      console.log(
        `[PNEU] ${message.from} -> ${normalized} (0 produtos) queryMs=${queryMs} replyMs=${replyMs} totalMs=${
          Date.now() - startedAt
        }`
      );
      return;
    }

    // Save the last consultation for the employee session duration.
    saveLastQuery(userId, chatId, normalized, matches);

    const referenceNotice = formatResolvedReferenceNotice(normalized, matches);
    const response =
      (referenceNotice ? `${referenceNotice}\n\n` : '') +
      formatProductList(matches, normalized);
    const replyStartedAt = Date.now();
    await message.reply(response);
    clearMenuSession(userId, chatId);
    saveProductActionSession(userId, chatId, 'awaiting_product');
    await message.reply(formatProductChoiceQuestion());
    const replyMs = Date.now() - replyStartedAt;

    console.log(
      `[PNEU] ${message.from} -> ${normalized} (${matches.length} produtos) queryMs=${queryMs} replyMs=${replyMs} totalMs=${
        Date.now() - startedAt
      }`
    );
  } catch (error) {
    clearLastQuery(userId, chatId);
    console.error('[PNEU] Error:', error);
    await message.reply('❌ *ERRO NA CONSULTA*\nTente novamente.');
  }
}
