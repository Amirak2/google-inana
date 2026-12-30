import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import sharp from 'sharp';
import { createAuthStore } from '../server/authStore.ts';
import { Store } from '../server/storage.ts';
import { createApp } from '../server.ts';
import { BULLION_PRODUCTS } from '../src/data/seedData.ts';

const [kitty] = BULLION_PRODUCTS;
const silver = BULLION_PRODUCTS.filter(bar => bar.id.includes('kids-silver'));
const granules = BULLION_PRODUCTS.filter(bar => bar.title.startsWith('ساچمه'));
const soldOut = BULLION_PRODUCTS.filter(bar => bar.stock === 0).map(bar => bar.id.replace('inana-bullion-', ''));
assert.equal(BULLION_PRODUCTS.length, 91);
assert.equal(silver.length, 12);
assert.equal(granules.length, 8);
assert.deepEqual(soldOut, ['zioto-gold-250g', 'zioto-gold-500g', 'zioto-gold-1000g', 'zioto-plus-1g', 'tokeniko-gold-250g', 'tokeniko-gold-500g', 'tokeniko-gold-1000g'], 'only what the maker shows as sold out');
for (const field of ['id', 'title', 'sku', 'slug', 'tokenikoId']) assert.equal(new Set(BULLION_PRODUCTS.map(bar => bar[field])).size, 91, `${field} is unique`);
for (const bar of BULLION_PRODUCTS) {
  assert.ok(bar.stock === 200 || bar.stock === 0);
  assert.ok(bar.description.length <= 2000);
  for (const image of bar.images) assert.ok(existsSync(`product-media${image.replace('/products', '')}`), image);
}
// The six gold designs the owner registered by hand.
for (const id of ['6582264e-0f83-41dd-a258-21e87a3e9717', '95b95ab1-08c1-4fb6-8b28-ba7497c2f0b1', 'f5f8f59b-7044-4319-ba75-5f1de4bc8955',
  'f6d47cb0-7c4c-4c6e-a775-8bb421505372', 'd8dbb0f2-2807-42ad-ad07-3d87d866fc4f', '55a3c796-4722-4c44-88be-be5351d4f7d2']) {
  assert.ok(!BULLION_PRODUCTS.some(bar => bar.tokenikoId === id));
}

const feed = { ErrorCode: 200, Model: BULLION_PRODUCTS.map(bar => {
  const gold = bar.category === 'شمش طلا';
  return { Id: bar.tokenikoId, Title: bar.title, Grams: bar.weight, CaratValue: Number.parseFloat(bar.purity), MaterialType: gold ? 1 : 2, AppearanceType: granules.includes(bar) ? 1 : 2, SellPrice: bar.id.endsWith('zioto-gold-100g') ? 33_867_110_000 : gold ? 41_200_000 : 17_490_000 };
}) };
const env = { NODE_ENV: 'test', SESSION_SECRET: 'isolated-bullion-seed-test-secret-longer-than-32', tokenikoFetch: async () => Response.json(feed) };
const addCollection = store => store.set('collections', 'col-bullion', { id: 'col-bullion', name: 'INANA BULLION', titleFa: 'شمش‌ها', priceSource: 'tokeniko', coverImage: '/x.png', sortOrder: 90 });
const seeded = store => BULLION_PRODUCTS.filter(bar => store.get('products', bar.id));

// Without the bullion collection nothing is added; the bars appear once the collection exists.
const store = new Store(env);
createApp(store, env);
assert.equal(seeded(store).length, 0);
addCollection(store);
const app = createApp(store, env);
const list = await (await app.fetch(new Request('http://localhost/api/products'))).json();
const shown = id => list.find(product => product.id === id);
assert.equal(seeded(store).length, 91);
for (const bar of BULLION_PRODUCTS) assert.ok(shown(bar.id).calculatedPrice > 0, `${bar.title} has a price`);
assert.equal(shown(kitty.id).calculatedPrice, 4_408_000, 'Tokeniko price plus 7 percent');
assert.ok(Math.abs(shown(silver[0].id).calculatedPrice - 1_871_430) <= 1_000, String(shown(silver[0].id).calculatedPrice));
assert.equal(shown(kitty.id).availableStock, 200);

// Granules and very expensive bars can really be ordered, and the admin can edit a granule product.
{
  const admin = [...store.map('users').values()].find(user => user.role === 'admin');
  const token = createAuthStore(store, env).createSessionToken(admin);
  const call = async (path, method, body) => {
    const response = await app.fetch(new Request(`http://localhost${path}`, {
      method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }));
    return { status: response.status, body: await response.json() };
  };
  const items = [{ productId: 'inana-bullion-zioto-gold-100g', quantity: 4 }, { productId: granules[0].id, quantity: 2 }];
  const quote = await call('/api/orders/quote', 'POST', { items });
  assert.equal(quote.status, 200, JSON.stringify(quote.body));
  assert.equal(quote.body.totalPrice, 4 * shown(items[0].productId).calculatedPrice + 2 * shown(granules[0].id).calculatedPrice);
  assert.ok(quote.body.totalPrice > 14_000_000_000);
  const png = await sharp({ create: { width: 128, height: 128, channels: 3, background: '#fff' } }).png().toBuffer();
  const order = await call('/api/orders', 'POST', { items, quoteId: quote.body.quoteId, customerName: 'مشتری آزمایشی', customerPhone: '09120000001',
    customerAddress: 'تهران، نشانی آزمایشی پلاک یک', paymentMethod: 'card_to_card', paymentReceiptImage: 'data:image/png;base64,' + png.toString('base64') });
  assert.equal(order.status, 201, JSON.stringify(order.body));
  assert.equal(order.body.order.totalPrice, quote.body.totalPrice);
  const none = await call('/api/orders/quote', 'POST', { items: [{ productId: 'inana-bullion-zioto-gold-1000g', quantity: 1 }] });
  assert.ok(none.status >= 400, 'a sold-out bar cannot be ordered');
  const edited = await call(`/api/admin/products/${granules[0].id}`, 'PUT', { description: 'ویرایش آزمایشی', tokenikoId: granules[0].tokenikoId });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(edited.body.calculatedPrice, shown(granules[0].id).calculatedPrice);
}

// Later edits and deletion by the admin are kept.
store.set('products', kitty.id, { ...store.get('products', kitty.id), stock: 3 });
store.map('products').delete(silver[0].id);
createApp(store, env);
assert.equal(store.get('products', kitty.id).stock, 3);
assert.equal(store.get('products', silver[0].id), undefined);

// If the admin already sells the same bar, no second copy appears.
const own = new Store(env);
createApp(own, env);
addCollection(own);
own.set('products', 'admin-bar', { ...kitty, id: 'admin-bar' });
createApp(own, env);
assert.equal(own.get('products', kitty.id), undefined);
assert.equal(seeded(own).length, 90);
console.log('PASS: 91 Zioto and Tokeniko products are added once at the right price, never twice, and later admin changes are kept.');
