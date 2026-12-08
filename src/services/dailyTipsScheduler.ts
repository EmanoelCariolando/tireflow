import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { DAILY_TIPS_STATE_PATH } from '../config/appPaths.js';
import env from '../config/env.js';
import { productRepository } from '../repositories/productRepository.js';
import { isGroupChatId } from '../utils/messageContext.js';
import { DAILY_SEARCH_TIPS, formatDailyTip } from './dailyTipsCatalog.js';
import { sendOfficialGroupNotification } from './notificationService.js';

const CHECK_INTERVAL_MS = 30_000;
const clock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit',
});
let scheduler: NodeJS.Timeout | undefined;
let deliveryInProgress = false;

interface TipsState {
  groupId: string;
  lastSlot: string;
  cycle: number;
  seenTips: string[];
}

export function startDailyTipsScheduler(): void {
  if (scheduler || !env.dailyTipsEnabled) return;
  scheduler = setInterval(() => void sendDailyTipIfDue(), CHECK_INTERVAL_MS);
  void sendDailyTipIfDue();
  console.log(`[DAILY_TIPS] Scheduled at ${env.dailyTipsTimes.join(' and ')} (Brasília time).`);
}

export function stopDailyTipsScheduler(): void {
  if (scheduler) clearInterval(scheduler);
  scheduler = undefined;
}

export async function sendDailyTipIfDue(now = new Date()): Promise<void> {
  if (deliveryInProgress || !env.dailyTipsEnabled) return;
  const groupId = env.whatsappOfficialGroupId.trim();
  if (!isGroupChatId(groupId)) return;
  const [day, time] = clock.format(now).split(' ');
  if (!env.dailyTipsTimes.includes(time)) return;
  const slot = `${day}@${time}`;

  deliveryInProgress = true;
  try {
    const state = await readState(groupId);
    if (slot <= state.lastSlot) return;
    const categories = new Set((await productRepository.findActiveCategories()).map((row) => row.category));
    const tips = DAILY_SEARCH_TIPS.filter((tip) => categories.has(tip.category));
    if (!tips.length) return;

    const unseenTip = tips.find((tip) => !state.seenTips.includes(tip.id));
    const tip = unseenTip ?? tips[0];
    const cycle = unseenTip ? state.cycle : state.cycle + 1;
    const seenTips = unseenTip ? [...state.seenTips, tip.id] : [tip.id];
    const message = formatDailyTip(tip.examples[cycle % tip.examples.length]);

    // Save the slot before dispatch so a restart cannot repeat a possibly accepted send.
    await writeState({ groupId, lastSlot: slot, cycle, seenTips });
    await sendOfficialGroupNotification(message);
  } catch (error) {
    console.error('[DAILY_TIPS] Could not send the scheduled tip.', error);
  } finally {
    deliveryInProgress = false;
  }
}

async function readState(groupId: string): Promise<TipsState> {
  const initial = { groupId, lastSlot: '', cycle: 0, seenTips: [] };
  let content: string;
  try {
    content = await readFile(DAILY_TIPS_STATE_PATH, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return initial;
    throw error;
  }
  const state = JSON.parse(content) as TipsState | null;
  if (!state || !isGroupChatId(state.groupId) || typeof state.lastSlot !== 'string' ||
    (state.lastSlot !== '' && !/^\d{4}-\d{2}-\d{2}@\d{2}:\d{2}$/.test(state.lastSlot)) ||
    !Number.isSafeInteger(state.cycle) || state.cycle < 0 || !Array.isArray(state.seenTips) ||
    !state.seenTips.every((id) => typeof id === 'string')) {
    throw new Error('Invalid daily tips state.');
  }
  return state.groupId === groupId ? state : initial;
}

async function writeState(state: TipsState): Promise<void> {
  const temporaryPath = `${DAILY_TIPS_STATE_PATH}.tmp`;
  await mkdir(dirname(DAILY_TIPS_STATE_PATH), { recursive: true });
  await writeFile(temporaryPath, JSON.stringify(state), 'utf8');
  await rename(temporaryPath, DAILY_TIPS_STATE_PATH);
}
