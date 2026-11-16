import { parseBinaryResponse } from '../utils/binaryResponse.js';
import type { PaymentMethod, SalePriceType } from '../utils/saleSessionStore.js';
import { parseNonNegativeInteger } from '../utils/stockQuantity.js';

export const TRANSFER_PAYMENT_ENABLED = false;
export const MAX_SALE_INVOICE_NUMBER_LENGTH = 40;

export interface AdditionalSaleItemSelection {
  optionNumber: number;
  quantity?: number;
}

export function parseCityHallResponse(value: string): boolean | null {
  const hasCommission = parseBinaryResponse(value);

  // The stored flag represents a city-hall/no-commission sale, the inverse of this question.
  return hasCommission === null ? null : !hasCommission;
}

export function normalizeSaleInvoiceNumber(value: string): string | null {
  const normalized = value.trim().replace(/\s+/g, ' ');

  if (
    !normalized ||
    normalized.length > MAX_SALE_INVOICE_NUMBER_LENGTH ||
    !/^[\p{L}\p{N}][\p{L}\p{N} ./-]*$/u.test(normalized)
  ) {
    return null;
  }

  return normalized;
}

export function parsePaymentMethod(
  value: string
): PaymentMethod | 'Transferência' | null {
  const normalized = removeAccents(value);

  if (normalized === '1' || normalized === 'dinheiro') return 'Dinheiro';
  if (normalized === '2' || normalized === 'pix') return 'PIX';
  if (normalized === '3' || normalized === 'cartao') return 'Cartão';
  if (normalized === '4' || normalized === 'nota') return 'Nota';
  if (normalized === '5' || normalized === 'misto' || normalized === 'pagamento misto') {
    return 'Misto';
  }
  if (normalized === '8' || normalized === 'pendencia' || normalized === 'pendente') {
    return 'Pendência';
  }
  if (
    TRANSFER_PAYMENT_ENABLED &&
    (normalized === '9' || normalized === 'transferencia')
  ) {
    return 'Transferência';
  }

  return null;
}

export function isDiscountSelection(value: string): boolean {
  const normalized = removeAccents(value);
  return normalized === '6' || normalized === 'desconto';
}

export function parseDiscountType(value: string): 'percent' | 'amount' | null {
  const normalized = removeAccents(value);
  if (normalized === '1' || normalized === '%' || normalized === 'desconto %') {
    return 'percent';
  }
  if (normalized === '2' || normalized === 'r$' || normalized === 'desconto r$') {
    return 'amount';
  }
  return null;
}

export function parseDiscountPercent(value: string): number | null {
  const normalized = value.trim().replace(/%$/, '').replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
    return null;
  }

  const percent = Number(normalized);
  return Number.isFinite(percent) && percent > 0 && percent < 100
    ? Math.round(percent * 100) / 100
    : null;
}

export function isAddItemSelection(value: string): boolean {
  const normalized = removeAccents(value);
  return (
    normalized === '7' ||
    normalized === 'adicionar outro pneu' ||
    normalized === 'adicionar produto' ||
    normalized === 'outro pneu' ||
    normalized === 'vender mais'
  );
}

export function parseAdditionalItemSelection(
  value: string
): AdditionalSaleItemSelection | null {
  const match = value.trim().match(/^(?:venda\s+)?(\d+)(?:\s+(\d+))?$/i);
  if (!match) {
    return null;
  }

  const optionNumber = parseNonNegativeInteger(match[1]!);
  const quantity = match[2] === undefined ? undefined : parseNonNegativeInteger(match[2]);
  if (optionNumber === null || optionNumber <= 0) {
    return null;
  }
  if (quantity !== undefined && (quantity === null || quantity <= 0)) {
    return null;
  }
  return { optionNumber, quantity: quantity ?? undefined };
}

export function parsePriceType(value: string): SalePriceType | null {
  if (/^(3|10\s*x)$/i.test(value.trim())) return '10X';
  const normalized = removeAccents(value).replace(/\s+/g, ' ').trim();

  if (normalized === '1' || normalized === 'avista' || normalized === 'a vista') {
    return 'À vista';
  }
  if (normalized === '2' || normalized === 'prazo' || normalized === 'a prazo') {
    return 'A prazo';
  }
  return null;
}

function removeAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
