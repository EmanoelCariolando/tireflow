import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { PENDING_REMINDER_STATE_PATH } from '../config/appPaths.js';
import env from '../config/env.js';
import { isGroupChatId } from '../utils/messageContext.js';
import { filterGroupReminder } from './bossPendingService.js';
import { findOpenPendingAssignees, findOpenPendingSales } from './pendingSaleService.js';
import { getOfficialGroupName, sendOfficialGroupNotification } from './notificationService.js';
import { sendPendingSaleEmployeeReminder } from './pendingSaleEmployeeNotification.js';
import {
  formatPendingReminder,
  getPendingMentionIds,
} from '../commands/pendingSaleFormatting.js';

const CHECK_INTERVAL_MS = 30_000;
const PRIVATE_REMINDER_TIME = '09:00';
const GROUP_REMINDER_TIME = '16:00';
export const PENDING_REMINDER_TIMES = [PRIVATE_REMINDER_TIME, GROUP_REMINDER_TIME] as const;
let scheduler: NodeJS.Timeout | null = null;
let groupSendInProgress = false;
let privateSendInProgress = false;
let lastSentKey: string | null = null;
const reminderClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit',
});

interface ReminderState {
  lastSentKey: string;
}

export function startPendingSaleReminderScheduler(): void {
  if (scheduler) return;
  scheduler = setInterval(() => void sendReminderIfDue(), CHECK_INTERVAL_MS);
  void sendReminderIfDue();
  console.log(`[PENDING_SALE] Reminders enabled at ${PRIVATE_REMINDER_TIME} (private) and ${GROUP_REMINDER_TIME} (group).`);
}

export function stopPendingSaleReminderScheduler(): void {
  if (!scheduler) return;
  clearInterval(scheduler);
  scheduler = null;
}

export function getPendingReminderSlot(now: Date): string | null {
  return PENDING_REMINDER_TIMES.find((time) => reminderClock.format(now).endsWith(time)) ?? null;
}

export async function sendReminderIfDue(now = new Date()): Promise<void> {
  const slot = getPendingReminderSlot(now);
  if (!slot) return;
  const reminderKey = `${reminderClock.format(now).slice(0, 10)}@${slot}`;
  if (slot === PRIVATE_REMINDER_TIME) {
    await sendPrivateReminders(reminderKey, now);
  } else {
    await sendGroupReminder(reminderKey, now);
  }
}

async function sendGroupReminder(reminderKey: string, now: Date): Promise<void> {
  if (groupSendInProgress) return;
  groupSendInProgress = true;
  try {
    if (lastSentKey === reminderKey || (await readState())?.lastSentKey === reminderKey) return;
    const pendingSales = await filterGroupReminder(await findOpenPendingSales(), now);
    if (pendingSales.length === 0) {
      lastSentKey = reminderKey;
      await writeState({ lastSentKey: reminderKey });
      return;
    }

    await sendOfficialGroupNotification(
      formatPendingReminder(pendingSales, now),
      getPendingMentionIds(pendingSales)
    );
    lastSentKey = reminderKey;
    await writeState({ lastSentKey: reminderKey });
    console.log(`[PENDING_SALE] Reminder ${reminderKey} sent with ${pendingSales.length} open sale(s).`);
  } catch (error) {
    console.error('[PENDING_SALE] Error sending reminder:', error);
  } finally {
    groupSendInProgress = false;
  }
}

async function sendPrivateReminders(reminderKey: string, now: Date): Promise<void> {
  const groupId = env.whatsappOfficialGroupId.trim();
  if (privateSendInProgress || !isGroupChatId(groupId)) return;
  privateSendInProgress = true;
  try {
    const assignees = await findOpenPendingAssignees();
    let groupName: Promise<string> | undefined;
    const results = await Promise.allSettled(assignees.map((assignee) =>
      sendPendingSaleEmployeeReminder(assignee, { slot: reminderKey }, () => groupName ??= getOfficialGroupName(groupId), now)
    ));
    for (const result of results) {
      if (result.status === 'rejected') console.error('[PENDING_SALE] Error sending private reminder:', result.reason);
    }
  } catch (error) {
    console.error('[PENDING_SALE] Error preparing private reminders:', error);
  } finally {
    privateSendInProgress = false;
  }
}

async function readState(): Promise<ReminderState | null> {
  try {
    const parsed = JSON.parse(await readFile(PENDING_REMINDER_STATE_PATH, 'utf8')) as Partial<ReminderState>;
    return typeof parsed.lastSentKey === 'string'
      ? { lastSentKey: parsed.lastSentKey }
      : null;
  } catch {
    return null;
  }
}

async function writeState(state: ReminderState): Promise<void> {
  await mkdir(dirname(PENDING_REMINDER_STATE_PATH), { recursive: true });
  const temporaryPath = `${PENDING_REMINDER_STATE_PATH}.tmp`;
  await writeFile(temporaryPath, JSON.stringify(state, null, 2), 'utf8');
  await rename(temporaryPath, PENDING_REMINDER_STATE_PATH);
}
