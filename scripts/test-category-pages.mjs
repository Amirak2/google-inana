import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { CATEGORY_PAGES, categoryPagePath } from '../src/data/categoryPages.ts';
import { BULLION_CATEGORIES, CATEGORIES_LIST } from '../src/data/seedData.ts';
import { DEFAULT_CATALOG_FILTERS } from '../src/utils/catalogFilters.ts';
import { buildSiteRoute, parseSiteRoute } from '../src/utils/siteRoutes.ts';
import { categoryRedirect, renderPage, resolvePage, sitemapXml } from '../server/pageMeta.ts';
import { pageBody } from '../server/pageBody.ts';

const product = (id, category, extra = {}) => ({ id, title: `محصول ${id}`, category, description: '## معرفی\nمتن **مهم**', images: [`/products/pearls/${id}.jpeg`], features: ['کیفیت: 3A+'], pricingMode: 'fixed', stock: 1, availableStock: 1, calculatedPrice: 3900000, createdAt: '2026-10-24T00:00:00Z', ...extra });
const products = [product('a', 'گردنبند مروارید', { availableStock: 0, createdAt: '2027-01-01T00:00:00Z' }), product('b', 'گردنبند مروارید'), product('c', 'شمش نقره', { title: '</h1><script>alert(1)</script>', description: '<img src=x onerror=alert(1)>' })];

// Every category page is one address, both ways, in the app and on the server.
assert.equal(new Set(CATEGORY_PAGES.map(page => page.slug)).size, CATEGORY_PAGES.length);
for (const page of CATEGORY_PAGES) {
  assert.ok([...CATEGORIES_LIST, ...BULLION_CATEGORIES].includes(page.category), page.category);
  const path = categoryPagePath(page);
  const route = parseSiteRoute(`${path}/`);
  assert.deepEqual([route.activeTab, route.selectedCategory], ['shop', page.category]);
  assert.equal(buildSiteRoute(route), path);
  assert.equal(buildSiteRoute({ ...route, onlyInStock: true }), `${path}?inStock=1`);
  assert.equal(resolvePage(path, null).status, 200);
}
assert.equal(buildSiteRoute({ ...DEFAULT_CATALOG_FILTERS, activeTab: 'shop', selectedCategory: 'ست کامل', quickViewProductId: null }), `/shop?${new URLSearchParams({ category: 'ست کامل' })}`);
assert.equal(resolvePage('/shop/unknown', products).status, 404);

// Old filter links go to the new address and keep their other filters.
assert.equal(categoryRedirect('/shop', new URLSearchParams({ category: 'شمش طلا', inStock: '1' })), '/shop/gold-bars?inStock=1');
assert.equal(categoryRedirect('/shop', new URLSearchParams({ collection: 'INANA SEA' })), null);
assert.equal(categoryRedirect('/shop/gold-bars', new URLSearchParams({ category: 'شمش طلا' })), null);

const template = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const open = path => new JSDOM(renderPage(template, resolvePage(path, products), '', pageBody(path, { products, collections: [{ name: 'INANA SEA', titleFa: 'کالکشن دریا' }] }))).window.document;
const ld = (page, type) => [...page.querySelectorAll('script[type="application/ld+json"]')].map(node => JSON.parse(node.textContent)).find(data => data['@type'] === type);

const pearls = open('/shop/pearl-necklaces');
assert.equal(pearls.querySelectorAll('#root h1').length, 1);
assert.equal(pearls.querySelector('h1').textContent, 'گردنبند مروارید');
assert.deepEqual([...pearls.querySelectorAll('#root li a')].map(link => link.getAttribute('href')), ['/product/b', '/product/a'], 'Same order as the shop: sold-out pieces last');
assert.match(pearls.querySelector('#root').textContent, /۳,۹۰۰,۰۰۰ تومان/);
assert.equal(pearls.querySelector('link[rel=canonical]').href, 'https://inanagold.ir/shop/pearl-necklaces');
assert.equal(ld(pearls, 'ItemList').itemListElement.length, 2);
assert.deepEqual(ld(pearls, 'BreadcrumbList').itemListElement.map(step => step.name), ['خانه', 'فروشگاه', 'گردنبند مروارید']);

const item = open('/product/b');
assert.equal(item.querySelector('h1').textContent, 'محصول b');
assert.equal(item.querySelector('.inana-rich h2').textContent, 'معرفی');
assert.match(item.querySelector('#root').textContent, /کیفیت: 3A\+/);
assert.ok(ld(item, 'Product') && ld(item, 'BreadcrumbList').itemListElement.length === 4);

// Product text can never become code.
for (const path of ['/shop', '/shop/silver-bars', '/product/c']) assert.equal(open(path).querySelectorAll('#root script, #root img[onerror]').length, 0, path);
assert.ok(ld(open('/'), 'OnlineStore') && open('/').querySelector('a[href="/shop/silver-bars"]'));

// Empty categories are not offered to search engines.
assert.equal(resolvePage('/shop/earrings', products).noindex, true);
const sitemap = sitemapXml(products);
assert.ok(sitemap.includes('/shop/pearl-necklaces</loc>') && !sitemap.includes('/shop/earrings'));

// The app keeps what the server drew on screen while it loads the products, only at that same address.
const { window } = new JSDOM(renderPage(template, resolvePage('/shop/silver-bars', products), '', pageBody('/shop/silver-bars', { products })), { url: 'https://inanagold.ir/shop/silver-bars' });
Object.assign(globalThis, { window, document: window.document });
const { startContentHere } = await import('../src/utils/startData.ts?in-page');
window.document.getElementById('root').innerHTML = '';
assert.match(startContentHere(), /^<ul data-start-content/);
window.history.pushState(null, '', '/shop/earrings');
assert.equal(startContentHere(), null);
console.log('PASS: category pages, redirects, page content before the app starts, breadcrumbs, safe text and sitemap.');
