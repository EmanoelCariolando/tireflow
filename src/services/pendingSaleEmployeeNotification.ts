import { Prisma } from '@prisma/client';
import { formatPrivatePendingReminder } from '../commands/pendingSaleFormatting.js';
import env from '../config/env.js';
import { prisma } from '../database/prisma.js';
import { isGroupChatId } from '../utils/messageContext.js';
import { getOfficialGroupName, NotificationTimeoutError, sendEmployeeNotification } from './notificationService.js';
import { findOpenPendingSales, type PendingSaleWithDetails } from './pendingSaleService.js';

type EmployeeReminder = { pendingSaleId: string } | { slot: string };

export async function sendPendingSaleEmployeeReminder(
  assignee: Pick<PendingSaleWithDetails['assignedTo'], 'id' | 'phone'>,
  reminder: EmployeeReminder,
  groupName?: () => Promise<string>
): Promise<void> {
  const groupId = env.whatsappOfficialGroupId.trim();
  if (!isGroupChatId(groupId)) throw new Error('Invalid official WhatsApp group for pending reminders.');
  const pendingSaleId = 'pendingSaleId' in reminder ? reminder.pendingSaleId : undefined;
  const eventKey = 'slot' in reminder ? `slot:${reminder.slot}` : `sale:${reminder.pendingSaleId}`;
  const key = { groupId, assignedUserId: assignee.id, eventKey };
  const where = { groupId_eventKey_assignedUserId: key };
  let claimed = false;
  try {
    await sendEmployeeNotification(assignee.phone, async () => {
      if (!claimed && await prisma.pendingReminderDelivery.findUnique({ where })) return null;
      const name = await (groupName ? groupName() : getOfficialGroupName(groupId));
      if (!claimed) {
        try {
          // Persist before dispatch so a restart cannot repeat an already accepted send.
          await prisma.pendingReminderDelivery.create({ data: key });
          claimed = true;
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return null;
          throw error;
        }
      }

      const openSales = await findOpenPendingSales(assignee.id);
      if (!openSales.length || openSales[0].assignedTo.phone !== assignee.phone ||
          (pendingSaleId && !openSales.some((sale) => sale.id === pendingSaleId))) {
        await prisma.pendingReminderDelivery.delete({ where });
        return null;
      }
      return formatPrivatePendingReminder(openSales[0].assignedTo.name, openSales, name);
    });
  } catch (error) {
    // A timeout can mean WhatsApp accepted the message without returning a result.
    if (claimed && !(error instanceof NotificationTimeoutError)) {
      await prisma.pendingReminderDelivery.delete({ where });
    }
    throw error;
  }
}
