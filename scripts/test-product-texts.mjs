import assert from 'node:assert/strict';
import { Store } from '../server/storage.ts';
import { createApp } from '../server.ts';
import { PRODUCT_TEXTS_20270101 as TEXTS } from '../server/productTexts.ts';
import { plainDescription, richTextToHtml } from '../src/utils/richText.ts';

assert.equal(new Set(TEXTS.map(text => text.id)).size, TEXTS.length);
assert.equal(new Set(TEXTS.map(text => text.title)).size, TEXTS.length, 'Every product has a name of its own');
for (const text of TEXTS) {
  assert.ok(text.features.length && plainDescription(text.description).length >= 90, text.id);
  assert.doesNotMatch(text.title + text.features.join() + text.description, /تومان|بدون مالیات|٪/, `${text.id}: no amounts that go out of date`);
  assert.match(richTextToHtml(text.description), /href="\/shop\/[a-z-]+"/, text.id);
}

const env = { NODE_ENV: 'test', SESSION_SECRET: 'isolated-product-texts-test-secret-longer-than-32' };
const store = new Store(env);
createApp(store, env); // the earlier one-time updates run first, as they already have on the site
store.map('migrations').delete('productTexts20270101V1');
const before = new Map(TEXTS.map((text, index) => [text.id, { id: text.id, ...text.was, features: ['قدیمی'], stock: index, weight: 0.3, fixedPrice: 5_000_000 + index,
  discountPercent: 10, images: [`/media/${index}`], category: 'گردنبند مروارید', pricingMode: 'fixed', createdAt: '2026-10-24T00:00:00Z', variantGroupId: 'g' }]));
const reworded = TEXTS[3].id;
before.get(reworded).description = 'متن تازهٔ مدیر';
for (const product of before.values()) store.set('products', product.id, product);
createApp(store, env);
for (const text of TEXTS) {
  const expected = text.id === reworded ? before.get(text.id) : { ...before.get(text.id), title: text.title, features: text.features, description: text.description };
  assert.deepEqual(store.get('products', text.id), expected, `${text.id}: only the words change, and never over the admin's own`);
}
// Once only: what the admin writes later stays.
store.set('products', TEXTS[0].id, { ...store.get('products', TEXTS[0].id), ...TEXTS[0].was });
createApp(store, env);
assert.equal(store.get('products', TEXTS[0].id).title, TEXTS[0].was.title);
console.log('PASS: new product texts change only the words, once, and never over the admin\'s own.');
