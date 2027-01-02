import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { GROUP_NEWS_STATE_PATH } from '../config/appPaths.js';
import env from '../config/env.js';
import { isGroupChatId } from '../utils/messageContext.js';
import { formatGroupNews, GROUP_NEWS } from './groupNewsCatalog.js';
import { NotificationTimeoutError, sendOfficialGroupNotification } from './notificationService.js';

const CHECK_INTERVAL_MS = 5 * 60_000;
/** A store that skipped many versions, or a new one, only hears the latest news. */
const MAX_ITEMS = 5;
const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
let scheduler: NodeJS.Timeout | undefined;
let sendInProgress = false;

/** News only arrive with an update, which restarts the bot; the timer covers updates made at night. */
export function startGroupNewsScheduler(): void {
  if (scheduler || !isGroupChatId(env.whatsappOfficialGroupId.trim())) return;
  scheduler = setInterval(() => void sendGroupNewsIfDue(), CHECK_INTERVAL_MS);
  void sendGroupNewsIfDue();
}

export function stopGroupNewsScheduler(): void {
  if (scheduler) clearInterval(scheduler);
  scheduler = undefined;
}

export async function sendGroupNewsIfDue(now = new Date(), news = GROUP_NEWS): Promise<void> {
  const time = clock.format(now);
  if (sendInProgress || time < '08:00' || time >= '20:00') return;
  sendInProgress = true;
  try {
    const announced = await readAnnounced();
    const pending = news.filter(({ id }) => !announced.includes(id));
    if (!pending.length) return;
    // Saved before the dispatch so a restart cannot repeat a message that may have been accepted.
    await writeAnnounced([...announced, ...pending.map(({ id }) => id)]);
    try {
      await sendOfficialGroupNotification(formatGroupNews(pending.slice(-MAX_ITEMS)));
      console.log(`[GROUP_NEWS] Announced ${pending.length} change(s).`);
    } catch (error) {
      // A timeout may still have been delivered; a repeated message is worse than a missed one.
      if (!(error instanceof NotificationTimeoutError)) await writeAnnounced(announced);
      throw error;
    }
  } catch (error) {
    console.error('[GROUP_NEWS] Could not announce the update.', error);
  } finally {
    sendInProgress = false;
  }
}

async function readAnnounced(): Promise<string[]> {
  let content: string;
  try {
    content = await readFile(GROUP_NEWS_STATE_PATH, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const announced = JSON.parse(content) as unknown;
  if (!Array.isArray(announced) || !announced.every((id) => typeof id === 'string')) throw new Error('Invalid group news state.');
  return announced;
}

async function writeAnnounced(announced: string[]): Promise<void> {
  const temporaryPath = `${GROUP_NEWS_STATE_PATH}.tmp`;
  await mkdir(dirname(GROUP_NEWS_STATE_PATH), { recursive: true });
  await writeFile(temporaryPath, JSON.stringify(announced), 'utf8');
  await rename(temporaryPath, GROUP_NEWS_STATE_PATH);
}
