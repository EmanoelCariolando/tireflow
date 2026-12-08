import { Message } from 'whatsapp-web.js';
import { isTireFlapCommand, handleTireFlapCommand } from './tireFlapCommand.js';
import { parseInnerTubeCommand, handleInnerTubeCommand } from './innerTubeCommand.js';
import { parseRetreadedTireCommand, handleRetreadedTireCommand } from './retreadedTireCommand.js';
import { handleMotorcycleTireCommand, parseMotorcycleTireCommand } from './motorcycleTireCommand.js';
import { handleBestSellersCommand } from './bestSellersCommand.js';
import { handleTodayReportCommand } from './todayReportCommand.js';
import {
  findActiveProductsByReference,
  findSuggestedActiveReferences,
} from '../services/productService.js';
import { formatCurrency } from '../utils/formatCurrency.js';
import { formatStockLocationLine } from '../utils/stockLocation.js';
import type { QueriedProduct } from '../utils/lastQueryStore.js';
import { clearLastQuery, saveLastQuery } from '../utils/lastQueryStore.js';
import { getMessageChatId, getMessageUserId } from '../utils/messageContext.js';
import { normalizeTireSize } from '../utils/normalizeTireSize.js';
import {
  clearMenuSession,
  getMenuSession,
  saveMenuSession,
} from '../utils/menuSessionStore.js';
import env from '../config/env.js';
import { handleProductRegistrationStart } from './productRegistrationCommand.js';
import { clearAllOperationSessions } from '../utils/operationSessionCoordinator.js';
import {
  formatReferenceSuggestions,
  formatResolvedReferenceNotice,
  formatProductChoiceQuestion,
} from './pneuCommand.js';
import { saveProductActionSession } from '../utils/productActionSessionStore.js';
import {
  handleZeroStockBatteryCommand,
  isBatterySearchCommand,
} from './batteryCommand.js';
import { handleMonthlyInventoryReportCommand, handleCurrentStockReportCommand } from './monthlyInventoryReportCommand.js';
import { handleMonthlyCommissionReportCommand } from './monthlyCommissionReportCommand.js';
import { formatSimilarProductSearchHelp } from './productSearchHelp.js';
import { handleFinancialCommand } from './financialCommand.js';
import { assertFinancialAdministrator, FinancialOperationError } from '../services/financialService.js';

const MENU_OPTIONS = [
  '🤖 *TIREFLOW — MENU*',
  '',
  '1️⃣ Relatório de hoje',
  '2️⃣ Mais vendidos',
  '3️⃣ Cadastrar pneu',
  '4️⃣ Relatório mensal (PDF)',
  '5️⃣ Relatório de comissões',
  '6️⃣ Pneus em estoque atual (PDF)',
];

interface MenuCommandDependencies {
  handleMonthlyInventoryReport(message: Message): Promise<void>;
  handleMonthlyCommissionReport(message: Message): Promise<void>;
  handleCurrentStockReport?(message: Message): Promise<void>;
}

const defaultMenuCommandDependencies: MenuCommandDependencies = {
  handleMonthlyInventoryReport: handleMonthlyInventoryReportCommand,
  handleMonthlyCommissionReport: handleMonthlyCommissionReportCommand,
  handleCurrentStockReport: handleCurrentStockReportCommand,
};

export function isMenuCommand(body: string): boolean {
  return body.trim().toLowerCase() === 'menu';
}

export function isZeroStockCommand(body: string): boolean {
  return /^0\s+\S/.test(body.trim());
}

export async function handleZeroStockCommand(message: Message, body: string): Promise<void> {
  const userId = getMessageUserId(message);
  const chatId = getMessageChatId(message);
  clearLastQuery(userId, chatId);
  const rawMeasure = body.trim().replace(/^0\s+/, '');
  if (parseMotorcycleTireCommand(body)) {
    await handleMotorcycleTireCommand(message, body);
    return;
  }
  if (parseRetreadedTireCommand(rawMeasure)) {
    await handleRetreadedTireCommand(message, rawMeasure, true);
    return;
  }
  if (isTireFlapCommand(rawMeasure)) {
    await handleTireFlapCommand(message, true);
    return;
  }
  if (parseInnerTubeCommand(rawMeasure)) {
    await handleInnerTubeCommand(message, rawMeasure, true);
    return;
  }
  if (isBatterySearchCommand(rawMeasure)) {
    await handleZeroStockBatteryCommand(message, rawMeasure);
    return;
  }
  const similarProductSearchHelp = formatSimilarProductSearchHelp(rawMeasure);
  if (similarProductSearchHelp) {
    await message.reply(similarProductSearchHelp);
    return;
  }
  const normalized = normalizeTireSize(rawMeasure);

  clearAllOperationSessions(userId, chatId);

  try {
    if (!normalized) {
      const suggestions = await findSuggestedActiveReferences(rawMeasure);
      const suggestionText = formatReferenceSuggestions(suggestions);
      await message.reply(
        '❌ Medida inválida. Ex.: *0 175 70 14*' +
          (suggestionText ? `\n\n${suggestionText}` : '')
      );
      return;
    }

    await replyWithZeroStockProducts(message, normalized, userId, chatId);
  } catch (error) {
    clearLastQuery(userId, chatId);
    console.error('[ZERO STOCK] Error:', error);
    await message.reply('❌ *ERRO NA CONSULTA*\nTente novamente.');
  }
}

export async function handleMenuCommand(message: Message): Promise<void> {
  const userId = getMessageUserId(message);
  const chatId = getMessageChatId(message);
  clearAllOperationSessions(userId, chatId);
  let canReverseSales = false;
  try {
    await assertFinancialAdministrator(userId);
    canReverseSales = true;
  } catch (error) {
    if (!(error instanceof FinancialOperationError)) {
      console.warn('[MENU] Could not verify access to sale reversals.');
    }
  }
  const options = canReverseSales ? [...MENU_OPTIONS, '7️⃣ Estornar venda'] : MENU_OPTIONS;
  const instructions = canReverseSales
    ? 'Responda com o número da opção.'
    : 'Responda: *1*, *2*, *3*, *4*, *5* ou *6*';
  saveMenuSession(userId, chatId);
  await message.reply([...options, '', instructions].join('\n'));
}

export async function handleMenuSelection(
  message: Message,
  body: string,
  dependencies: MenuCommandDependencies = defaultMenuCommandDependencies
): Promise<boolean> {
  const selection = body.trim();
  const userId = getMessageUserId(message);
  const chatId = getMessageChatId(message);
  const session = getMenuSession(userId, chatId);

  if (!session) {
    return false;
  }

  if (!['1', '2', '3', '4', '5', '6', '7'].includes(selection)) {
    return false;
  }

  if (selection === '7') {
    clearMenuSession(userId, chatId);
    await handleFinancialCommand(message, 'estorno');
    return true;
  }

  if (selection === '1') {
    clearMenuSession(userId, chatId);
    await handleTodayReportCommand(message);
    return true;
  }

  if (selection === '2') {
    clearMenuSession(userId, chatId);
    await handleBestSellersCommand(message);
    return true;
  }

  if (selection === '4') {
    clearMenuSession(userId, chatId);
    await dependencies.handleMonthlyInventoryReport(message);
    return true;
  }

  if (selection === '6') {
    clearMenuSession(userId, chatId);
    await (dependencies.handleCurrentStockReport ?? handleCurrentStockReportCommand)(message);
    return true;
  }

  if (selection === '5') {
    clearMenuSession(userId, chatId);
    await dependencies.handleMonthlyCommissionReport(message);
    return true;
  }

  clearMenuSession(userId, chatId);
  await handleProductRegistrationStart(message);
  return true;
}

async function replyWithZeroStockProducts(
  message: Message,
  normalized: string,
  userId: string,
  chatId: string
): Promise<void> {
  const products = await findActiveProductsByReference(normalized);
  const zeroStockProducts = products.filter((product) => product.stock <= 0);

  clearMenuSession(userId, chatId);

  if (products.length === 0) {
    const suggestions = await findSuggestedActiveReferences(normalized);
    const suggestionText = formatReferenceSuggestions(suggestions);
    await message.reply(
      `🔎 Nenhum pneu encontrado para *${normalized}*.` +
        (suggestionText ? `\n\n${suggestionText}` : '')
    );
    return;
  }

  if (zeroStockProducts.length === 0) {
    await message.reply(`✅ Nenhum pneu *${normalized}* está zerado.`);
    return;
  }

  saveLastQuery(userId, chatId, normalized, zeroStockProducts);
  const referenceNotice = formatResolvedReferenceNotice(normalized, zeroStockProducts);
  await message.reply(
    (referenceNotice ? `${referenceNotice}\n\n` : '') +
      formatZeroStockProductList(zeroStockProducts, normalized)
  );
  saveProductActionSession(userId, chatId, 'awaiting_product', undefined, 'zero_stock');
  await message.reply(formatProductChoiceQuestion());
}

export function formatZeroStockProductList(
  products: QueriedProduct[],
  normalized: string,
  inventoryLocationsEnabled = env.inventoryLocationsEnabled
): string {
  const totalLabel = products.length === 1 ? '1 modelo' : `${products.length} modelos`;
  let text = `🛞 *${normalized}*\n\n⚠️ *ESTOQUE ZERO — ${totalLabel}*\n`;

  products.forEach((product, index) => {
    text += `\n${index + 1}️⃣ *${product.description}*\n`;
    text += `📦 Estoque: *${product.stock}*\n`;
    if (inventoryLocationsEnabled) {
      const stockLocationLine =
        formatStockLocationLine(product.stockLocation, true) ?? '📍 Local: *não cadastrado*';
      text += `${stockLocationLine}\n`;
    }
    text += `💰 À vista: *${formatCurrency(product.cashPrice)}*\n`;
    text += `💳 A prazo: *${formatCurrency(product.creditPrice)}*`;
    if (index < products.length - 1) text += '\n';
  });

  return text;
}
