import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApp } from '../server.ts';
import { createAuthStore } from '../server/authStore.ts';
import { Store } from '../server/storage.ts';
import { domToRichText, parseRichText, plainDescription, richTextToHtml, safeHref } from '../src/utils/richText.ts';
import { RichDescription } from '../src/components/RichDescription.tsx';

const { document } = new JSDOM('').window;
const read = (html, pasted) => { const box = document.createElement('div'); box.innerHTML = html; return domToRichText(box, pasted); };
const page = text => renderToStaticMarkup(React.createElement(RichDescription, { text }));

const sample = '## معرفی\nمتن **مهم** و [فروشگاه](/shop)\n\n### جزئیات\n- جنس: طلا\n- **وزن [دقیق](https://example.com/a)** گرم\nپایان';
assert.equal(read(richTextToHtml(sample)), sample, 'Opening and saving changes nothing');
assert.equal(page(sample), '<div class="inana-rich "><h2>معرفی</h2><p>متن <b>مهم</b> و <a href="/shop">فروشگاه</a></p><p><br/></p><h3>جزئیات</h3><ul><li>جنس: طلا</li><li><b>وزن </b><b><a href="https://example.com/a" target="_blank" rel="noopener noreferrer">دقیق</a></b> گرم</li></ul><p>پایان</p></div>');
assert.equal(plainDescription(sample), 'معرفی\nمتن مهم و فروشگاه\n\nجزئیات\nجنس: طلا\nوزن دقیق گرم\nپایان', 'Search engines get words without marks');

const old = 'گرید کیفی: 5A+\nسایز: ۱۰ و ۱۱\n\n(بدون ماتی) می‌شود 2*3 [نمونه] #طلا';
assert.equal(read(richTextToHtml(old)), old, 'Descriptions written before the editor are untouched');
assert.ok(parseRichText(old).every(line => line.type === 'text' && line.spans.every(span => !span.bold && !span.href)));
assert.equal(page(''), '');

// Nothing in a description can run as code, whether typed, pasted or saved directly.
for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', '//evil.example', 'https://a b.com', 'متن', '']) assert.equal(safeHref(bad), null, bad);
assert.equal(safeHref('inanagold.ir/shop'), 'https://inanagold.ir/shop');
assert.equal(safeHref('https://a.com/x_(1)'), 'https://a.com/x_%281%29');
assert.equal(safeHref('tel:+982100000000'), 'tel:+982100000000');
const attack = '<img src=x onerror=alert(1)> [x](javascript:alert(1)) **<script>alert(1)</script>**';
assert.doesNotMatch(page(attack), /<img|<script|href/);
assert.doesNotMatch(richTextToHtml(attack), /<img|<script|href/);

// Pasted from Word, Google Docs or a web page: structure is kept, fonts and colours are not.
assert.equal(read('<b style="font-weight:normal"><h1 style="color:red">تیتر</h1><p><span style="font-weight:700;font-size:30px">مهم</span> ساده</p><style>p{}</style><ol><li><p>یک</p></li><li>دو</li></ol><a href="javascript:x()">بد</a></b>', true),
  '## تیتر\n**مهم** ساده\n- یک\n- دو\nبد');
// Leftover styles the browser adds while editing must not turn text bold.
assert.equal(read('<p>الف<span style="font-weight: 800">ب</span></p><div><br></div><p>ج<br>د</p>'), 'الفب\n\nج\nد');

// Saving: marks are kept as typed, and a text that is too long is refused instead of being cut silently.
const env = { NODE_ENV: 'test', SESSION_SECRET: 'rich-description-test-only-longer-than-32' };
const store = new Store(env);
store.set('market', 'gold', { pricePerGram: 25000000, isManualOverride: true });
createApp(store, env);
const token = createAuthStore(store, env).createSessionToken([...store.map('users').values()].find(user => user.role === 'admin'));
const request = async (path, method, body) => {
  const response = await createApp(store, env).fetch(new Request(`http://localhost${path}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body),
  }));
  return { status: response.status, body: await response.json() };
};
const [product] = (await request('/api/products', 'GET')).body;
const saved = async () => (await request('/api/products', 'GET')).body.find(item => item.id === product.id).description;
assert.equal((await request(`/api/admin/products/${product.id}`, 'PUT', { description: sample })).status, 200);
assert.equal(await saved(), sample);
assert.equal((await request(`/api/admin/products/${product.id}`, 'PUT', { description: 'ا'.repeat(10001) })).status, 400);
assert.equal(await saved(), sample, 'A refused text leaves the product as it was');
assert.equal((await request(`/api/admin/products/${product.id}`, 'PUT', { title: product.title })).status, 200);
assert.equal(await saved(), sample);
const created = { title: 'آزمایش', pricingMode: 'fixed', fixedPrice: 1000000, collection: product.collection, stock: 1, images: ['/a.png'] };
const long = 'ا'.repeat(5000);
assert.equal((await request('/api/admin/products', 'POST', { ...created, description: 'ا'.repeat(10001) })).status, 400);
const made = await request('/api/admin/products', 'POST', { ...created, description: long });
assert.ok(made.status < 300, JSON.stringify(made.body));
assert.ok((await request('/api/products', 'GET')).body.some(item => item.description === long), 'Texts over the old 2000 limit are kept whole');
console.log('PASS: rich descriptions round-trip, render safely, accept pasted text and leave old descriptions unchanged.');
