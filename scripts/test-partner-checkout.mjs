import assert from 'node:assert/strict';
import sharp from 'sharp';
import { Store } from '../server/storage.ts';
import { createAuthStore } from '../server/authStore.ts';
import { createApp } from '../server.ts';

// A partner's list is priced by the server from live figures and paid as an ordinary order.
let offline = false;
const env = { SESSION_SECRET: 'partner-checkout-test-secret-longer-than-32', NODE_ENV: 'test',
  tokenikoFetch: async () => { throw new Error('offline'); },
  partnerPriceFetch: async url => {
    if (offline) throw new Error('offline');
    if (String(url).includes('price-board')) return Response.json({ data: { products: [{ name: 'Gold995', sellPrice: 334198700 }] } });
    return Response.json({ data: [1, 5].map(weight => ({ brand_slug: 'zioto', form: 'shammesh', metal_type: 'gold', ayar: '995', weight: String(weight), unit_price: weight === 1 ? 354790000 : 1740000000 })) });
  } };
console.warn = () => {};
const store = new Store(env), auth = createAuthStore(store, env), app = createApp(store, env);
const signIn = mobile => {
  store.set('otp', mobile, { code: '12345', attempts: 0, expiresAt: Date.now() + 180000 });
  return auth.verifySmsOtpAndAuthenticate(mobile, '12345');
};
const call = async (path, token, method = 'GET', body) => {
  const response = await app.fetch(new Request(`http://localhost${path}`, { method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }));
  return { status: response.status, body: await response.json() };
};
const partner = signIn('09120000911'), other = signIn('09120000912'), manager = signIn('09120000913');
auth.setUserRole('ina_admin_master', partner.user.uid, 'partner');
auth.setUserRole('ina_admin_master', manager.user.uid, 'admin');
const quote = (items, token = partner.token) => call('/api/partner/order-quote', token, 'POST', { items });
const one = { group: 'zioto-gold', item: 2, quantity: 1 };

assert.equal((await quote([one], null)).status, 401);
assert.equal((await quote([one], other.token)).status, 403);
for (const items of [undefined, [], [{ ...one, quantity: 0 }], [{ ...one, quantity: 1.5 }], [{ ...one, quantity: '2' }], [{ ...one, quantity: 60 }, { ...one, quantity: 60 }], [{ ...one, item: 99 }], [null]]) {
  const { partnerOrderLines } = await import('../server/partnerOrder.ts');
  assert.throws(() => partnerOrderLines(items), error => error.statusCode === 400);
}
offline = true;
const { pricePartnerOrder } = await import('../server/partnerOrder.ts');
await assert.rejects(pricePartnerOrder([{ ...one, sitePrice: 1, rate: 1 }], async () => ({})), error => error.statusCode === 503);
offline = false;

// Prices sent by the browser are ignored; repeated bars are added up; internal figures never leave the server.
const first = await quote([{ ...one, unitPrice: 1, sitePrice: 1, rate: 1 }]);
assert.equal(first.status, 200, JSON.stringify(first.body));
assert.equal(first.body.totalPrice, 35104000);
const second = await quote([{ ...one, quantity: 7 }, one, { ...one, item: 4, quantity: 2 }]);
assert.equal(second.status, 200, JSON.stringify(second.body));
assert.equal(second.body.items.length, 2);
assert.equal(second.body.items[0].quantity, 8);
assert.equal(second.body.totalPrice, second.body.items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0));
assert.ok(!/partnerPrice|share|gap|34353621/.test(JSON.stringify(second.body)));
assert.ok(store.get('quotes', first.body.quoteId).expiresAt <= Date.now(), 'a changed list replaces the earlier quote');

const image = `data:image/png;base64,${(await sharp({ create: { width: 200, height: 200, channels: 3, background: '#fff' } }).png().toBuffer()).toString('base64')}`;
const payload = { customerName: 'همکار آزمایشی', customerPhone: '09120000911', customerAddress: 'تهران خیابان آزمایشی پلاک یک', paymentReceiptImage: image, quoteId: second.body.quoteId, idempotencyKey: 'partner_test_key', totalPrice: 1 };
const stock = JSON.stringify([...store.map('products').values()].map(product => [product.id, product.stock]));
assert.equal((await call('/api/orders', partner.token, 'POST', { ...payload, paymentReceiptImage: '' })).status, 400);
assert.equal((await call('/api/orders', other.token, 'POST', payload)).status, 403);
const placed = await call('/api/orders', partner.token, 'POST', payload);
assert.equal(placed.status, 201, JSON.stringify(placed.body));
assert.equal(placed.body.order.totalPrice, second.body.totalPrice);
assert.equal(placed.body.order.paymentReviewRequired, false);
const again = await call('/api/orders', partner.token, 'POST', payload);
assert.equal(again.body.order.id, placed.body.order.id, 'sending twice makes one order');
assert.equal(store.map('orders').size, 1);
assert.ok((await call('/api/orders', partner.token)).body.every(order => !/partnerPrice|"share"|"gap"/.test(JSON.stringify(order))));

// Ten bars waiting for review do not use up the shop's own holding limit.
const product = [...store.map('products').values()].find(item => item.stock > 0 && item.pricingMode !== 'tokeniko');
store.set('market', 'gold', { pricePerGram: 23932462, isManualOverride: true });
const shop = await call('/api/orders/quote', partner.token, 'POST', { items: [{ productId: product.id, quantity: 1 }] });
assert.equal(shop.status, 200, JSON.stringify(shop.body));

// The administrator can approve, reject, reopen and complete it; shop stock never moves.
const status = value => call(`/api/admin/orders/${placed.body.order.id}`, manager.token, 'PATCH', { status: value });
for (const value of ['رد شده', 'در انتظار بررسی', 'تکمیل شده']) {
  const result = await status(value);
  assert.equal(result.status, 200, `${value}: ${JSON.stringify(result.body)}`);
}
assert.equal(JSON.stringify([...store.map('products').values()].map(item => [item.id, item.stock])), stock);

// Money sent for an expired or replaced quote is still registered, for review.
const late = await call('/api/orders', partner.token, 'POST', { ...payload, quoteId: first.body.quoteId, idempotencyKey: 'partner_late_key' });
assert.equal(late.status, 201, JSON.stringify(late.body));
assert.equal(late.body.order.paymentReviewRequired, true);
assert.equal(late.body.order.totalPrice, 35104000);
console.log('PASS: partner checkout uses server prices, keeps shares private, never touches stock and registers late payments for review.');
