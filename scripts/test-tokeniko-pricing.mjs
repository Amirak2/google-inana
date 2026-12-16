import assert from 'node:assert/strict';
import sharp from 'sharp';
import { createApp } from '../server.ts';
import { createAuthStore } from '../server/authStore.ts';
import { createAccounting } from '../server/accounting.ts';
import { Store } from '../server/storage.ts';
import { TOKENIKO_PRICES_URL, parseTokenikoPrices } from '../server/tokenikoPrices.ts';
import { calculateProductPrice, productPriceReady } from '../src/utils/pricingEngine.ts';

const goldId = 'b7a7d830-c918-4c1a-b0ec-422ce4f195bb';
const silverId = '4c7c9275-37af-40c4-ac6b-1ad89bd06e6b';
const gold = { Id: goldId, Title: 'شمش طلای یک گرم', Grams: 1, CaratValue: 999.9, MaterialType: 1, AppearanceType: 2, SellPrice: 378860000, Price: 400000000 };
const silver = { ...gold, Id: silverId, Title: 'شمش نقره دو و نیم گرم', Grams: 2.5, MaterialType: 2, SellPrice: 17930000 };
const payload = { ErrorCode: 200, Model: [gold, silver, { ...silver, Id: '84c315bb-a413-4db7-8201-84f8018b6364', AppearanceType: 1 }] };
assert.equal(parseTokenikoPrices(payload).size, 2);
assert.throws(() => parseTokenikoPrices({ ErrorCode: 200, Model: [gold, gold] }));

let calls = 0;
let unavailable = false;
const env = { NODE_ENV: 'test', SESSION_SECRET: 'tokeniko-prices-test-only-longer-than-32',
  tokenikoFetch: async (url, options) => {
    calls++;
    assert.equal(url, TOKENIKO_PRICES_URL);
    assert.equal(options.redirect, 'error');
    return unavailable ? new Response(null, { status: 503 }) : Response.json(payload);
  },
};
const store = new Store(env);
store.set('market', 'gold', { pricePerGram: 25000000, isManualOverride: true });
createApp(store, env);
const admin = [...store.map('users').values()].find(user => user.role === 'admin');
const token = createAuthStore(store, env).createSessionToken(admin);
async function request(path, method = 'GET', body, auth = token) {
  const response = await createApp(store, env).fetch(new Request(`http://localhost${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  return { status: response.status, body: await response.json() };
}

const before = (await request('/api/products')).body;
assert.equal(calls, 0, 'Normal products do not contact Tokeniko');
assert.equal((await request('/api/admin/tokeniko/bars', 'GET', undefined, '')).status, 401);
const collection = await request('/api/admin/collections', 'POST', {
  name: 'INANA BULLION', titleFa: 'شمش طلا و نقره', coverImage: '/inana-logo-gold.png', priceSource: 'tokeniko',
});
assert.equal(collection.status, 200);
const draft = { title: 'شمش آزمایشی طلا', pricingMode: 'tokeniko', tokenikoId: goldId,
  collection: collection.body.name, stock: 5, weight: 0.9, images: ['/inana-logo-gold.png'],
  customMakingChargePercent: 50, customProfitPercent: 30, discountPercent: 25, additionalCost: 2000000,
};
assert.equal((await request('/api/admin/products', 'POST', { ...draft, collection: 'INANA SEA' })).status, 400);
assert.equal((await request('/api/admin/products', 'POST', { ...draft, pricingMode: 'gold' })).status, 400);
const goldProduct = await request('/api/admin/products', 'POST', draft);
assert.equal(goldProduct.status, 201, JSON.stringify(goldProduct.body));
const { id } = goldProduct.body;
assert.equal(goldProduct.body.weight, 1);
assert.equal(goldProduct.body.calculatedPrice, 40_538_000);
assert.equal(calculateProductPrice(goldProduct.body, 0).finalPrice, 40_538_000);
assert.equal(store.get('products', id).tokenikoQuote, undefined);
assert.equal((await request(`/api/admin/collections/${collection.body.id}`, 'PUT', { priceSource: 'store' })).status, 409);
assert.equal((await request(`/api/admin/collections/${collection.body.id}`, 'DELETE')).status, 409);
assert.equal((await request(`/api/admin/products/${id}/pricing`, 'PATCH', { discountPercent: 40 })).status, 400);
const forgedQuote = { priceRial: 10, expiresAt: Date.now() + 600000 };
assert.equal((await request(`/api/admin/products/${id}`, 'PUT', { tokenikoQuote: forgedQuote })).body.calculatedPrice, 40_538_000);
assert.equal((await request('/api/admin/products', 'POST', { ...draft, tokenikoMarkupPercent: -1 })).status, 400);
assert.equal((await request(`/api/admin/products/${id}`, 'PUT', { tokenikoMarkupPercent: 101 })).status, 400);
assert.equal((await request(`/api/admin/products/${id}`, 'PUT', { tokenikoMarkupPercent: '8.75' })).status, 400);
const zeroMarkup = await request(`/api/admin/products/${id}`, 'PUT', { tokenikoMarkupPercent: 0 });
assert.equal(zeroMarkup.status, 200);
assert.equal(zeroMarkup.body.calculatedPrice, 37_886_000);
const customGold = await request(`/api/admin/products/${id}`, 'PUT', { tokenikoMarkupPercent: 8.75 });
assert.equal(customGold.status, 200);
assert.equal(customGold.body.calculatedPrice, 41_201_000);
assert.equal(store.get('products', id).tokenikoMarkupPercent, 8.75);

const silverProduct = await request('/api/admin/products', 'POST', {
  ...draft, title: 'شمش آزمایشی نقره', tokenikoId: silverId, tokenikoMarkupPercent: 12.5,
});
assert.equal(silverProduct.status, 201);
assert.equal(silverProduct.body.category, 'شمش نقره');
assert.equal(silverProduct.body.calculatedPrice, 2_017_000);
assert.equal((await request(`/api/admin/products/${silverProduct.body.id}`, 'PUT', { description: 'ویرایش توضیحات' })).body.tokenikoMarkupPercent, 12.5);
const bars = await request('/api/admin/tokeniko/bars');
assert.equal(bars.body.find(bar => bar.id === silverId).tokenikoQuote.priceRial, silver.SellPrice);
const current = (await request('/api/products')).body;
assert.deepEqual(current.filter(product => product.pricingMode !== 'tokeniko'), before, 'Ordinary and fixed-price products stay identical');
assert.equal(calls, 1, 'The feed is shared by catalog and admin requests');

const ordinary = before.find(product => product.pricingMode !== 'fixed' && product.availableStock > 0);
const fixed = before.find(product => product.pricingMode === 'fixed' && product.availableStock > 0);
assert.ok(ordinary && fixed);
const items = [goldProduct.body, silverProduct.body, ordinary].map(product => ({ productId: product.id, quantity: 1 }));
const quote = await request('/api/orders/quote', 'POST', { items });
assert.equal(quote.status, 200, JSON.stringify(quote.body));
assert.equal(quote.body.totalPrice, 41_201_000 + 2_017_000 + ordinary.calculatedPrice);
assert.equal(quote.body.totalWeight, ordinary.weight);
assert.equal(quote.body.items[0].goldPriceAtOrder, 0);
assert.equal(quote.body.items[1].goldSale, undefined);

const png = await sharp({ create: { width: 128, height: 128, channels: 3, background: '#fff' } }).png().toBuffer();
const orderBody = {
  customerName: 'مشتری آزمایشی', customerPhone: '09120000001', customerAddress: 'تهران، نشانی آزمایشی پلاک یک',
  items, paymentMethod: 'card_to_card', paymentReceiptImage: 'data:image/png;base64,' + png.toString('base64'),
};
assert.equal((await request('/api/orders', 'POST', orderBody)).status, 400, 'Bullion requires a server quote');
const changedAfterQuote = await request(`/api/admin/products/${id}`, 'PUT', { tokenikoMarkupPercent: 20 });
assert.equal(changedAfterQuote.body.calculatedPrice, 45_463_000);
const realNow = Date.now;
try {
  unavailable = true;
  Date.now = () => realNow() + 31_000;
  assert.equal(productPriceReady(goldProduct.body, 25000000), false);
  const failed = await request('/api/orders/quote', 'POST', { items: [{ productId: id, quantity: 1 }] });
  assert.equal(failed.status, 503, JSON.stringify(failed.body));
  const listFailure = await request('/api/admin/tokeniko/bars');
  assert.equal(listFailure.status, 503);
  assert.match(listFailure.body.error, /HTTP 503/, 'The admin sees why the Tokeniko list failed');
  assert.equal(store.map('quotes').size, 1, 'Missing price does not reserve new stock');
  const order = await request('/api/orders', 'POST', { ...orderBody, quoteId: quote.body.quoteId });
  assert.equal(order.status, 201, JSON.stringify(order.body));
  assert.equal(order.body.order.totalPrice, quote.body.totalPrice, 'Issued quotes keep the price through a feed outage');
  const sale = createAccounting(store).snapshot().sales.find(sale => sale.orderId === order.body.order.id);
  assert.equal(sale.items[1].weight, 0, 'Silver is not counted as gold in accounting');
  assert.equal((await request(`/api/products/${id}`)).body.tokenikoQuote, null);
  assert.equal((await request(`/api/products/${ordinary.id}`)).body.calculatedPrice, ordinary.calculatedPrice);
} finally { Date.now = realNow; }
console.log('PASS: isolated Tokeniko collection and pricing, rial conversion, gold/silver checkout, feed failure and honored quotes.');

// The bullion collection is called «شمش‌ها»; an old collection with the first name is renamed once.
{
  const { createCollections } = await import('../server/collections.ts');
  const records = new Map([['collections', new Map([['b', { id: 'b', name: 'INANA BULLION', titleFa: 'شمش طلا و نقره', coverImage: '/x.png', sortOrder: 0, priceSource: 'tokeniko' }]])], ['migrations', new Map([['collectionsInStore20261118V1', true]])]]);
  const fakeStore = { map: b => { if (!records.has(b)) records.set(b, new Map()); return records.get(b); }, get: (b, k) => records.get(b)?.get(k), set: (b, k, v) => { if (!records.has(b)) records.set(b, new Map()); records.get(b).set(k, v); } };
  assert.equal(createCollections(fakeStore, []).list()[0].titleFa, 'شمش‌ها');
  console.log('PASS: the bullion collection is named «شمش‌ها».');
}

// Failure reasons are readable for the shop owner.
{
  const { tokenikoFailureReason } = await import('../server/tokenikoPrices.ts');
  assert.match(tokenikoFailureReason(Object.assign(new Error('x'), { name: 'TimeoutError' })), /زمان مجاز/);
  assert.match(tokenikoFailureReason(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } })), /DNS/);
  assert.match(tokenikoFailureReason(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })), /ECONNREFUSED/);
  assert.match(tokenikoFailureReason(new Error('HTTP 403')), /HTTP 403/);
  console.log('PASS: Tokeniko failures carry a readable reason.');
}
