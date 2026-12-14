import { Prisma } from '@prisma/client';

export function allocateCommissionCents(lines: Array<{ amount: number; rate: number }>): number[] {
  const exact = lines.map(({ amount, rate }) => new Prisma.Decimal(amount).mul(rate).div(100));
  const commission = exact.reduce((sum, value) => sum.add(value), new Prisma.Decimal(0))
    .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();
  const allocations = exact.map(value => value.floor().toNumber());
  const remainderOrder = exact.map((value, index) => ({ index, remainder: value.sub(allocations[index]) }))
    .sort((a, b) => b.remainder.comparedTo(a.remainder) || a.index - b.index);
  const remainder = commission - allocations.reduce((sum, value) => sum + value, 0);
  for (const item of remainderOrder.slice(0, remainder)) allocations[item.index]++;
  return allocations;
}
