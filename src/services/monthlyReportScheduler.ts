import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import whatsappWeb from 'whatsapp-web.js';
import env from '../config/env.js';
import {
  COMMISSION_REPORT_STATE_PATH,
  MONTHLY_REPORT_STATE_PATH,
} from '../config/appPaths.js';
import {
  sendRequiredBossMediaNotification,
  sendRequiredBossTextNotification,
} from './notificationService.js';
import { buildCommissionPdf, loadCommissionDetails } from './commissionPdfService.js';
import { sendEmployeeCommissionsForPeriod } from './monthlyEmployeeCommissionService.js';
import {
  buildCommissionReport,
  buildMonthlyReportDelivery,
  getCommissionPeriod,
  getPreviousMonthPeriod,
} from './monthlyReportService.js';

const { MessageMedia: WhatsAppMessageMedia } = whatsappWeb;

const CHECK_INTERVAL_MS = 30_000;
const commissionClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

interface MonthlyReportState {
  periodKey: string;
  sentParts: number;
  completed: boolean;
}

let scheduler: NodeJS.Timeout | null = null;
let sendInProgress = false;
let completedMonthlyPeriodKey: string | null = null;
let completedCommissionPeriodKey: string | null = null;
let completedEmployeeCommissionPeriodKey: string | null = null;

export function startMonthlyReportScheduler(): void {
  if (scheduler) {
    return;
  }

  if (!env.monthlyReportTime.trim()) {
    console.log('[MONTHLY_REPORT] Scheduler disabled. MONTHLY_REPORT_TIME is not configured.');
    return;
  }

  if (!parseReportTime(env.monthlyReportTime) || env.monthlyCommissionPercent <= 0) {
    console.warn('[MONTHLY_REPORT] Invalid time or commission configuration.');
    return;
  }

  scheduler = setInterval(() => {
    void sendReportsIfDue();
  }, CHECK_INTERVAL_MS);

  void sendReportsIfDue();
  console.log(
    `[MONTHLY_REPORT] Scheduler enabled at ${env.monthlyReportTime}: monthly report on day 1; previous-month commissions on day 20 at 2%, or 1% for batteries, inner tubes and discounted sales.`
  );
}

export function stopMonthlyReportScheduler(): void {
  if (!scheduler) {
    return;
  }

  clearInterval(scheduler);
  scheduler = null;
}

export function isMonthlyReportDue(now: Date, configuredTime: string): boolean {
  const reportTime = parseReportTime(configuredTime);
  if (!reportTime) {
    return false;
  }

  const firstAvailableTime = new Date(
    now.getFullYear(),
    now.getMonth(),
    1,
    reportTime.hour,
    reportTime.minute,
    0,
    0
  );
  return now.getTime() >= firstAvailableTime.getTime();
}

export function isCommissionReportDue(now: Date, configuredTime: string): boolean {
  if (!parseReportTime(configuredTime)) return false;
  const [day, time] = commissionClock.format(now).split(' ');
  return `${day.slice(-2)} ${time}` >= `20 ${configuredTime.trim()}`;
}

export async function sendReportsIfDue(now = new Date()): Promise<void> {
  if (sendInProgress) {
    return;
  }

  const monthlyDue = isMonthlyReportDue(now, env.monthlyReportTime);
  const commissionDue = isCommissionReportDue(now, env.monthlyReportTime);
  if (!monthlyDue && !commissionDue) {
    return;
  }

  sendInProgress = true;
  try {
    if (monthlyDue) {
      await sendMonthlyReport(now);
    }
    if (commissionDue) {
      await Promise.all([sendCommissionReport(now), sendEmployeeCommissionReport(now)]);
    }
  } finally {
    sendInProgress = false;
  }
}

async function sendEmployeeCommissionReport(now: Date): Promise<void> {
  const period = getCommissionPeriod(now).key;
  if (completedEmployeeCommissionPeriodKey === period) return;
  try {
    if (await sendEmployeeCommissionsForPeriod(period)) completedEmployeeCommissionPeriodKey = period;
  } catch {
    console.error('[COMMISSION_REPORT] Could not prepare the private employee commission reports.');
  }
}

async function sendMonthlyReport(now: Date): Promise<void> {
  const periodKey = getPreviousMonthPeriod(now).key;
  if (completedMonthlyPeriodKey === periodKey) {
    return;
  }

  try {
    const storedState = await readState(MONTHLY_REPORT_STATE_PATH);
    if (storedState?.periodKey === periodKey && storedState.completed) {
      completedMonthlyPeriodKey = periodKey;
      return;
    }
    const report = await buildMonthlyReportDelivery(now, env.monthlyCommissionPercent);
    const deliveries = [
      () => sendRequiredBossTextNotification(report.financialMessage),
      () => sendRequiredBossMediaNotification(new WhatsAppMessageMedia(
        'application/pdf',
        report.pdfBuffer.toString('base64'),
        report.pdfFileName,
        report.pdfBuffer.length
      )),
    ];
    const sentParts = storedState?.periodKey === periodKey
      ? Math.min(storedState.sentParts, deliveries.length)
      : 0;

    for (let index = sentParts; index < deliveries.length; index++) {
      await deliveries[index]!();
      const nextSentParts = index + 1;
      await writeState(MONTHLY_REPORT_STATE_PATH, {
        periodKey,
        sentParts: nextSentParts,
        completed: nextSentParts === deliveries.length,
      });
    }

    completedMonthlyPeriodKey = periodKey;
    console.log(
      `[MONTHLY_REPORT] Financial message and inventory PDF for ${periodKey} sent privately to BOSS_PRIVATE_NUMBER.`
    );
  } catch (error) {
    console.error('[MONTHLY_REPORT] Error sending monthly report:', error);
  }
}

async function sendCommissionReport(now: Date): Promise<void> {
  const periodKey = getCommissionPeriod(now).key;
  if (completedCommissionPeriodKey === periodKey) {
    return;
  }

  try {
    const storedState = await readState(COMMISSION_REPORT_STATE_PATH);
    if (storedState?.periodKey === periodKey && storedState.completed) {
      completedCommissionPeriodKey = periodKey;
      return;
    }

    const text = await buildCommissionReport(now, env.monthlyCommissionPercent);
    const details = await loadCommissionDetails(getCommissionPeriod(now));
    const deliveries = [() => sendRequiredBossTextNotification(text)];
    if (details.statements.length) {
      const month = periodKey.split('-').reverse().join('/');
      deliveries.push(async () => {
        const pdf = await buildCommissionPdf(details, env.branchName, now);
        await sendRequiredBossMediaNotification(new WhatsAppMessageMedia(
          'application/pdf', pdf.toString('base64'), `Vendas das comissões ${month.replace('/', '-')}.pdf`, pdf.length
        ), `📄 *VENDAS DAS COMISSÕES — ${month}*\nEste PDF mostra as vendas que geraram a comissão de cada vendedor. Use para conferir os valores.`);
      });
    }
    const sentParts = storedState?.periodKey === periodKey
      ? Math.min(storedState.sentParts, deliveries.length)
      : 0;

    for (let index = sentParts; index < deliveries.length; index++) {
      await deliveries[index]!();
      const nextSentParts = index + 1;
      await writeState(COMMISSION_REPORT_STATE_PATH, {
        periodKey,
        sentParts: nextSentParts,
        completed: nextSentParts === deliveries.length,
      });
    }

    completedCommissionPeriodKey = periodKey;
    console.log(
      `[COMMISSION_REPORT] Report and PDF for ${periodKey} sent privately to BOSS_PRIVATE_NUMBER.`
    );
  } catch (error) {
    console.error('[COMMISSION_REPORT] Error sending commission report:', error);
  }
}

function parseReportTime(value: string): { hour: number; minute: number } | null {
  const match = value.trim().match(/^(\d{2}):(\d{2})$/);
  if (!match) {
    return null;
  }

  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }
  return { hour, minute };
}

async function readState(statePath: string): Promise<MonthlyReportState | null> {
  try {
    const parsed = JSON.parse(
      await readFile(statePath, 'utf8')
    ) as Partial<MonthlyReportState>;
    if (
      typeof parsed.periodKey !== 'string' ||
      !Number.isSafeInteger(parsed.sentParts) ||
      (parsed.sentParts ?? -1) < 0 ||
      typeof parsed.completed !== 'boolean'
    ) {
      return null;
    }
    return parsed as MonthlyReportState;
  } catch {
    return null;
  }
}

async function writeState(statePath: string, state: MonthlyReportState): Promise<void> {
  await mkdir(dirname(statePath), { recursive: true });
  await writeFile(
    statePath,
    JSON.stringify(state, null, 2),
    'utf8'
  );
}
