import assert from 'node:assert/strict';
import { Store } from '../server/storage.ts';
import { createApp } from '../server.ts';
import { createAuthStore } from '../server/authStore.ts';
import { createAccounting } from '../server/accounting.ts';
import { accountingDay } from '../src/utils/accounting.ts';
import { DIGIPAY_URL, digipayAllowed, digipayRial } from '../src/utils/digipay.ts';

// The link is the owner's own, and bars never get it, alone or mixed with other products.
assert.equal(DIGIPAY_URL, 'https://app.mydigipay.com/hub?rt=offline-payment/static?trackingCode=X8W3rjSKDwypUiEeFArs');
assert.equal(digipayRial(2700000), 27000000, 'DigiPay takes rial, prices are toman');
const pearl = { pricingMode: 'fixed', category: 'گردنبند مروارید' }, gold = { pricingMode: 'gold', category: 'پلاک طلا' };
const bar = { pricingMode: 'tokeniko', category: 'شمش طلا' };
assert.equal(digipayAllowed([pearl, gold]), true);
for (const cart of [[], [bar], [pearl, bar], [{ pricingMode: 'fixed', category: 'شمش نقره' }]]) assert.equal(digipayAllowed(cart), false);

// The order remembers DigiPay, and approval never books money that has not reached the bank yet.
const env = { SESSION_SECRET: 'isolated-digipay-secret-longer-than-32', NODE_ENV: 'test' };
const store = new Store(env); store.set('market', 'gold', { pricePerGram: 24000000, isManualOverride: true });
const app = createApp(store, env), auth = createAuthStore(store, env);
const token = auth.createSessionToken([...store.map('users').values()].find(user => user.role === 'admin'));
const call = async (path, method, body) => {
  const response = await app.fetch(new Request(`http://localhost${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }));
  return { status: response.status, data: await response.json() };
};
const { default: sharp } = await import('sharp');
const png = 'data:image/png;base64,' + (await sharp({ create: { width: 128, height: 128, channels: 3, background: '#fff' } }).png().toBuffer()).toString('base64');
const product = (await call('/api/admin/products', 'POST', { title: 'مروارید آزمون دیجی‌پی', pricingMode: 'fixed', fixedPrice: 5000000, stock: 3, images: ['/fixture.webp'] })).data;
const placed = await call('/api/orders', 'POST', { customerName: 'مشتری تست', customerPhone: '09120000001', customerAddress: 'تهران خیابان آزمایشی پلاک یک',
  items: [{ productId: product.id, quantity: 1 }], paymentMethod: 'digipay', paymentReceiptImage: png });
assert.equal(placed.status, 201, JSON.stringify(placed.data));
const { id } = placed.data.order;
assert.equal(store.get('orders', id).paymentMethod, 'digipay');
assert.equal((await call(`/api/orders/${id}/status`, 'PATCH', { status: 'تأیید شده' })).status, 200);
const books = () => createAccounting(store).snapshot();
assert.equal(books().totals[id].paid, 0, 'Approval does not invent a bank receipt');
const total = store.get('orders', id).totalPrice;
const receipt = await call('/api/admin/accounting/money', 'POST', { actionId: 'digipay-receipt-1', expectedRevision: books().revision, kind: 'receipt',
  method: 'card_to_card', saleId: id, amount: total, fee: 100000, reference: 'DIGIPAY-1', note: 'واریز دیجی‌پی', date: accountingDay() });
assert.equal(receipt.status, 200, JSON.stringify(receipt.data));
assert.equal(books().totals[id].paid, total, 'The admin records it with the real fee');
console.log('PASS: DigiPay link, hidden for bars, kept on the order, and no automatic bank receipt.');
