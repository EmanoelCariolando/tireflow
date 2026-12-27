import { createHash } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import whatsappWeb from 'whatsapp-web.js';
import { DATA_DIRECTORY } from '../config/appPaths.js';
import env from '../config/env.js';
import { prisma } from '../database/prisma.js';
import { getFinancialPeriod } from '../utils/financialPeriod.js';
import { isIndividualChatId } from '../utils/messageContext.js';
import { buildCommissionPdf, loadCommissionDetails } from './commissionPdfService.js';
import { formatClosingEmployeeCommissions, type ClosingSnapshot } from './financialService.js';
import { NotificationTimeoutError, sendEmployeeNotification, type CaptionedMedia } from './notificationService.js';

const { MessageMedia: WhatsAppMessageMedia } = whatsappWeb;
const PDF_FOLLOWS = 'pdf';
const deliveriesDirectory = path.join(DATA_DIRECTORY, 'commission-employee-deliveries');
const paymentDate = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short' });

interface CommissionPayment {
  amount: unknown;
  paidAt: Date | null;
}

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
  let details: ReturnType<typeof loadCommissionDetails> | undefined;
  const results = await Promise.allSettled(messages.map(async ({ sellerId, text }) => {
    const recipient = recipients.get(sellerId);
    if (!recipient || !isIndividualChatId(recipient.seller.phone)) return;
    const textMarker = markerPath(`${period}:${sellerId}`);
    await deliverOnce(recipient, textMarker, PDF_FOLLOWS, async (commission) => {
      const payment = commission.paidAt ? `Pagamento registrado em ${paymentDate.format(commission.paidAt)}.`
        : Number(commission.amount) > 0 ? 'Pagamento aguardando registro.' : 'Sem valor a pagar neste fechamento.';
      return `${text}\n\n📌 *${payment}*`;
    });
    // Commissions delivered before the PDF existed left an empty marker; do not send theirs late.
    if (await readFile(textMarker, 'utf8') !== PDF_FOLLOWS) return;
    await deliverOnce(recipient, markerPath(`${period}:${sellerId}:pdf`), '', async () => {
      const pdf = await buildCommissionPdf(await (details ??= loadCommissionDetails(getFinancialPeriod(period))), env.branchName, new Date(), sellerId);
      const month = period.split('-').reverse().join('/');
      return {
        media: new WhatsAppMessageMedia('application/pdf', pdf.toString('base64'), `Suas vendas e comissão ${month.replace('/', '-')}.pdf`, pdf.length),
        caption: `📄 *SUAS VENDAS — ${month}*\n🏢 ${env.branchName}\n\nEste PDF mostra as vendas que geraram a sua comissão. Use para conferir o valor.`,
      };
    });
  }));
  const failures = results.filter(result => result.status === 'rejected').length;
  if (failures) console.warn(`[COMMISSION_REPORT] ${failures} employee commission notification(s) could not be confirmed.`);
  return failures === 0;
}

function markerPath(key: string): string {
  return path.join(deliveriesDirectory, createHash('sha256').update(key).digest('hex'));
}

async function deliverOnce(
  recipient: CommissionRecipient,
  marker: string,
  markerContent: string,
  buildContent: (commission: CommissionPayment) => Promise<string | CaptionedMedia>
): Promise<void> {
  const { id, seller: { phone } } = recipient;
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
          await writeFile(marker, markerContent, { flag: 'wx' });
          claimed = true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST') return null;
          throw error;
        }
      }
      return buildContent(commission);
    });
  } catch (error) {
    if (claimed && !(error instanceof NotificationTimeoutError)) await unlink(marker);
    throw error;
  }
}
