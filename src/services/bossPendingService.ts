import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { BOSS_PENDING_STATE_PATH } from '../config/appPaths.js';
import env from '../config/env.js';
import { prisma } from '../database/prisma.js';
import { whatsappClient } from '../whatsapp/client.js';
import { calendarDaysBetween } from '../utils/calendarDays.js';
import { isIndividualChatId } from '../utils/messageContext.js';
import { getBossChatId, getOwnerChatId, hasBossNotificationTarget } from './notificationService.js';
import { findOpenPendingSales, type PendingSaleWithDetails } from './pendingSaleService.js';

const GROUP_REMINDER_AFTER_DAYS = 3;

export type BossPendingAction = 'sold' | 'transferred' | 'returned';

export interface BossPendingState {
  /** Reservation shown in the last question; a bare number always answers this one. */
  askedId?: string;
  /** Reservations numbered in the last list, in the order the boss saw them. */
  listedIds?: string[];
  step?: 'choose' | 'part' | 'quantity' | 'paying';
  action?: BossPendingAction;
  hinted?: boolean;
  stillWithBossAt: Record<string, string>;
}

const matches = new Map<string, boolean>();

/** WhatsApp may identify the same person as @c.us or @lid; only its own directory can link the two. */
async function isSamePerson(id: string, configured: 'boss' | 'owner'): Promise<boolean> {
  if (!isIndividualChatId(id)) return false;
  const key = `${configured}:${id}`;
  const known = matches.get(key);
  if (known !== undefined) return known;
  try {
    const target = await (configured === 'boss' ? getBossChatId() : getOwnerChatId());
    if (!target) return false;
    let same = id === target;
    if (!same) {
      const [person] = await whatsappClient.getContactLidAndPhone([id]);
      const resolved = target.endsWith('@lid') ? person?.lid : person?.pn;
      // An unresolved identity is not a "no": deny now and look it up again next time.
      if (!resolved) return false;
      same = resolved === target;
    }
    matches.set(key, same);
    return same;
  } catch {
    console.warn('[BOSS_PENDING] Could not verify a WhatsApp identity; access was denied.');
    return false;
  }
}

export async function isBoss(id: string): Promise<boolean> {
  return hasBossNotificationTarget() && isSamePerson(id, 'boss');
}

/** Boss, configured owner or an active administrator. */
export async function canResolveBossPending(id: string): Promise<boolean> {
  if (await isBoss(id)) return true;
  if (env.ownerPhone.trim() && await isSamePerson(id, 'owner')) return true;
  const user = await prisma.user.findUnique({ where: { phone: id } });
  return user?.isActive === true && user.role === 'ADMIN';
}

export async function findOpenBossPendingSales(): Promise<PendingSaleWithDetails[]> {
  const sales = await findOpenPendingSales();
  const owned = await Promise.all(sales.map((sale) => isBoss(sale.assignedTo.phone)));
  return sales.filter((_, index) => owned[index])
    .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime());
}

/** "Ainda estão comigo" skips the rest of that day and the next one. */
export function isPausedByBoss(state: BossPendingState, pendingSaleId: string, now = new Date()): boolean {
  const answeredAt = Date.parse(state.stillWithBossAt[pendingSaleId] ?? '');
  return Number.isFinite(answeredAt) && calendarDaysBetween(new Date(answeredAt), now) <= 1;
}

/** The boss is reminded in private; the group only hears about it after three days without an answer. */
export async function filterGroupReminder(
  sales: PendingSaleWithDetails[],
  now: Date
): Promise<PendingSaleWithDetails[]> {
  const owned = await Promise.all(sales.map((sale) => isBoss(sale.assignedTo.phone)));
  if (!owned.includes(true)) return sales;
  const state = await readBossPendingState();
  return sales.filter((sale, index) => {
    if (!owned[index]) return true;
    const answeredAt = Date.parse(state.stillWithBossAt[sale.id] ?? '') || 0;
    return calendarDaysBetween(new Date(Math.max(sale.createdAt.getTime(), answeredAt)), now) >= GROUP_REMINDER_AFTER_DAYS;
  });
}

export async function readBossPendingState(): Promise<BossPendingState> {
  try {
    const state = JSON.parse(await readFile(BOSS_PENDING_STATE_PATH, 'utf8')) as Partial<BossPendingState>;
    return { ...state, stillWithBossAt: state.stillWithBossAt ?? {} };
  } catch {
    // Losing this file only means asking again; reservations live in the database.
    return { stillWithBossAt: {} };
  }
}

export async function writeBossPendingState(state: BossPendingState): Promise<void> {
  await mkdir(dirname(BOSS_PENDING_STATE_PATH), { recursive: true });
  const temporaryPath = `${BOSS_PENDING_STATE_PATH}.tmp`;
  await writeFile(temporaryPath, JSON.stringify(state, null, 2), 'utf8');
  await rename(temporaryPath, BOSS_PENDING_STATE_PATH);
}
