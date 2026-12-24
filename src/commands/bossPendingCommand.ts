import type { Message } from 'whatsapp-web.js';
import { formatPaymentMenu } from './saleFormatting.js';
import { handleSaleConversation } from './saleCommand.js';
import { getContactName, isPendingSaleCommand, mapPendingSaleToSaleSession, TRANSFER_REASON } from './pendingSaleCommand.js';
import {
  formatBossDone,
  formatBossHint,
  formatBossPartQuestion,
  formatBossPendingList,
  formatBossPendingQuestion,
  formatBossQuantityQuestion,
  formatPendingReturned,
  formatPendingTransferred,
  formatStillWithBoss,
} from './pendingSaleFormatting.js';
import {
  findOpenBossPendingSales,
  isBoss,
  isPausedByBoss,
  readBossPendingState,
  writeBossPendingState,
  type BossPendingAction,
} from '../services/bossPendingService.js';
import { sendOfficialGroupNotification } from '../services/notificationService.js';
import {
  canSplitPendingSale,
  closePendingSaleWithoutSale,
  findOpenPendingSaleById,
  PendingSaleNotOpenError,
  returnPendingSaleToStock,
  splitPendingSale,
  type PendingSaleWithDetails,
} from '../services/pendingSaleService.js';
import { runPostCommitTask } from '../services/postCommitTask.js';
import { parseBinaryResponse } from '../utils/binaryResponse.js';
import { getMessageChatId, getMessageUserId } from '../utils/messageContext.js';
import { clearExpiredOperationSessions } from '../utils/operationSessionCoordinator.js';
import { isCancellationResponse } from '../utils/operationResponse.js';
import { getSaleSession, saveSaleSession } from '../utils/saleSessionStore.js';

/** The boss's private chat accepts only answers about products they took; every other command stays in the group. */
export async function handleBossPrivateMessage(message: Message, body: string): Promise<void> {
  const userId = getMessageUserId(message);
  const chatId = getMessageChatId(message);
  clearExpiredOperationSessions(userId, chatId);

  const sale = getSaleSession(userId, chatId);
  if (sale?.bossPrivate && sale.pendingSaleId) {
    await handleSaleConversation(message, body);
    if (getSaleSession(userId, chatId)) return;
    if (await findOpenPendingSaleById(sale.pendingSaleId)) {
      await leaveForLater(message, 'Nada foi registrado. A pendência continua aberta.');
      return;
    }
    await askNext(message);
    return;
  }

  if (isPendingSaleCommand(body)) {
    await askNext(message, true);
    return;
  }

  const state = await readBossPendingState();
  const answer = body.trim().toLowerCase();
  const hint = async (text: string) => {
    // Attempts to answer always get help; ordinary chat gets it only once.
    if (state.hinted && !/^\d[\d\s]*$/.test(answer)) return;
    await writeBossPendingState({ ...state, hinted: true });
    await message.reply(formatBossHint(text));
  };

  if (state.step === 'choose') {
    if (answer === '0' || isCancellationResponse(answer)) {
      await stopAsking();
      await message.reply('Tudo bem, fica para depois.\nQuando quiser dar a baixa, digite *pendente*.');
      return;
    }
    const open = await findOpenBossPendingSales();
    const listed = state.listedIds ?? [];
    const chosenId = /^\d+$/.test(answer) ? listed[Number(answer) - 1] : undefined;
    const chosen = open.find((sale) => sale.id === chosenId);
    if (chosen) {
      await writeBossPendingState({ stillWithBossAt: state.stillWithBossAt, askedId: chosen.id });
      await message.reply(formatBossPendingQuestion(chosen, open.length - 1));
    } else if (chosenId) await askNext(message, true, '✅ Essa pendência já foi resolvida.');
    else {
      // The numbers must keep matching the list on screen, so show the same one again.
      const shown = listed.flatMap((id) => open.find((sale) => sale.id === id) ?? []);
      if (shown.length !== listed.length) await askNext(message, true);
      else await hint(formatBossPendingList(shown));
    }
    return;
  }

  // Without an open question this is an ordinary conversation with the store's number.
  if (!state.askedId) return;

  const pendingSale = await findOpenPendingSaleById(state.askedId);
  if (!pendingSale || !await isBoss(pendingSale.assignedTo.phone)) {
    await stopAsking();
    await askNext(message, false, '✅ Essa pendência já foi resolvida.');
    return;
  }

  const ask = async (text: string) => {
    await writeBossPendingState({ ...state, step: undefined, action: undefined, hinted: false });
    await message.reply(text);
  };
  if (state.step === 'paying') {
    // The payment conversation is kept in memory; a bare number must not fall through to the first question.
    await ask(`⌛ *A VENDA NÃO FOI CONCLUÍDA*\nNada foi registrado. Vamos de novo.\n\n${formatBossPendingQuestion(pendingSale)}`);
    return;
  }
  if (answer === '0' || isCancellationResponse(answer)) {
    if (state.step) await ask(formatBossPendingQuestion(pendingSale));
    else await leaveForLater(message, 'Tudo bem, essa pendência continua aberta.');
    return;
  }

  if (!state.step) {
    if (/^(4|ainda.*)$/.test(answer)) {
      state.stillWithBossAt[pendingSale.id] = new Date().toISOString();
      await writeBossPendingState({ stillWithBossAt: state.stillWithBossAt });
      await askNext(message, false, formatStillWithBoss(pendingSale));
      return;
    }
    const action = parseAction(answer);
    if (!action) {
      await hint(formatBossPendingQuestion(pendingSale));
      return;
    }
    const units = pendingSale.items.reduce((sum, item) => sum + item.quantity, 0);
    if (units > 1 && canSplitPendingSale(pendingSale)) {
      const step = pendingSale.items.length > 1 ? 'part' : 'quantity';
      await writeBossPendingState({ ...state, step, action, hinted: false });
      await message.reply(step === 'part'
        ? formatBossPartQuestion(pendingSale, action)
        : formatBossQuantityQuestion(pendingSale, action));
      return;
    }
    await resolve(message, pendingSale, action);
    return;
  }

  const action = state.action;
  if (!action) {
    await ask(formatBossPendingQuestion(pendingSale));
    return;
  }
  if (state.step === 'part') {
    const everything = parseBinaryResponse(answer);
    if (everything === null) await hint(formatBossPartQuestion(pendingSale, action));
    else if (everything) await resolve(message, pendingSale, action);
    else {
      await writeBossPendingState({ ...state, step: 'quantity', hinted: false });
      await message.reply(formatBossQuantityQuestion(pendingSale, action));
    }
    return;
  }

  const match = answer.match(pendingSale.items.length > 1 ? /^(\d+)\s+(\d+)$/ : /^()(\d+)$/);
  const item = match && pendingSale.items[match[1] ? Number(match[1]) - 1 : 0];
  const quantity = Number(match?.[2]);
  if (!item || quantity < 1 || quantity > item.quantity) {
    await hint(formatBossQuantityQuestion(pendingSale, action));
    return;
  }
  await resolve(message, pendingSale, action, { itemId: item.id, quantity });
}

async function resolve(
  message: Message,
  original: PendingSaleWithDetails,
  action: BossPendingAction,
  part?: { itemId: string; quantity: number }
): Promise<void> {
  const userId = getMessageUserId(message);
  const chatId = getMessageChatId(message);
  try {
    const pendingSale = part ? await splitPendingSale(original.id, part.itemId, part.quantity) : original;
    if (action === 'sold') {
      const { stillWithBossAt } = await readBossPendingState();
      await writeBossPendingState({ stillWithBossAt, askedId: pendingSale.id, step: 'paying', action });
      const session = { ...mapPendingSaleToSaleSession(pendingSale, userId, chatId), bossPrivate: true };
      saveSaleSession(session);
      await message.reply(`👍 *Agora informe como o cliente pagou.*\n\n${formatPaymentMenu(session)}\n\nPara desistir, digite *cancelar*.`);
      return;
    }

    const name = await getContactName(message, original.assignedTo.name);
    const text = action === 'returned'
      ? formatPendingReturned(await returnPendingSaleToStock(pendingSale.id, userId, name))
      : formatPendingTransferred(await closePendingSaleWithoutSale(pendingSale.id, userId, name, TRANSFER_REASON));
    await stopAsking();
    await Promise.all([
      runPostCommitTask('boss pending private confirmation', () =>
        askNext(message, false, formatBossDone(pendingSale, action))),
      runPostCommitTask('boss pending group confirmation', () =>
        sendOfficialGroupNotification(`${text}\n👤 Baixa feita por: *${original.assignedTo.name}*`)),
    ]);
  } catch (error) {
    if (error instanceof PendingSaleNotOpenError) {
      await stopAsking();
      await message.reply('✅ Essa pendência já foi resolvida por outra pessoa.');
      return;
    }
    console.error('[BOSS_PENDING] Error resolving a reservation:', error);
    await message.reply('Não consegui registrar agora. Digite *pendente* para conferir e tentar de novo.');
  }
}

function parseAction(answer: string): BossPendingAction | null {
  if (/^(1|vendi)$/.test(answer)) return 'sold';
  if (/^(2|levei)$/.test(answer)) return 'transferred';
  if (/^(3|devolvi)$/.test(answer)) return 'returned';
  return null;
}

async function stopAsking(): Promise<void> {
  const { stillWithBossAt } = await readBossPendingState();
  await writeBossPendingState({ stillWithBossAt });
}

/** Leaving one reservation open must not block the others. */
async function leaveForLater(message: Message, text: string): Promise<void> {
  if ((await findOpenBossPendingSales()).length > 1) {
    await askNext(message, true, text);
    return;
  }
  await stopAsking();
  await message.reply(`${text}\nQuando quiser dar a baixa, digite *pendente*.`);
}

/** Asks about the only reservation left or lets the boss choose one, in the same message that confirms the previous answer. */
async function askNext(message: Message, requested = false, done?: string): Promise<void> {
  const { stillWithBossAt } = await readBossPendingState();
  const open = await findOpenBossPendingSales();
  const state = { stillWithBossAt: Object.fromEntries(
    Object.entries(stillWithBossAt).filter(([id]) => open.some((sale) => sale.id === id))
  ) };
  const waiting = open.filter((sale) => requested || !isPausedByBoss(state, sale.id));
  const only = waiting.length === 1 ? waiting[0] : undefined;
  if (only) await writeBossPendingState({ ...state, askedId: only.id });
  else if (waiting.length) await writeBossPendingState({ ...state, step: 'choose', listedIds: waiting.map((sale) => sale.id) });
  else await writeBossPendingState(state);
  const following = only
    ? formatBossPendingQuestion(only, open.length - 1)
    : waiting.length ? formatBossPendingList(waiting) : open.length === 0 ? '🎉 *TUDO EM DIA!*\nVocê não tem mais nenhuma pendência.' : undefined;
  const text = [done, following].filter(Boolean).join('\n\n➖➖➖➖➖\n\n');
  if (text) await message.reply(text);
}
