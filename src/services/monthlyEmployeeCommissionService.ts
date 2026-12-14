import { createHash } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIRECTORY } from '../config/appPaths.js';
import env from '../config/env.js';
import { prisma } from '../database/prisma.js';
import { isIndividualChatId } from '../utils/messageContext.js';
import { formatClosingEmployeeCommissions, type ClosingSnapshot } from './financialService.js';
import { NotificationTimeoutError, sendEmployeeNotification } from './notificationService.js';

const deliveriesDirectory = path.join(DATA_DIRECTORY, 'commission-employee-deliveries');
const paymentDate = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short' });

interface CommissionRecipient {
  id: string;
  sellerId: string;
  seller: { phone: string };
}

export async function sendEmployeeCommissionsForPeriod(period: string): Promise<boolean> {
  const closing = await prisma.financialClosing.findUnique({
    where: { period },
    select: {
      snapshotJson: true,
      sellers: {
        where: { seller: { isActive: true } },
        select: { id: true, sellerId: true, seller: { select: { phone: true } } },
      },
    },
  });
  if (!closing) return false;

  const snapshot = JSON.parse(closing.snapshotJson) as ClosingSnapshot;
  if (snapshot.period !== period) throw new Error('Commission snapshot period does not match the closing.');
  const recipients = new Map(closing.sellers.map(recipient => [recipient.sellerId, recipient]));
  const messages = formatClosingEmployeeCommissions(snapshot, env.branchName);
  const results = await Promise.allSettled(messages.map(async ({ sellerId, text }) => {
    const recipient = recipients.get(sellerId);
    if (recipient && isIndividualChatId(recipient.seller.phone)) await sendEmployeeCommission(period, recipient, text);
  }));
  const failures = results.filter(result => result.status === 'rejected').length;
  if (failures) console.warn(`[COMMISSION_REPORT] ${failures} employee commission notification(s) could not be confirmed.`);
  return failures === 0;
}

async function sendEmployeeCommission(period: string, recipient: CommissionRecipient, text: string): Promise<void> {
  const { id, sellerId, seller: { phone } } = recipient;
  const key = createHash('sha256').update(`${period}:${sellerId}`).digest('hex');
  const marker = path.join(deliveriesDirectory, key);
  let claimed = false;
  try {
    await sendEmployeeNotification(phone, async () => {
      const commission = await prisma.financialClosingSeller.findUnique({
        where: { id },
        select: { amount: true, paidAt: true, seller: { select: { phone: true, isActive: true } } },
      });
      if (!commission?.seller.isActive || commission.seller.phone !== phone) {
        throw new Error('The employee WhatsApp account changed before delivery.');
      }
      if (!claimed) {
        await mkdir(deliveriesDirectory, { recursive: true });
        try {
          // Reserve the delivery before dispatch so a restart cannot repeat an accepted send.
          await writeFile(marker, '', { flag: 'wx' });
          claimed = true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST') return null;
          throw error;
        }
      }
      const payment = commission.paidAt ? `Pagamento registrado em ${paymentDate.format(commission.paidAt)}.`
        : Number(commission.amount) > 0 ? 'Pagamento aguardando registro.' : 'Sem valor a pagar neste fechamento.';
      return `${text}\n\n📌 *${payment}*`;
    });
  } catch (error) {
    if (claimed && !(error instanceof NotificationTimeoutError)) await unlink(marker);
    throw error;
  }
}
