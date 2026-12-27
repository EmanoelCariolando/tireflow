import { Message, MessageMedia } from 'whatsapp-web.js';
import env, { DEFAULT_BRANCH_NAME } from '../config/env.js';
import { whatsappClient } from '../whatsapp/client.js';
import { isGroupChatId, isIndividualChatId } from '../utils/messageContext.js';

const privateChatIdCache = new Map<string, string>();
let privateSendQueue: Promise<void> = Promise.resolve();
const PRIVATE_SEND_ATTEMPTS = 2;
const PRIVATE_OPERATION_TIMEOUT_MS = 20_000;

export interface CaptionedMedia {
  media: MessageMedia;
  caption: string;
}

export class NotificationTimeoutError extends Error {}

function withTimeout<T>(operation: Promise<T>, milliseconds = PRIVATE_OPERATION_TIMEOUT_MS): Promise<T> {
  let timeout: NodeJS.Timeout;
  const result = Promise.race([
    operation,
    new Promise<T>((_, reject) => {
      timeout = setTimeout(
        () => reject(new NotificationTimeoutError(`WhatsApp operation timed out after ${milliseconds}ms.`)),
        milliseconds
      );
    }),
  ]);
  return result.finally(() => clearTimeout(timeout));
}

/**
 * Adds the installation branch to a private owner notification.
 * Group messages must not use this formatter.
 */
export function formatPrivateOwnerNotification(
  text: string,
  branchName = env.branchName
): string {
  const normalizedBranchName = branchName.trim() || DEFAULT_BRANCH_NAME;
  const header = `🏢 ${normalizedBranchName}`;

  if (text === header || text.startsWith(`${header}\n`)) {
    return text;
  }

  return `${header}\n\n${text}`;
}

function normalizePhoneNumber(value: string): string | null {
  if (!value) {
    return null;
  }

  const digits = value.replace(/\D/g, '');
  return digits || null;
}

async function getPrivateChatId(phoneNumberConfig: string): Promise<string | null> {
  const phoneNumber = normalizePhoneNumber(phoneNumberConfig.trim());

  if (!phoneNumber) {
    return null;
  }

  const cachedChatId = privateChatIdCache.get(phoneNumber);

  if (cachedChatId) {
    return cachedChatId;
  }

  let contactId: Awaited<ReturnType<typeof whatsappClient.getNumberId>>;

  try {
    contactId = await withTimeout(whatsappClient.getNumberId(phoneNumber));
  } catch (error) {
    console.warn('[NOTIFICATION] Could not resolve private WhatsApp number.', {
      phoneNumber,
      error,
    });
    return null;
  }

  if (!contactId) {
    return null;
  }

  privateChatIdCache.set(phoneNumber, contactId._serialized);
  return contactId._serialized;
}

export function hasBossNotificationTarget(): boolean {
  return Boolean(normalizePhoneNumber(env.bossPrivateNumber.trim()));
}

export async function getBossChatId(): Promise<string | null> {
  const bossChatId = await getPrivateChatId(env.bossPrivateNumber);

  if (!bossChatId) {
    console.warn('BOSS_PRIVATE_NUMBER is not configured or is not registered on WhatsApp.');
  }

  return bossChatId;
}

export function getOwnerChatId(): Promise<string | null> {
  return getPrivateChatId(env.ownerPhone);
}

export async function warmUpNotificationTargets(): Promise<void> {
  const warmUpTasks: Promise<string | null>[] = [];

  if (hasBossNotificationTarget()) {
    warmUpTasks.push(getPrivateChatId(env.bossPrivateNumber));
  }

  if (normalizePhoneNumber(env.ownerPhone.trim())) {
    warmUpTasks.push(getPrivateChatId(env.ownerPhone));
  }

  if (warmUpTasks.length === 0) {
    return;
  }

  const startedAt = Date.now();
  const results = await Promise.allSettled(warmUpTasks);
  const resolvedCount = results.filter(
    (result) => result.status === 'fulfilled' && Boolean(result.value)
  ).length;

  console.log(
    `[NOTIFICATION] Private notification targets warmed up (${resolvedCount}/${warmUpTasks.length}) in ${
      Date.now() - startedAt
    }ms.`
  );
}

export async function sendBossNotification(text: string, media?: MessageMedia): Promise<void> {
  await sendBossTextNotification(text);

  if (media) {
    await sendBossMediaNotification(media);
  }
}

export async function sendBossTextNotification(text: string): Promise<void> {
  const bossChatId = await getBossChatId();

  if (!bossChatId) {
    console.warn('Private boss notification was skipped.');
    return;
  }

  await sendPrivateOwnerTextMessage(bossChatId, text, 'boss text notification');
}

export async function sendRequiredBossTextNotification(text: string): Promise<void> {
  const bossChatId = await getBossChatId();

  if (!bossChatId) {
    throw new Error('BOSS_PRIVATE_NUMBER não pôde ser localizado no WhatsApp.');
  }

  await sendPrivateOwnerTextMessage(bossChatId, text, 'monthly boss report');
}

export async function sendRequiredBossMediaNotification(media: MessageMedia, caption?: string): Promise<void> {
  const bossChatId = await getBossChatId();

  if (!bossChatId) {
    throw new Error('BOSS_PRIVATE_NUMBER não pôde ser localizado no WhatsApp.');
  }

  const content = caption ? { media, caption: formatPrivateOwnerNotification(caption) } : media;
  await sendPrivateMessage(bossChatId, content, 'monthly boss PDF');
}

export async function sendBossMediaNotification(media: MessageMedia): Promise<void> {
  const bossChatId = await getBossChatId();

  if (!bossChatId) {
    console.warn('Private boss media notification was skipped.');
    return;
  }

  await sendPrivateMessage(bossChatId, media, 'boss media notification');
}

export async function forwardMessageToBoss(messageId: string, fallbackMessage?: Message): Promise<void> {
  const bossChatId = await getBossChatId();

  if (!bossChatId) {
    console.warn('Private boss media forward was skipped.');
    return;
  }

  if (fallbackMessage) {
    try {
      console.log('[NOTIFICATION] Forwarding receipt using live message reference.');
      await withTimeout(fallbackMessage.forward(bossChatId));
      return;
    } catch (error) {
      console.warn('[NOTIFICATION] Live message forward failed. Trying to recover by id.', {
        messageId,
        error,
      });
    }
  }

  let message: Message | null = null;

  try {
    message = await withTimeout(whatsappClient.getMessageById(messageId));
  } catch (error) {
    console.warn('[NOTIFICATION] Could not recover message by id for forwarding.', {
      messageId,
      error,
    });
  }

  if (!message) {
    throw new Error('Could not recover receipt message.');
  }

  await withTimeout(message.forward(bossChatId));
}

export async function sendOwnerNotification(text: string): Promise<void> {
  const ownerChatId = await getPrivateChatId(env.ownerPhone);

  if (!ownerChatId) {
    throw new Error('Daily report destination could not be resolved.');
  }

  await sendPrivateOwnerTextMessage(ownerChatId, text, 'owner notification');
}

export async function sendOfficialGroupNotification(
  text: string,
  mentions: string[] = []
): Promise<void> {
  const groupId = env.whatsappOfficialGroupId.trim();
  if (!groupId) {
    throw new Error('WHATSAPP_OFFICIAL_GROUP_ID não está configurado.');
  }
  await withTimeout(whatsappClient.sendMessage(groupId, text, { mentions }));
}

export async function getOfficialGroupName(groupId: string): Promise<string> {
  try {
    const name = (await withTimeout(whatsappClient.getChatById(groupId), 3_000))?.name?.trim();
    if (name) return name;
  } catch {
    console.warn('[NOTIFICATION] Could not read the official group name.');
  }
  return env.branchName;
}

export async function sendOfficialGroupStockPdf(media: MessageMedia, caption: string): Promise<Message> {
  const groupId = env.whatsappOfficialGroupId.trim();
  if (!isGroupChatId(groupId)) throw new Error('Grupo oficial inválido para o PDF de estoque.');
  return withTimeout(whatsappClient.sendMessage(groupId, media, { caption }));
}

function isOwnGroupDocument(message: Message | null, groupId: string): message is Message {
  return message?.fromMe === true && message.id?.fromMe === true &&
    message.id.remote === groupId && message.type === 'document';
}

export async function pinOfficialGroupStockPdf(message: Message, previousMessageId: string | null): Promise<boolean> {
  const groupId = env.whatsappOfficialGroupId.trim();
  if ((await withTimeout(whatsappClient.getPinnedMessages(groupId))).length >= 3) {
    console.warn('[STOCK_PDF] PDF enviado sem fixação: o grupo já possui três mensagens fixadas.');
    return false;
  }
  if (!isOwnGroupDocument(message, groupId) || !await withTimeout(message.pin(7 * 24 * 60 * 60))) {
    console.warn('[STOCK_PDF] PDF enviado, mas a fixação não foi confirmada. Verifique as permissões do grupo.');
    return false;
  }
  if (previousMessageId && previousMessageId !== message.id._serialized) {
    try {
      const previous = await withTimeout(whatsappClient.getMessageById(previousMessageId));
      if (!isOwnGroupDocument(previous, groupId) || previous.id._serialized !== previousMessageId) {
        throw new Error('Mensagem anterior não pôde ser validada como documento próprio do grupo oficial.');
      }
      if (!await withTimeout(previous.unpin())) throw new Error('Desafixação anterior não foi confirmada.');
    } catch (error) { console.warn('[STOCK_PDF] Novo PDF fixado; a fixação anterior foi preservada.', error); }
  }
  return true;
}

async function sendPrivateOwnerTextMessage(
  chatId: string,
  text: string,
  label: string
): Promise<void> {
  await sendPrivateMessage(chatId, formatPrivateOwnerNotification(text), label);
}

async function sendPrivateMessage(
  chatId: string,
  content: string | MessageMedia | CaptionedMedia,
  label: string
): Promise<void> {
  await enqueuePrivateSend(() => sendPrivateMessageWithRetry(chatId, () => content, label));
}

export async function sendEmployeeNotification(
  chatId: string,
  prepare: () => Promise<string | CaptionedMedia | null>
): Promise<void> {
  if (!isIndividualChatId(chatId)) throw new Error('Invalid employee WhatsApp identifier.');
  await enqueuePrivateSend(() => sendPrivateMessageWithRetry(chatId, prepare, 'employee notification', true));
}

function enqueuePrivateSend(send: () => Promise<void>): Promise<void> {
  const queuedSend = privateSendQueue.then(send);
  privateSendQueue = queuedSend.then(() => undefined, () => undefined);
  return queuedSend;
}

async function sendPrivateMessageWithRetry(
  chatId: string,
  prepare: () => string | MessageMedia | CaptionedMedia | null | Promise<string | CaptionedMedia | null>,
  label: string,
  employeeNotification = false
): Promise<void> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= PRIVATE_SEND_ATTEMPTS; attempt++) {
    const content = await prepare();
    if (content === null) return;
    try {
      const sent = await withTimeout(typeof content === 'object' && 'media' in content
        ? whatsappClient.sendMessage(chatId, content.media, { caption: content.caption })
        : whatsappClient.sendMessage(chatId, content));
      if (!sent && employeeNotification) throw new Error('WhatsApp did not return a sent message.');
      return;
    } catch (error) {
      lastError = error;
      const details = employeeNotification ? [] : [{ chatId, error }];
      console.warn(`[NOTIFICATION] ${label} attempt ${attempt}/${PRIVATE_SEND_ATTEMPTS} failed.`, ...details);
      if (employeeNotification && error instanceof NotificationTimeoutError) throw error;
      if (attempt < PRIVATE_SEND_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  }

  const details = employeeNotification ? [] : [{ chatId, error: lastError }];
  console.error(`[NOTIFICATION] ${label} exhausted all retry attempts.`, ...details);
  throw lastError;
}
