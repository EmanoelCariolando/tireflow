import { Message } from 'whatsapp-web.js';
import { handleFinancialCommand, handleFinancialConversation, isFinancialCommand } from '../commands/financialCommand.js';
import { isTireFlapCommand, handleTireFlapCommand } from '../commands/tireFlapCommand.js';
import { parseInnerTubeCommand, handleInnerTubeCommand } from '../commands/innerTubeCommand.js';
import { parseRetreadedTireCommand, handleRetreadedTireCommand } from '../commands/retreadedTireCommand.js';
import {
  handleMotorcycleTireCommand,
  parseMotorcycleTireCommand,
} from '../commands/motorcycleTireCommand.js';
import {
  isPneuCommand,
  handlePneuCommand,
  isPneuHelpCommand,
  handlePneuHelpCommand,
  isStandaloneTireSizeCommand,
  isTireSizeLikeCommand,
  handleLegacyPneuCommandNotice,
} from '../commands/pneuCommand.js';
import { isSaleCommand, handleSaleCommand, handleSaleConversation } from '../commands/saleCommand.js';
import { isEntryCommand, handleEntryCommand, handleEntryConversation } from '../commands/entryCommand.js';
import {
  isAdjustmentCommand,
  handleAdjustmentCommand,
  handleAdjustmentConversation,
} from '../commands/adjustmentCommand.js';
import { isPriceCommand, handlePriceCommand, handlePriceConversation } from '../commands/priceCommand.js';
import { isGroupIdCommand, handleGroupIdCommand } from '../commands/groupIdCommand.js';
import { isLowStockCommand, handleLowStockCommand } from '../commands/lowStockCommand.js';
import { isBestSellersCommand, handleBestSellersCommand } from '../commands/bestSellersCommand.js';
import { isTodayReportCommand, handleTodayReportCommand } from '../commands/todayReportCommand.js';
import {
  isMenuCommand,
  handleMenuCommand,
  handleMenuSelection,
  isZeroStockCommand,
  handleZeroStockCommand,
} from '../commands/menuCommand.js';
import {
  handleAddPhotoCommand,
  handleAddPhotoConversation,
  handlePhotoCommand,
  isAddPhotoCommand,
  isPhotoCommand,
} from '../commands/productPhotoCommand.js';
import env from '../config/env.js';
import { getSerializedMessageId, hasValidMessageIdentity, isGroupMessage } from '../utils/messageContext.js';
import { markMessageForProcessing } from '../utils/messageDeduplication.js';
import { anonymizeIdentifier } from '../services/logger.js';
import { handleStatusCommand, isStatusCommand } from '../commands/statusCommand.js';
import {
  handleLocationCommand,
  handleLocationConversation,
  isLocationCommand,
} from '../commands/locationCommand.js';
import { getMessageChatId, getMessageUserId } from '../utils/messageContext.js';
import {
  clearAllOperationSessions,
  clearExpiredOperationSessions,
  hasActiveOperationSession,
  isOperationStartCommand,
  runOperationMessage,
} from '../utils/operationSessionCoordinator.js';
import {
  handleProductRegistrationConversation,
  handleProductRegistrationStart,
  isProductRegistrationCommand,
} from '../commands/productRegistrationCommand.js';
import { isCancellationResponse } from '../utils/operationResponse.js';
import { getSaleSession } from '../utils/saleSessionStore.js';
import { getEntrySession } from '../utils/entrySessionStore.js';
import { getProductRegistrationSession } from '../utils/productRegistrationSessionStore.js';
import { handleProductActionConversation } from '../commands/productActionCommand.js';
import { handleBossPrivateMessage } from '../commands/bossPendingCommand.js';
import { isBoss } from '../services/bossPendingService.js';
import {
  handlePendingSaleCommand,
  handlePendingSaleConversation,
  isPendingSaleCommand,
} from '../commands/pendingSaleCommand.js';
import {
  handleBatteryCommand,
  isBatterySearchCommand,
} from '../commands/batteryCommand.js';
import {
  handleMonthlyInventoryReportConversation,
  handleMonthlyInventoryReportCommand,
  isMonthlyInventoryReportCommand,
} from '../commands/monthlyInventoryReportCommand.js';
import {
  handleMonthlyCommissionReportCommand,
  handleMonthlyCommissionReportConversation,
  isMonthlyCommissionReportCommand,
} from '../commands/monthlyCommissionReportCommand.js';
import { formatSimilarProductSearchHelp } from '../commands/productSearchHelp.js';
import { clearLastQuery } from '../utils/lastQueryStore.js';
import {
  handleProductNameCommand, handleProductNameConversation, isProductNameCommand,
} from '../commands/productNameCommand.js';

/**
 * Message Handler (Fase 3)
 * 
 * Responsible for:
 * - Receiving incoming WhatsApp messages
 * - Identifying commands
 * - Routing to the appropriate command handler
 * 
 * Architecture rule (from SPEC):
 * - messageHandler only identifies commands.
 * - commands handle the conversation flow.
 */
export async function handleIncomingMessage(message: Message): Promise<void> {
  const messageId = message.id as { fromMe?: boolean } | undefined;
  if (message.fromMe || messageId?.fromMe) {
    return;
  }

  getSerializedMessageId(message);
  if (!hasValidMessageIdentity(message)) {
    return;
  }

  if (!markMessageForProcessing(message)) {
    console.warn('[MESSAGE] Duplicate WhatsApp event ignored.');
    return;
  }

  const body = message.body?.trim() || '';

  if (body && isGroupIdCommand(body)) {
    await handleGroupIdCommand(message);
    return;
  }

  const authorized = isAuthorizedChat(message);
  // The boss's private chat is open only for closing their own reservations.
  if (!authorized && (isGroupMessage(message) || !await isBoss(message.from))) {
    return;
  }

  const processed = await runOperationMessage(
    getMessageUserId(message), getMessageChatId(message),
    () => authorized ? handleAuthorizedMessage(message, body) : handleBossPrivateMessage(message, body)
  );
  if (!processed) {
    await message.reply('⏳ Processando sua mensagem anterior. Aguarde a conclusão e envie o comando novamente. Esta mensagem não foi aplicada.');
  }
}

async function handleAuthorizedMessage(message: Message, body: string): Promise<void> {
  console.log('[MESSAGE] Incoming authorized message.', {
    command: identifyCommand(body, message.hasMedia),
    user: anonymizeIdentifier(message.author || message.from),
    chatType: isGroupMessage(message) ? 'group' : 'private',
    hasMedia: message.hasMedia,
  });

  const userId = getMessageUserId(message);
  const chatId = getMessageChatId(message);
  // Expired sessions are discarded silently so this same message can start a fresh flow.
  clearExpiredOperationSessions(userId, chatId);

  const activeProductRegistration = getProductRegistrationSession(userId, chatId);

  if (
    isCancellationResponse(body) &&
    activeProductRegistration?.origin === 'entry' &&
    await handleProductRegistrationConversation(message, body)
  ) {
    return;
  }

  if (isCancellationResponse(body) && hasActiveOperationSession(userId, chatId)) {
    clearAllOperationSessions(userId, chatId);
    await message.reply('❌ Operação cancelada.');
    return;
  }

  const activeSale = getSaleSession(userId, chatId);
  if (
    activeSale &&
    (activeSale.step === 'awaiting_additional_measure' ||
      activeSale.step === 'awaiting_additional_item' ||
      activeSale.step === 'awaiting_additional_quantity') &&
    await handleSaleConversation(message, body)
  ) {
    return;
  }

  const activeEntry = getEntrySession(userId, chatId);
  if (
    activeEntry?.step === 'awaiting_additional_item' &&
    !activeProductRegistration &&
    await handleEntryConversation(message, body)
  ) {
    return;
  }

  // A fresh tire query intentionally abandons every incompatible operation.
  if (body && isPneuCommand(body)) {
    clearLastQuery(userId, chatId);
    await handleLegacyPneuCommandNotice(message);
    return;
  }

  if (body && isZeroStockCommand(body)) {
    await handleZeroStockCommand(message, body);
    return;
  }

  if (isOperationStartCommand(body) && hasActiveOperationSession(userId, chatId)) {
    await message.reply('⚠️ Você possui uma operação em andamento.\n\nDigite: confirmar ou cancelar');
    return;
  }

  if (await handleFinancialConversation(message, body)) return;
  if (isFinancialCommand(body)) {
    await handleFinancialCommand(message, body);
    return;
  }

  if (await handleMonthlyInventoryReportConversation(message, body)) {
    return;
  }

  if (await handleMonthlyCommissionReportConversation(message, body)) {
    return;
  }

  if (await handleProductRegistrationConversation(message, body)) {
    return;
  }

  if (await handleAddPhotoConversation(message, body)) {
    return;
  }

  if (await handleLocationConversation(message, body)) {
    return;
  }

  if (await handleProductNameConversation(message, body)) {
    return;
  }

  if (await handlePriceConversation(message, body)) {
    return;
  }

  if (await handleAdjustmentConversation(message, body)) {
    return;
  }

  if (await handleEntryConversation(message, body)) {
    return;
  }

  if (await handleSaleConversation(message, body)) {
    return;
  }

  if (await handlePendingSaleConversation(message, body)) {
    return;
  }

  if (await handleProductActionConversation(message, body)) {
    return;
  }

  if (!body) {
    return;
  }

  if (await handleMenuSelection(message, body)) {
    return;
  }

  if (isMenuCommand(body)) {
    await handleMenuCommand(message);
    return;
  }

  if (isPneuHelpCommand(body)) {
    await handlePneuHelpCommand(message);
    return;
  }

  if (isBatterySearchCommand(body)) {
    await handleBatteryCommand(message, body);
    return;
  }

  if (isTireFlapCommand(body)) {
    await handleTireFlapCommand(message);
    return;
  }

  if (parseInnerTubeCommand(body)) {
    await handleInnerTubeCommand(message, body);
    return;
  }

  if (parseRetreadedTireCommand(body)) {
    await handleRetreadedTireCommand(message, body);
    return;
  }

  if (parseMotorcycleTireCommand(body)) {
    await handleMotorcycleTireCommand(message, body);
    return;
  }

  const similarProductSearchHelp = formatSimilarProductSearchHelp(body);
  if (similarProductSearchHelp) {
    clearLastQuery(userId, chatId);
    await message.reply(similarProductSearchHelp);
    return;
  }

  if (isStandaloneTireSizeCommand(body) || isTireSizeLikeCommand(body)) {
    await handlePneuCommand(message, body);
    return;
  }

  if (isSaleCommand(body)) {
    await handleSaleCommand(message, body);
    return;
  }

  if (isEntryCommand(body)) {
    await handleEntryCommand(message, body);
    return;
  }

  if (isAdjustmentCommand(body)) {
    await handleAdjustmentCommand(message, body);
    return;
  }

  if (isPriceCommand(body)) {
    await handlePriceCommand(message, body);
    return;
  }

  if (isProductRegistrationCommand(body)) {
    await handleProductRegistrationStart(message);
    return;
  }

  if (isStatusCommand(body)) {
    await handleStatusCommand(message);
    return;
  }

  if (isPhotoCommand(body)) {
    await handlePhotoCommand(message, body);
    return;
  }

  if (isAddPhotoCommand(body)) {
    await handleAddPhotoCommand(message, body);
    return;
  }

  if (isLocationCommand(body)) {
    await handleLocationCommand(message, body);
    return;
  }

  if (isProductNameCommand(body)) {
    await handleProductNameCommand(message, body);
    return;
  }

  if (isLowStockCommand(body)) {
    await handleLowStockCommand(message);
    return;
  }

  if (isBestSellersCommand(body)) {
    await handleBestSellersCommand(message);
    return;
  }

  if (isTodayReportCommand(body)) {
    await handleTodayReportCommand(message);
    return;
  }

  if (isMonthlyInventoryReportCommand(body)) {
    await handleMonthlyInventoryReportCommand(message, /estoque/i.test(body) ? 'stock' : undefined);
    return;
  }

  if (isMonthlyCommissionReportCommand(body)) {
    await handleMonthlyCommissionReportCommand(message);
    return;
  }

  if (isPendingSaleCommand(body)) {
    await handlePendingSaleCommand(message);
    return;
  }
}

function identifyCommand(body: string, hasMedia: boolean): string {
  if (!body) return hasMedia ? 'media' : 'empty';
  return body.trim().split(/\s+/, 1)[0]?.toLowerCase() || 'unknown';
}

export function isAuthorizedChat(message: Message): boolean {
  if (!hasValidMessageIdentity(message)) return false;
  if (isGroupMessage(message)) {
    return Boolean(env.whatsappOfficialGroupId) && message.from === env.whatsappOfficialGroupId;
  }

  return env.nodeEnv !== 'production' && env.allowPrivateTestMode;
}
