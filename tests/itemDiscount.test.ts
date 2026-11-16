import assert from 'node:assert/strict';
import test from 'node:test';
import type { Message } from 'whatsapp-web.js';
import { ProductCategory } from '@prisma/client';
import { handleSaleConversation } from '../src/commands/saleCommand.js';
import { clearSaleSession, getSaleSession, saveSaleSession, type SaleItem, type SaleSession } from '../src/utils/saleSessionStore.js';
import { appendPricedSaleItem, buildPersistedSaleItems } from '../src/utils/saleSessionHelpers.js';

const tire: SaleItem = { productId: 'tire', reference: '175/70 R14', description: 'PNEU', category: ProductCategory.TIRE,
  quantity: 1, cashPrice: 500, creditPrice: 550, priceType: 'À vista', unitPrice: 500, totalValue: 500 };
const tube: SaleItem = { productId: 'tube', reference: '750-16', description: 'CAMARA', category: ProductCategory.INNER_TUBE,
  quantity: 1, cashPrice: 100, creditPrice: 110, priceType: 'À vista', unitPrice: 100, totalValue: 100 };

function setup(id: string, items: SaleItem[]) {
  const ids = { userId: `item-discount-${id}`, chatId: `item-discount-chat-${id}` };
  const total = items.reduce((sum, item) => sum + item.totalValue, 0);
  saveSaleSession({ ...ids, ...items.at(-1)!, step: 'awaiting_payment', items, totalValue: total, updatedAt: Date.now() } as SaleSession);
  const replies: string[] = [];
  const message = { author: ids.userId, from: ids.chatId, hasMedia: false, type: 'chat', rawData: {},
    reply: async (text: string) => { replies.push(text); } } as unknown as Message;
  return { ids, replies, say: (text: string) => handleSaleConversation(message, text) };
}

test('a discount on the first product is kept when another product is added, and the new product can get its own discount', async () => {
  const { ids, replies, say } = setup('sequence', [tire]);
  try {
    await say('6'); await say('1'); await say('10'); await say('confirmar');
    const discounted = getSaleSession(ids.userId, ids.chatId)!;
    assert.equal(discounted.totalValue, 450);

    // Adding the tube keeps the tire discount untouched and does not discount the tube.
    const withTube = appendPricedSaleItem({ ...discounted, ...tube, step: 'awaiting_price_type' } as SaleSession, 'À vista');
    assert.equal(withTube.totalValue, 550);
    assert.equal(withTube.items![0]!.discountValue, 50);
    assert.equal(withTube.items![1]!.discountValue, undefined);
    saveSaleSession({ ...withTube, step: 'awaiting_payment' });

    // Only the tube is eligible, so no item question is asked.
    await say('6');
    assert.equal(getSaleSession(ids.userId, ids.chatId)?.step, 'awaiting_discount_type');
    await say('2'); await say('20');
    assert.match(replies.at(-1) ?? '', /CAMARA/);
    await say('confirmar');
    const final = getSaleSession(ids.userId, ids.chatId)!;
    assert.equal(final.totalValue, 530);
    assert.equal(final.originalTotalValue, 600);
    assert.equal(final.discountAmount, 70);
    assert.deepEqual(buildPersistedSaleItems(final).map((item) => item.totalValue), [450, 80]);

    await say('6');
    assert.match(replies.at(-1) ?? '', /já têm desconto/);
  } finally { clearSaleSession(ids.userId, ids.chatId); }
});

test('with several undiscounted products the seller chooses which one receives the discount', async () => {
  const { ids, replies, say } = setup('choose', [tire, tube]);
  try {
    await say('6');
    assert.equal(getSaleSession(ids.userId, ids.chatId)?.step, 'awaiting_discount_item');
    assert.match(replies.at(-1) ?? '', /QUAL PRODUTO/);
    await say('9');
    assert.match(replies.at(-1) ?? '', /Opção inválida/);
    await say('2'); await say('1'); await say('50');
    const session = getSaleSession(ids.userId, ids.chatId)!;
    assert.equal(session.totalValue, 550);
    assert.equal(session.items![1]!.discountValue, 50);
    assert.equal(session.items![0]!.discountValue, undefined);
    // Going back from the confirmation removes only that product's discount.
    await say('voltar');
    const reverted = getSaleSession(ids.userId, ids.chatId)!;
    assert.equal(reverted.totalValue, 600);
    assert.equal(reverted.items![1]!.discountValue, undefined);
  } finally { clearSaleSession(ids.userId, ids.chatId); }
});
