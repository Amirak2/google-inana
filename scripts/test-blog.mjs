import assert from 'node:assert/strict';
import { installFakePostgres } from './fake-postgres.mjs';
import { PostgresStore } from '../server/postgresStorage.ts';
import { requestBuckets, runPostgresRequest } from '../server/postgresRequest.ts';
import { externalizeImages } from '../server/mediaStorage.ts';
import { createApp } from '../server.ts';
import { createAuthStore } from '../server/authStore.ts';
import { blogRedirect, renderPage, resolvePage, robotsTxt, sitemapXml } from '../server/pageMeta.ts';
import { pageBody } from '../server/pageBody.ts';
import { articleHtml, blogPath, blogSlug, blogSlugOf, readingMinutes } from '../src/utils/blog.ts';
import { buildSiteRoute, parseSiteRoute } from '../src/utils/siteRoutes.ts';

process.env.PG_URI = 'postgresql://unused/blog';
installFakePostgres();
const env = { SESSION_SECRET: 'blog-isolated-secret-longer-than-32-chars!', NODE_ENV: 'test' };
const uploads = [];
const deps = { externalize: store => externalizeImages(store, async key => { uploads.push(key); }, true), migrate: async () => {} };
let token = '';
async function request(path, method = 'GET', body) {
  const url = new URL(path, 'http://localhost');
  const req = new Request(url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const response = await runPostgresRequest(method, url.pathname, env, (store, requestEnv) => createApp(store, requestEnv).fetch(req.clone()), deps);
  return { status: response.status, body: await response.json() };
}
const seed = await PostgresStore.load(true);
createApp(seed, env);
const adminToken = createAuthStore(seed, env).createSessionToken([...seed.map('users').values()].find(user => user.role === 'admin'));
const product = [...seed.map('products').values()][0];
await seed.commit(); await seed.release();

// Addresses: Persian words, digits and marks.
assert.equal(blogSlug(' قیمت طلای ۱۸ عیار، چطور؟ '), 'قیمت-طلای-18-عیار-چطور');
assert.equal(blogSlug('نيم‌ست كلاسيک'), 'نیم-ست-کلاسیک');
assert.equal(blogSlug('../<b>'), 'b');
assert.equal(blogSlugOf(blogPath('قیمت-طلا')), 'قیمت-طلا');
assert.equal(blogSlugOf('/blog'), null);
assert.equal(blogSlugOf('/blog/%E0%A4%A'), null);

// Only the admin writes, and only the admin reads drafts.
const text = { title: 'قیمت طلا چطور حساب می‌شود؟', summary: 'جواب کوتاه.', body: '## وزن\nمتن <script>alert(1)</script>\n## اجرت\n- یک\n- دو\n## مالیات\n[گوگل](https://google.com) و [فروشگاه](/shop)', coverImage: `data:image/jpeg;base64,${Buffer.from('photo').toString('base64')}`, faq: [{ question: 'چرا؟', answer: 'چون.' }, { question: '', answer: '' }], productIds: [product.id, product.id, 7] };
for (const [path, method] of [['/api/admin/blog', 'GET'], ['/api/admin/blog', 'POST'], ['/api/admin/blog/x', 'PUT'], ['/api/admin/blog/x', 'DELETE']]) {
  assert.equal((await request(path, method, method === 'GET' ? undefined : text)).status, 401, `${method} ${path} is for the admin`);
}
token = adminToken;
assert.equal((await request('/api/admin/blog', 'POST', { title: '' })).status, 400);
for (const missing of ['summary', 'body', 'coverImage']) assert.equal((await request('/api/admin/blog', 'POST', { ...text, [missing]: '', status: 'published' })).status, 400, `Publishing needs ${missing}`);
assert.equal((await request('/api/admin/blog', 'POST', { ...text, coverImage: 'javascript:alert(1)' })).status, 400);
assert.equal((await request('/api/admin/blog', 'POST', { ...text, body: 'x'.repeat(40001) })).status, 400, 'A long text is refused, never cut');
assert.equal((await request('/api/admin/blog', 'POST', { ...text, faq: [{ question: 'بی‌جواب' }] })).status, 400);
assert.deepEqual((await request('/api/admin/blog')).body, [], 'Refused articles are not stored');

const draft = (await request('/api/admin/blog', 'POST', text)).body;
assert.equal(draft.status, 'draft');
assert.equal(draft.publishedAt, undefined);
assert.match(draft.coverImage, /^\/media\/products\/[a-f0-9]{64}$/, 'The photo moves to storage');
assert.equal(uploads.length, 1);
assert.deepEqual(draft.productIds, [product.id]);
assert.equal(draft.faq.length, 1);
token = '';
assert.deepEqual((await request('/api/blog')).body, []);
assert.deepEqual((await request('/api/blog?full=1')).body, []);
assert.equal((await request(blogPath(draft.slug).replace('/blog', '/api/blog'))).status, 404, 'A draft is not readable');

// Publish; then a new address keeps the old one working, and the date stays.
token = adminToken;
const live = (await request(`/api/admin/blog/${draft.id}`, 'PUT', { ...draft, status: 'published' })).body;
assert.ok(live.publishedAt);
const moved = (await request(`/api/admin/blog/${draft.id}`, 'PUT', { ...live, slug: 'Gold Price' })).body;
assert.equal(moved.slug, 'gold-price');
assert.deepEqual(moved.oldSlugs, [draft.slug]);
assert.equal(moved.publishedAt, live.publishedAt);
assert.equal((await request('/api/admin/blog', 'POST', { title: 'gold price' })).status, 400, 'Addresses stay unique');
const second = (await request('/api/admin/blog', 'POST', { ...text, title: 'مقالهٔ دوم', coverImage: draft.coverImage, status: 'published' })).body;
token = '';
const cards = (await request('/api/blog')).body;
assert.deepEqual(cards.map(card => card.slug), [second.slug, 'gold-price'], 'Newest first');
assert.equal(cards[0].body, undefined);
const opened = (await request(`/api/blog/${encodeURIComponent(draft.slug)}`)).body;
assert.equal(opened.post.id, draft.id);
assert.deepEqual(opened.more.map(card => card.slug), [second.slug]);
assert.ok(requestBuckets('/api/blog/x').includes('posts') && !requestBuckets('/api/products').includes('posts'));

// What search engines get.
const posts = (await request('/api/blog?full=1')).body;
const meta = resolvePage('/blog/gold-price', [], posts);
assert.equal(meta.status, 200);
assert.equal(meta.type, 'article');
assert.equal(meta.title, `${text.title} | INANA GOLD`);
assert.equal(meta.jsonLd['@type'], 'BlogPosting');
assert.equal(resolvePage('/blog/none', [], posts).status, 404);
assert.equal(resolvePage('/blog/none', [], null).status, 200, 'No false 404 while the database is away');
assert.equal(resolvePage('/blog', [], []).noindex, true);
assert.equal(resolvePage('/blog', [], posts).noindex, false);
assert.equal(blogRedirect(blogPath(draft.slug), posts), '/blog/gold-price');
assert.equal(blogRedirect('/blog/gold-price', posts), null);
assert.match(sitemapXml([], posts), /\/blog<\/loc>[\s\S]*\/blog\/gold-price<\/loc><lastmod>/);
assert.doesNotMatch(sitemapXml([], []), /\/blog/);
assert.match(robotsTxt(), /Allow: \/api\/blog/);
const body = pageBody('/blog/gold-price', { products: [product], posts });
assert.match(body, /محصولات مرتبط/); assert.match(body, /مطالب دیگر/);
assert.ok(body.includes(articleHtml(posts.find(post => post.slug === 'gold-price'))), 'Server and app show the same article');
assert.equal((body.match(/<h1/g) || []).length, 1);
assert.match(pageBody('/blog', { products: [], posts }), /gold-price/);
assert.match(renderPage('<html><head><title>x</title></head><body><div id="root"></div></body></html>', meta, '', body), /rel="canonical" href="https:\/\/inanagold\.ir\/blog\/gold-price"/);

// Article text: escaped, with a table of contents; only outside links open a new tab.
const html = articleHtml(opened.post);
assert.doesNotMatch(html, /<script>/);
assert.equal((html.match(/id="section-\d"/g) || []).length, 3);
assert.match(html, /href="#section-3"/);
assert.match(html, /google\.com" target="_blank" rel="noopener noreferrer"/);
assert.match(html, /<a href="\/shop">/);
assert.doesNotMatch(articleHtml({ ...opened.post, body: '## یک\nمتن' }), /در این مطلب/);
assert.equal(readingMinutes({ body: 'کلمه '.repeat(900), summary: '', faq: [] }), 5);

// Addresses inside the app, also when a product is opened from an article.
for (const address of ['/blog', blogPath(draft.slug), '/product/p1?page=blog&article=gold-price']) assert.equal(buildSiteRoute(parseSiteRoute(...address.split('?'))), address);
assert.equal(parseSiteRoute('/product/p1', 'page=blog&article=gold-price').articleSlug, 'gold-price');

token = adminToken;
assert.equal((await request(`/api/admin/blog/${draft.id}`, 'DELETE')).status, 200);
assert.equal((await request(`/api/admin/blog/${draft.id}`, 'DELETE')).status, 404);
token = '';
assert.equal((await request('/api/blog/gold-price')).status, 404);
console.log('PASS: articles are written by the admin only, drafts stay private, old addresses keep working, and pages carry the article.');
