import type { BossPendingAction } from '../services/bossPendingService.js';
import env from '../config/env.js';
import type { PendingSaleWithDetails, ReturnedPendingSale } from '../services/pendingSaleService.js';
import { calendarDaysBetween } from '../utils/calendarDays.js';
import { formatCurrency } from '../utils/formatCurrency.js';
import { getSaleItems } from '../utils/saleSessionHelpers.js';
import type { SaleSession } from '../utils/saleSessionStore.js';
import { getProductIcon, isBatteryCategory } from '../utils/productCategory.js';

export function formatPendingAssigneeQuestion(): string {
  return [
    '⏳ *RESPONSÁVEL PELA PENDÊNCIA*',
    '',
    'Marque *um funcionário* responsável por confirmar essa venda.',
    '',
    'Ex.: *@fulano*',
    '0️⃣ ❌ Cancelar',
  ].join('\n');
}

export function formatPendingSaleConfirmation(session: SaleSession): string {
  const items = getSaleItems(session);
  const stockLabel = items.some((item) => isBatteryCategory(item.category))
    ? 'produtos'
    : 'pneus';
  return [
    '⏳ *PENDÊNCIA — CONFIRMAR*',
    '',
    ...items.flatMap((item, index) => [
      `${index + 1}. ${getProductIcon(item.category)} *${item.reference} — ${item.description}*`,
      `📤 Quantidade: *${item.quantity} un.* | 💰 *${formatCurrency(item.totalValue)}*`,
      ...(index < items.length - 1 ? [''] : []),
    ]),
    '',
    `👤 Responsável: *${session.pendingAssigneeName ?? session.pendingAssigneeId ?? 'não informado'}*`,
    `💰 Total previsto: *${formatCurrency(session.totalValue ?? 0)}*`,
    '',
    `⚠️ Ao confirmar, os ${stockLabel} sairão do estoque e ficarão aguardando a baixa do responsável.`,
    '',
    '1️⃣ ✅ Confirmar',
    '2️⃣ ↩️ Voltar',
    '0️⃣ ❌ Cancelar',
  ].join('\n');
}

export function formatPendingSaleRegistered(pendingSale: PendingSaleWithDetails): string {
  return [
    '✅ *PENDÊNCIA REGISTRADA*',
    '',
    ...formatPendingItems(pendingSale, true),
    '',
    `👤 Responsável: *${pendingSale.assignedTo.name}*`,
    `💰 Total previsto: *${formatCurrency(Number(pendingSale.totalValue))}*`,
    '📦 Os produtos já saíram do estoque.',
    '',
    'Para conferir depois, digite: *pendente*',
  ].join('\n');
}

export function formatPendingSaleList(pendingSales: PendingSaleWithDetails[]): string {
  if (pendingSales.length === 0) {
    return '✅ *PENDÊNCIAS*\nNenhuma venda pendente no momento.';
  }

  const lines = ['⏳ *PENDÊNCIAS DE VENDA*', ''];
  let lastAssigneeId = '';
  pendingSales.forEach((pendingSale, index) => {
    if (pendingSale.assignedUserId !== lastAssigneeId) {
      if (lastAssigneeId) lines.push('');
      lines.push(`👤 *${pendingSale.assignedTo.name}*`);
      lastAssigneeId = pendingSale.assignedUserId;
    }
    lines.push(`${formatOptionNumber(index + 1)} ${formatPendingItemSummary(pendingSale)}`);
    lines.push(`   💰 *${formatCurrency(Number(pendingSale.totalValue))}* | desde ${formatDate(pendingSale.createdAt)}`);
  });
  lines.push('', 'Digite o *número* da pendência que deseja conferir.', '0️⃣ ❌ Cancelar');
  return lines.join('\n');
}

export function formatPendingStatusQuestion(
  pendingSale: PendingSaleWithDetails,
  boss?: { canCloseWithoutSale: boolean }
): string {
  return [
    '💵 *SITUAÇÃO DA PENDÊNCIA*',
    '',
    `👤 Responsável: *${pendingSale.assignedTo.name}*`,
    ...formatPendingItems(pendingSale, false),
    '',
    '*O que aconteceu com esses produtos?*',
    '',
    '1️⃣ ✅ Foram vendidos',
    `2️⃣ 📍 Ainda estão com ${pendingSale.assignedTo.name}`,
    '3️⃣ ↩️ Voltaram para o estoque',
    ...(boss ? ['4️⃣ 🚚 Foram para a outra loja'] : []),
    ...(boss?.canCloseWithoutSale ? ['5️⃣ 🔧 Encerrar sem venda (uso próprio)'] : []),
    '0️⃣ ❌ Cancelar',
  ].join('\n');
}

export function formatPendingKeptOpen(pendingSale: PendingSaleWithDetails): string {
  return [
    '📍 *PENDÊNCIA MANTIDA*',
    '',
    `${formatPendingItemSummary(pendingSale)} ainda está com ${pendingSale.assignedTo.name}.`,
    'O estoque permanece reservado e os lembretes continuarão normalmente.',
  ].join('\n');
}

export function formatPendingReturned(result: ReturnedPendingSale): string {
  return [
    '↩️ *PENDÊNCIA ENCERRADA*',
    '',
    ...result.pendingSale.items.flatMap((item) => {
      const stock = result.stocks.find((entry) => entry.productId === item.productId)?.currentStock;
      return [
        `${getProductIcon(item.product.category)} *${item.reference} — ${item.description}*`,
        `📥 Retorno: *${item.quantity} un.* | 📦 Estoque: *${stock ?? 'atualizado'}*`,
      ];
    }),
    '',
    'Motivo: produtos não vendidos e devolvidos ao estoque.',
  ].join('\n');
}

export function formatPendingReminder(pendingSales: PendingSaleWithDetails[], now = new Date()): string {
  const assignees = uniqueAssignees(pendingSales);
  return [
    '⏳ *LEMBRETE DE PENDÊNCIAS*',
    '',
    assignees.map((assignee) => mentionToken(assignee.phone)).join(' '),
    '',
    `Existem *${pendingSales.length} ${pendingSales.length === 1 ? 'venda em aberto' : 'vendas em aberto'}* aguardando confirmação.`,
    ...pendingSales.map((pendingSale, index) =>
      `${formatOptionNumber(index + 1)} *${pendingSale.assignedTo.name}* — ${formatPendingItemSummary(pendingSale)} (${formatDaysOpen(pendingSale.createdAt, now)})`
    ),
    '',
    'Para informar se vendeu ou devolveu, digite: *pendente*',
  ].join('\n');
}

export function getPendingMentionIds(pendingSales: PendingSaleWithDetails[]): string[] {
  return uniqueAssignees(pendingSales).map((assignee) => assignee.phone);
}

const privateReminderDate = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit',
});
const privateReminderTime = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit',
});

export function formatPrivatePendingReminder(
  assigneeName: string,
  pendingSales: PendingSaleWithDetails[],
  groupName: string
): string {
  const count = pendingSales.length;
  return [
    '⏳ *LEMBRETE DE PENDÊNCIAS*',
    `Olá, ${assigneeName}! Você possui *${count === 1 ? '1 venda pendente' : `${count} vendas pendentes`} de confirmação.*`,
    ...pendingSales.flatMap((sale) => {
      const since = `${privateReminderDate.format(sale.createdAt)} às ${privateReminderTime.format(sale.createdAt)}`;
      return sale.items.map((item) =>
        `${getProductIcon(item.product.category)} *${item.quantity}x ${item.reference} — ${item.description}*\n📅 Pendente desde: ${since}`
      );
    }),
    `Digite *pendente* no grupo *${groupName}*, selecione o produto e informe a situação.`,
  ].join('\n\n');
}

function formatDaysOpen(createdAt: Date, now = new Date()): string {
  const days = calendarDaysBetween(createdAt, now);
  return days <= 0 ? 'hoje' : days === 1 ? 'há 1 dia' : `há ${days} dias`;
}

function formatBossItems(pendingSale: PendingSaleWithDetails, numbered = false): string[] {
  return pendingSale.items.map((item, index) =>
    `${numbered ? `${index + 1}. ` : ''}${getProductIcon(item.product.category)} *${item.quantity}x ${item.reference} — ${item.description}*`
  );
}

/** Short on purpose: one reservation, four answers and how many are left. */
export function formatBossPendingQuestion(pendingSale: PendingSaleWithDetails, others = 0): string {
  const one = pendingSale.items.reduce((sum, item) => sum + item.quantity, 0) === 1;
  return [
    `📋 *BAIXA* | 🏢 ${env.branchName}`,
    '',
    ...formatBossItems(pendingSale),
    `💰 ${formatCurrency(Number(pendingSale.totalValue))} | 📅 ${privateReminderDate.format(pendingSale.createdAt)} (${formatDaysOpen(pendingSale.createdAt)})`,
    '',
    one ? '*Para onde foi?*' : '*Para onde foram?*',
    '1️⃣ Vendi',
    '2️⃣ Outra loja',
    '3️⃣ Devolvi',
    one ? '4️⃣ Ainda está comigo' : '4️⃣ Ainda estão comigo',
    ...(others > 0 ? ['0️⃣ Escolher outro pneu'] : []),
    '',
    '👉 Responda só o número.',
  ].join('\n');
}

/** With more than one reservation the boss picks which one to close, in any order. */
export function formatBossPendingList(pendingSales: PendingSaleWithDetails[]): string {
  return [
    `📋 *BAIXA* | 🏢 ${env.branchName}`,
    `Faltam *${pendingSales.length}*. Qual você quer resolver agora?`,
    '',
    ...pendingSales.flatMap((sale, index) => {
      const [first, ...rest] = sale.items;
      return [
        `${formatOptionNumber(index + 1)} *${first!.quantity}x ${first!.reference}* — ${first!.description}${rest.length ? ` *+ ${rest.length}*` : ''}`,
        `💰 ${formatCurrency(Number(sale.totalValue))} | 📅 ${privateReminderDate.format(sale.createdAt)} (${formatDaysOpen(sale.createdAt)})`,
        '',
      ];
    }),
    '👉 Responda só o número. O que ainda não der, deixe para depois.',
  ].join('\n');
}

export function formatBossDone(pendingSale: PendingSaleWithDetails, action: 'transferred' | 'returned'): string {
  return [
    action === 'returned' ? '✅ *DE VOLTA AO ESTOQUE*' : '✅ *BAIXA FEITA: OUTRA LOJA*',
    ...formatBossItems(pendingSale),
    ...(action === 'transferred' ? ['⚠️ Falta dar a *entrada* no sistema da outra loja.'] : []),
  ].join('\n');
}

export function formatBossPendingQueued(pendingSale: PendingSaleWithDetails): string {
  return [
    '📋 *NOVA PENDÊNCIA NO SEU NOME*',
    '',
    ...formatBossItems(pendingSale),
    '',
    'Pode terminar a baixa que está fazendo. Depois eu pergunto desta.',
  ].join('\n');
}

const BOSS_ACTION: Record<BossPendingAction, string> = {
  sold: 'vendeu', transferred: 'levou para a outra loja', returned: 'devolveu',
};

export function formatBossPartQuestion(pendingSale: PendingSaleWithDetails, action: BossPendingAction): string {
  return [
    `❓ *VOCÊ ${BOSS_ACTION[action].toUpperCase()} TUDO?*`,
    '',
    ...formatBossItems(pendingSale),
    '',
    '1️⃣ Sim, tudo',
    '2️⃣ Não, só uma parte',
  ].join('\n');
}

export function formatBossQuantityQuestion(pendingSale: PendingSaleWithDetails, action: BossPendingAction): string {
  const single = pendingSale.items.length === 1 ? pendingSale.items[0] : undefined;
  return [
    `🔢 *QUANTOS VOCÊ ${BOSS_ACTION[action].toUpperCase()}?*`,
    '',
    ...formatBossItems(pendingSale, !single),
    '',
    ...(single
      ? [`Digite só a quantidade, de *1* a *${single.quantity}*.`, `Ex.: *${single.quantity}* = todos`]
      : ['Digite o número do item e a quantidade.', 'Ex.: *1 2* = 2 unidades do item 1']),
    '',
    'O que sobrar eu pergunto em seguida. ↩️ Voltar: *0*',
  ].join('\n');
}

export function formatBossHint(question: string): string {
  return `🤔 *Não entendi. Nada foi mudado.*\n\n${question}`;
}

export function formatStillWithBoss(pendingSale: PendingSaleWithDetails): string {
  return [
    '👍 *CERTO, AINDA ESTÁ COM VOCÊ*',
    '',
    ...formatBossItems(pendingSale),
    '',
    'Amanhã eu não pergunto. Se resolver antes, digite *pendente*.',
  ].join('\n');
}

export function formatPendingTransferred(pendingSale: PendingSaleWithDetails): string {
  return [
    '🚚 *PRODUTOS LEVADOS PARA A OUTRA LOJA*',
    '',
    ...formatBossItems(pendingSale),
    '',
    `Já saíram do estoque de ${env.branchName}.`,
    '⚠️ Falta dar a *entrada* no sistema da outra loja.',
  ].join('\n');
}

export function formatPendingClosedWithoutSale(pendingSale: PendingSaleWithDetails): string {
  return [
    '🔧 *PENDÊNCIA ENCERRADA SEM VENDA*',
    '',
    ...formatBossItems(pendingSale),
    '',
    'Uso próprio. Não entrou nas vendas e não voltou para o estoque.',
  ].join('\n');
}

function formatPendingItems(pendingSale: PendingSaleWithDetails, showStock: boolean): string[] {
  return pendingSale.items.flatMap((item, index) => [
    `${index + 1}. ${getProductIcon(item.product.category)} *${item.reference} — ${item.description}*`,
    `📤 Quantidade: *${item.quantity} un.*${showStock ? ` | 📦 Estoque: *${item.reservedStock}*` : ''}`,
    ...(index < pendingSale.items.length - 1 ? [''] : []),
  ]);
}

function formatPendingItemSummary(pendingSale: PendingSaleWithDetails): string {
  return pendingSale.items
    .map((item) => `${item.quantity}x ${item.reference} — ${item.description}`)
    .join(' | ');
}

function uniqueAssignees(pendingSales: PendingSaleWithDetails[]): Array<{ phone: string }> {
  return [...new Map(
    pendingSales.map((pendingSale) => [pendingSale.assignedTo.phone, { phone: pendingSale.assignedTo.phone }])
  ).values()];
}

function mentionToken(phone: string): string {
  const user = phone.split('@', 1)[0]?.split(':', 1)[0] || phone;
  return `@${user}`;
}

function formatOptionNumber(value: number): string {
  const keycaps: Record<number, string> = {
    1: '1️⃣', 2: '2️⃣', 3: '3️⃣', 4: '4️⃣', 5: '5️⃣',
    6: '6️⃣', 7: '7️⃣', 8: '8️⃣', 9: '9️⃣', 10: '🔟',
  };
  return keycaps[value] ?? `${value}.`;
}

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}
