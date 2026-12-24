import type { Message } from 'whatsapp-web.js';
import { canResolveBossPending, isBoss } from '../services/bossPendingService.js';
import {
  closePendingSaleWithoutSale,
  decimalToNumber,
  findOpenPendingSaleById,
  findOpenPendingSales,
  PendingSaleNotOpenError,
  returnPendingSaleToStock,
  type PendingSaleWithDetails,
} from '../services/pendingSaleService.js';
import { sendBossTextNotification } from '../services/notificationService.js';
import { runPostCommitTask } from '../services/postCommitTask.js';
import { getMessageChatId, getMessageUserId } from '../utils/messageContext.js';
import {
  clearPendingSaleResolutionSession,
  getPendingSaleResolutionSession,
  savePendingSaleResolutionSession,
} from '../utils/pendingSaleSessionStore.js';
import { saveSaleSession, type SaleItem, type SaleSession } from '../utils/saleSessionStore.js';
import { formatPaymentMenu } from './saleFormatting.js';
import {
  formatPendingClosedWithoutSale,
  formatPendingKeptOpen,
  formatPendingReturned,
  formatPendingSaleList,
  formatPendingStatusQuestion,
  formatPendingTransferred,
} from './pendingSaleFormatting.js';

export const TRANSFER_REASON = 'Levado para a outra loja';
const PENDING_COMMAND_REGEX = /^pend[eê]ntes?$/i;

export function isPendingSaleCommand(body: string): boolean {
  return PENDING_COMMAND_REGEX.test(body.trim());
}

export async function handlePendingSaleCommand(message: Message): Promise<void> {
  const userId = getMessageUserId(message);
  const chatId = getMessageChatId(message);
  const pendingSales = await findOpenPendingSales();

  if (pendingSales.length > 0) {
    savePendingSaleResolutionSession({
      userId,
      chatId,
      step: 'awaiting_selection',
      pendingSaleIds: pendingSales.map((pendingSale) => pendingSale.id),
      updatedAt: Date.now(),
    });
  }

  await message.reply(formatPendingSaleList(pendingSales));
}

export async function handlePendingSaleConversation(
  message: Message,
  body: string
): Promise<boolean> {
  const userId = getMessageUserId(message);
  const chatId = getMessageChatId(message);
  const session = getPendingSaleResolutionSession(userId, chatId);
  if (!session) return false;

  const normalized = body.trim().toLowerCase();
  if (normalized === '0' || normalized === 'cancelar' || normalized === 'cancela') {
    clearPendingSaleResolutionSession(userId, chatId);
    await message.reply('❌ *OPERAÇÃO CANCELADA*');
    return true;
  }

  if (session.step === 'awaiting_selection') {
    const selection = parsePositiveInteger(normalized);
    const pendingSaleId = selection ? session.pendingSaleIds[selection - 1] : undefined;
    const pendingSale = pendingSaleId
      ? await findOpenPendingSaleById(pendingSaleId)
      : null;

    if (!pendingSale) {
      await message.reply(
        selection
          ? '⚠️ Essa pendência não está mais disponível. Digite *pendente* para atualizar a lista.'
          : '❌ Opção inválida. Digite o número de uma pendência ou *0* para cancelar.'
      );
      if (selection) clearPendingSaleResolutionSession(userId, chatId);
      return true;
    }

    const bossSale = await isBoss(pendingSale.assignedTo.phone);
    if (bossSale && !await canResolveBossPending(userId)) {
      clearPendingSaleResolutionSession(userId, chatId);
      await message.reply(`🔒 Só *${pendingSale.assignedTo.name}* ou um administrador pode dar baixa nesta pendência.`);
      return true;
    }

    savePendingSaleResolutionSession({
      ...session,
      step: 'awaiting_status',
      selectedPendingSaleId: pendingSale.id,
      updatedAt: Date.now(),
    });
    await message.reply(formatPendingStatusQuestion(pendingSale,
      bossSale ? { canCloseWithoutSale: !await isBoss(userId) } : undefined));
    return true;
  }

  const pendingSale = session.selectedPendingSaleId
    ? await findOpenPendingSaleById(session.selectedPendingSaleId)
    : null;
  if (!pendingSale) {
    clearPendingSaleResolutionSession(userId, chatId);
    await message.reply('⚠️ Essa pendência já foi resolvida. Digite *pendente* para atualizar a lista.');
    return true;
  }

  if (normalized === '1' || normalized === 'sim' || normalized === 'vendeu') {
    clearPendingSaleResolutionSession(userId, chatId);
    const saleSession = mapPendingSaleToSaleSession(pendingSale, userId, chatId);
    saveSaleSession(saleSession);
    await message.reply([
      '✅ *VENDA CONFIRMADA*',
      'Agora informe como o cliente pagou.',
      '',
      formatPaymentMenu(saleSession),
    ].join('\n'));
    return true;
  }

  if (normalized === '2' || normalized === 'nao' || normalized === 'não') {
    clearPendingSaleResolutionSession(userId, chatId);
    await message.reply(formatPendingKeptOpen(pendingSale));
    return true;
  }

  if (normalized === '3' || normalized === 'voltou' || normalized === 'devolveu') {
    const responsibleName = await getContactName(message, userId);
    try {
      const result = await returnPendingSaleToStock(pendingSale.id, userId, responsibleName);
      clearPendingSaleResolutionSession(userId, chatId);
      const confirmation = formatPendingReturned(result);
      await Promise.all([
        runPostCommitTask('pending return group confirmation', () => message.reply(confirmation)),
        runPostCommitTask('pending return boss notification', () =>
          sendBossTextNotification(`🔔 *PENDÊNCIA DEVOLVIDA AO ESTOQUE*\n\n${confirmation}`)
        ),
      ]);
    } catch (error) {
      clearPendingSaleResolutionSession(userId, chatId);
      if (error instanceof PendingSaleNotOpenError) {
        await message.reply('⚠️ Essa pendência já foi resolvida por outra pessoa.');
        return true;
      }
      console.error('[PENDING_SALE] Error returning reserved stock:', error);
      await message.reply('Ocorreu um erro ao devolver os pneus ao estoque. Tente novamente.');
    }
    return true;
  }

  const boss = await isBoss(pendingSale.assignedTo.phone)
    ? { canCloseWithoutSale: !await isBoss(userId) }
    : undefined;
  if (boss && (normalized === '4' || (normalized === '5' && boss.canCloseWithoutSale))) {
    clearPendingSaleResolutionSession(userId, chatId);
    const transferred = normalized === '4';
    try {
      const closed = await closePendingSaleWithoutSale(pendingSale.id, userId, await getContactName(message, userId),
        transferred ? TRANSFER_REASON : 'Uso próprio, sem venda');
      const confirmation = transferred ? formatPendingTransferred(closed) : formatPendingClosedWithoutSale(closed);
      await Promise.all([
        runPostCommitTask('pending exit group confirmation', () => message.reply(confirmation)),
        runPostCommitTask('pending exit boss notification', () => sendBossTextNotification(confirmation)),
      ]);
    } catch (error) {
      if (!(error instanceof PendingSaleNotOpenError)) console.error('[PENDING_SALE] Error closing without a sale:', error);
      await message.reply(error instanceof PendingSaleNotOpenError
        ? '⚠️ Essa pendência já foi resolvida por outra pessoa.'
        : 'Ocorreu um erro ao encerrar a pendência. Tente novamente.');
    }
    return true;
  }

  await message.reply(`❌ Opção inválida.\n\n${formatPendingStatusQuestion(pendingSale, boss)}`);
  return true;
}

export function mapPendingSaleToSaleSession(
  pendingSale: PendingSaleWithDetails,
  userId: string,
  chatId: string
): SaleSession {
  const items: SaleItem[] = pendingSale.items.map((item) => ({
    productId: item.productId,
    reference: item.reference,
    description: item.description,
    quantity: item.quantity,
    cashPrice: Number(item.cashPrice),
    creditPrice: Number(item.creditPrice),
    tenInstallmentPrice: item.tenInstallmentPrice == null ? null : Number(item.tenInstallmentPrice),
    priceType: item.priceType === '10X' ? '10X' : item.priceType === 'A prazo' ? 'A prazo' : 'À vista',
    unitPrice: item.priceType === '10X' ? Number(item.tenInstallmentPrice ?? item.unitPrice) : item.priceType === 'A prazo' ? Number(item.creditPrice) : Number(item.cashPrice),
    totalValue: item.quantity * (
      item.priceType === '10X' ? Number(item.tenInstallmentPrice ?? item.unitPrice) : item.priceType === 'A prazo' ? Number(item.creditPrice) : Number(item.cashPrice)
    ),
  }));
  const lastItem = items.at(-1)!;
  const sharedPriceType = items.every((item) => item.priceType === items[0]?.priceType)
    ? items[0]?.priceType
    : undefined;

  return {
    userId,
    chatId,
    step: 'awaiting_payment',
    productId: lastItem.productId,
    reference: lastItem.reference,
    description: lastItem.description,
    quantity: lastItem.quantity,
    cashPrice: lastItem.cashPrice,
    creditPrice: lastItem.creditPrice,
    tenInstallmentPrice: lastItem.tenInstallmentPrice,
    unitPrice: lastItem.unitPrice,
    totalValue: Number(pendingSale.totalValue),
    priceType: sharedPriceType,
    originalTotalValue: decimalToNumber(pendingSale.originalTotalValue),
    discountPercent: decimalToNumber(pendingSale.discountPercent),
    discountAmount: decimalToNumber(pendingSale.discountAmount),
    items,
    pendingSaleId: pendingSale.id,
    pendingAssigneeId: pendingSale.assignedTo.phone,
    pendingAssigneeName: pendingSale.assignedTo.name,
    wasPending: true,
    updatedAt: Date.now(),
  };
}

function parsePositiveInteger(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function getContactName(message: Message, fallback: string): Promise<string> {
  try {
    const contact = await message.getContact();
    return contact.pushname || contact.name || contact.number || fallback;
  } catch {
    return fallback;
  }
}
