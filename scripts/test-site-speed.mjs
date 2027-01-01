import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { compressResponses, mayCompress } from '../server/compression.ts';
import { renderPage, resolvePage, robotsTxt, startTags } from '../server/pageMeta.ts';
import { coverImageSource } from '../src/utils/productImages.ts';
import { readStartData } from '../src/utils/startData.ts';

// Public text is compressed; personal answers and photos are left alone.
const app = express();
app.use(compressResponses());
const big = 'طلا '.repeat(2000);
app.get('/api/*', (_req, res) => { res.json({ big }); });
app.get('/app.js', (_req, res) => { res.type('text/javascript').send(big); });
app.get('/photo.webp', (_req, res) => { res.type('image/webp').send(Buffer.alloc(5000)); });
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const encoding = async (path, accept = 'br') => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { headers: { 'Accept-Encoding': accept } });
    const body = await response.text();
    if (path !== '/photo.webp') assert.ok(body.includes('طلا'), path);
    return response.headers.get('content-encoding');
  };
  assert.equal(await encoding('/app.js'), 'br');
  assert.equal(await encoding('/app.js', 'gzip'), 'gzip');
  assert.equal(await encoding('/app.js', 'identity'), null);
  assert.equal(await encoding('/api/products'), 'br');
  for (const path of ['/api/orders', '/api/auth/me', '/api/admin/products', '/api/user/favorites', '/photo.webp']) assert.equal(await encoding(path), null, path);
} finally { server.close(); }
assert.ok(!mayCompress('/api/products/../orders') && !mayCompress('/api/orders/track/1'));

// The page carries the collections, the settings and the address of the first photo.
const template = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const start = { collections: [{ id: 'a', name: 'INANA PEARLS', titleFa: '</script><script>alert(1)</script>', coverImage: '/products/pearls/p3-white.png' }], settings: { seasonalTheme: 'christmas' } };
const html = renderPage(template, resolvePage('/', null), startTags('/', start));
assert.ok(!html.includes('</script><script>alert'));
const dom = new JSDOM(html);
globalThis.document = dom.window.document;
assert.deepEqual(readStartData(), start);
const preload = dom.window.document.querySelector('link[rel=preload][as=image]');
const shown = coverImageSource(start.collections[0].coverImage, true);
assert.deepEqual([preload.getAttribute('href'), preload.getAttribute('imagesrcset'), preload.getAttribute('imagesizes')], [shown.src, shown.srcSet, shown.sizes], 'The preloaded photo is the one the page shows');
assert.ok(!startTags('/shop', start).includes('as="image"'));
assert.match(startTags('/', {}), /as="fetch" href="\/api\/products"/);
document.getElementById('inana-start').textContent = 'broken';
assert.deepEqual(readStartData(), {}, 'A damaged block is ignored');

// Google may read the catalog it needs to draw the shop, but nothing private.
assert.match(robotsTxt(), /Disallow: \/api\/\n/);
assert.match(robotsTxt(), /Allow: \/api\/products\n/);
assert.doesNotMatch(robotsTxt(), /Allow: \/api\/(orders|admin|auth|user)/);
console.log('PASS: compressed public files, private answers untouched, first screen data and photo in the page, catalog open to search engines.');
