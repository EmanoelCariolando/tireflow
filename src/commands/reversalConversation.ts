import type { Message } from 'whatsapp-web.js';
import { randomUUID } from 'node:crypto';
import { findReversibleSalesByDate, FinancialOperationError, previewSaleReversal, type ReversalSelection } from '../services/financialService.js';
import { clearFinancialSession, saveFinancialSession, type ReversalFlow } from '../utils/financialSessionStore.js';
import { getMessageChatId, getMessageUserId, getSerializedMessageId } from '../utils/messageContext.js';
import { formatCurrency } from '../utils/formatCurrency.js';
import { parseBinaryResponse, formatBinaryOptions } from '../utils/binaryResponse.js';
import { isBackResponse, isCancellationResponse } from '../utils/operationResponse.js';
import { isValidStockQuantity } from '../utils/stockQuantity.js';

export const REVERSAL_DATE_QUESTION = '↩️ *ESTORNAR VENDA*\nInforme a data da venda em *DD/MM/AAAA*.\nPara desistir, digite *cancelar* ou *0*.';
const ITEMS_QUESTION = 'Digite *total* para estornar todo o saldo ou informe *item:quantidade*.\nEx.: *1:2* para duas unidades do item 1; *1:2, 2:1* para vários itens.\nDigite *cancelar* para desistir.';

export async function handleReversalFlow(message: Message, body: string, flow: ReversalFlow): Promise<void> {
  const userId = getMessageUserId(message);
  const chatId = getMessageChatId(message);
  const value = body.trim();
  const save = (next: ReversalFlow) => saveFinancialSession(userId, chatId, { kind: 'reversal_flow', flow: next });
  if (value === '0' || isCancellationResponse(value) || isBackResponse(value)) {
    clearFinancialSession(userId, chatId);
    await message.reply('❌ Operação financeira cancelada.');
    return;
  }
  switch (flow.step) {
    case 'date': {
      let sales;
      try {
        sales = await findReversibleSalesByDate(userId, value);
      } catch (error) {
        if (!(error instanceof FinancialOperationError)) throw error;
        await message.reply(error.message);
        return;
      }
      if (!sales.length) {
        await message.reply('Nenhuma venda com saldo para estorno nessa data. Informe outra data em *DD/MM/AAAA* ou digite *cancelar*.');
        return;
      }
      save({ step: 'sale', saleCodes: sales.map(sale => sale.saleCode) });
      const time = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
      for (let index = 0; index < sales.length; index += 10) {
        await message.reply([`🧾 *VENDAS DE ${value}*`, ...sales.slice(index, index + 10).map((sale, offset) =>
          `*${index + offset + 1}.* ${time.format(sale.createdAt)} | ${sale.sellerName}\n${sale.items.join('\n')}\nValor original: *${formatCurrency(sale.amount)}*`
        )].join('\n\n'));
      }
      await message.reply('Selecione o *número da venda* que deseja estornar ou digite *cancelar*.');
      return;
    }
    case 'sale': {
      const index = /^\d+$/.test(value) ? Number(value) - 1 : -1;
      const saleCode = flow.saleCodes[index];
      if (!saleCode) {
        await message.reply('Selecione um número de venda da lista ou digite *cancelar*.');
        return;
      }
      const request = { actorPhone: userId, operationId: `financial:${getSerializedMessageId(message) ?? randomUUID()}`,
        saleCode, reason: '', selections: 'all' as const };
      const sale = await previewSaleReversal(request);
      save({ step: 'items', request, available: sale.selections });
      await message.reply([`🧾 *ITENS COM SALDO PARA ESTORNO*`, ...sale.lines, ITEMS_QUESTION].join('\n\n'));
      return;
    }
    case 'items': {
      const selections: ReversalSelection[] = value.toLowerCase() === 'total' ? flow.available.map(item => ({ ...item }))
        : value.split(',').flatMap(part => {
          const match = part.trim().match(/^(\d+):(\d+)$/);
          return match ? [{ position: Number(match[1]), quantity: Number(match[2]), returnedQuantity: 0 }] : [];
        });
      if (!selections.length || (value.toLowerCase() !== 'total' && selections.length !== value.split(',').length) ||
        new Set(selections.map(item => item.position)).size !== selections.length || selections.some(item =>
          !isValidStockQuantity(item.quantity) || item.quantity <= 0 ||
          item.quantity > (flow.available.find(available => available.position === item.position)?.quantity ?? 0))) {
        await message.reply(`Itens ou quantidades inválidos. Use apenas o saldo disponível.\n\n${ITEMS_QUESTION}`);
        return;
      }
      save({ step: 'return', request: { ...flow.request, selections } });
      await message.reply(`📦 Todos os produtos que serão estornados já foram recebidos e podem voltar ao estoque?\n${formatBinaryOptions()}\nDigite *cancelar* para desistir.`);
      return;
    }
    case 'return': {
      const returned = parseBinaryResponse(value);
      if (returned === null) {
        await message.reply(`Responda se todos os produtos voltaram ao estoque.\n${formatBinaryOptions()}`);
        return;
      }
      save({ step: 'reason', request: { ...flow.request, selections: flow.request.selections.map(item =>
        ({ ...item, returnedQuantity: returned ? item.quantity : 0 })) } });
      await message.reply('Informe o *motivo do estorno* (até 500 caracteres) ou digite *cancelar*.');
      return;
    }
    case 'reason': {
      if (!value || value.length > 500) {
        await message.reply('Informe um motivo com 1 a 500 caracteres ou digite *cancelar*.');
        return;
      }
      const request = { ...flow.request, reason: value };
      const sale = await previewSaleReversal(request);
      saveFinancialSession(userId, chatId, { kind: 'reversal', request: {
        ...request, selections: sale.selections, expectedAmounts: sale.expectedAmounts,
      } });
      await message.reply(['↩️ *ESTORNO — CONFIRMAR*', ...sale.lines, `Total: *${formatCurrency(sale.amount)}*`,
        'Só as quantidades informadas como recebidas voltarão ao estoque.',
        'A comissão correspondente será descontada no fechamento. Se já foi paga, será compensada no próximo fechamento elegível.',
        `Motivo: ${value}`, 'Digite *confirmar* ou *cancelar*.'].join('\n\n'));
      return;
    }
  }
}
