import express from 'express';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createApp } from './server';
import type { Store } from './server/storage';
import { PostgresStore, PostgresConflictError } from './server/postgresStorage';
import { getMediaObject, putMediaObject } from './server/objectStorage';
import { imageWidth, optimizeImage } from './server/imageOptimizer';
import { configureTrustedProxy, normalizeClientIp } from './server/clientIp';
import { runPostgresRequest } from './server/postgresRequest';
import { securityHeaders } from './server/securityHeaders';
import { blogRedirect, categoryRedirect, renderPage, resolvePage, robotsTxt, sitemapXml, startTags } from './server/pageMeta';
import { pageBody } from './server/pageBody';
import { buildSiteRoute, parseSiteRoute } from './src/utils/siteRoutes';
import { compressResponses } from './server/compression';
import type { StartData } from './src/utils/startData';
import type { BlogPost } from './src/utils/blog';
import { startGoldScheduler } from './server/goldScheduler';
import { startSmsScheduler } from './server/smsOutbox';
import { PEARL_PRODUCTS, PEARL_GOLD_PRODUCTS, LETTER_PRODUCTS, SEA_PRODUCTS, UNCOLLECTED_GOLD_PRODUCTS, BULLION_PRODUCTS, GUIDING_STAR_PHOTOS } from './src/data/seedData';

const app = express();
app.disable('x-powered-by');
app.use(securityHeaders);
app.use(compressResponses());
configureTrustedProxy(app, process.env.TRUSTED_PROXY_CIDRS);
// One address for the site: www goes to the bare domain, so search engines see no duplicate.
app.use((req, res, next) => {
  if (req.hostname?.startsWith('www.') && ['GET', 'HEAD'].includes(req.method)) {
    res.redirect(301, `https://${req.hostname.slice(4)}${req.originalUrl}`);
    return;
  }
  next();
});
app.use(express.raw({ type: '*/*', limit: '4mb' }));
const previewFormat = (value: unknown) => (value === 'jpg' ? 'jpeg' as const : undefined);

async function handleRequest(req: express.Request, res: express.Response): Promise<void> {
  const mutatingMethod = !['GET', 'HEAD'].includes(req.method);
  let store: PostgresStore | null = null;
  try {
    const origin = `${req.protocol}://${req.get('host')}`;
    if (mutatingMethod && req.get('origin') && req.get('origin') !== origin) {
      res.status(403).json({ error: 'مبدأ درخواست معتبر نیست.' });
      return;
    }

    if (req.path.startsWith('/api/receipts/') || req.path.startsWith('/media/products/')) {
      store = await PostgresStore.load(false);
      const siteApp = createApp(store as unknown as Store, { ...process.env, NODE_ENV: 'production' });
      const id = req.path.split('/').pop()!;
      const media = store.get<any>('media', id);
      if (!media) { res.sendStatus(404); return; }
      if (!media.public) {
        const cookieToken = req.get('cookie')?.split(';').map((item) => item.trim()).find((item) => item.startsWith('token='))?.slice(6);
        const token = req.get('authorization')?.replace(/^Bearer /, '') || (cookieToken ? decodeURIComponent(cookieToken) : '');
        const user = siteApp.authenticate(token);
        if (!user || (user.role !== 'admin' && user.uid !== media.owner)) { res.sendStatus(403); return; }
      }
      const data = media.objectKey
        ? await getMediaObject(media.objectKey)
        : Buffer.from(media.data, 'base64');
      if (!data) { res.sendStatus(404); return; }
      const image = media.public
        ? await optimizeImage(id, data, media.contentType, req.get('accept'), imageWidth(req.query.w), previewFormat(req.query.f))
        : { data, contentType: media.contentType };
      res.set('Content-Type', image.contentType);
      res.set('Cache-Control', media.public ? 'public, max-age=604800' : 'private, no-store');
      if (media.public) res.set('Vary', 'Accept');
      res.set('X-Content-Type-Options', 'nosniff');
      res.send(image.data);
      return;
    }

    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) value.forEach((item) => headers.append(key, item));
      else if (value !== undefined) headers.set(key, value);
    }
    const request = new Request(`${origin}${req.originalUrl}`, {
      method: req.method,
      headers,
      body: mutatingMethod && req.body?.length ? req.body : undefined,
      duplex: mutatingMethod ? 'half' : undefined,
    } as RequestInit & { duplex?: 'half' });
    const clientIp = normalizeClientIp(req.ip || req.socket.remoteAddress);
    const response = await runPostgresRequest(req.method, req.path, { ...process.env, NODE_ENV: 'production' },
      (snapshot, requestEnv) => createApp(snapshot, requestEnv).fetch(request.clone(), { clientIp }));
    const body = Buffer.from(await response.arrayBuffer());
    response.headers.forEach((value, key) => res.set(key, value));
    res.status(response.status).send(body);
  } catch (error) {
    console.error('Request failed', error);
    const conflict = error instanceof PostgresConflictError;
    if (conflict) res.set('Retry-After', '2');
    res.status(conflict ? 409 : 503).json({ error: conflict ? error.message : 'ذخیره یا دریافت اطلاعات انجام نشد. لطفاً دوباره تلاش کنید.' });
  } finally {
    await store?.release();
  }
}

// Search engines may read the public data to draw pages, but must not list it as a page.
app.use('/api', (_req, res, next) => { res.set('X-Robots-Tag', 'noindex'); next(); });
app.all(['/api/*', '/media/*'], (req, res) => { void handleRequest(req, res); });

// Preserve existing product URLs while serving their bytes from the private bucket.
const productMediaPaths = new Set([...PEARL_PRODUCTS, ...PEARL_GOLD_PRODUCTS, ...LETTER_PRODUCTS, ...SEA_PRODUCTS, ...UNCOLLECTED_GOLD_PRODUCTS, ...BULLION_PRODUCTS].flatMap(product => product.images).concat(GUIDING_STAR_PHOTOS)
  .filter(url => /^\/products\/(pearls|letters|sea|catalog)\/[\w.-]+$/.test(url)));
app.get(['/products/pearls/:filename', '/products/letters/:filename', '/products/sea/:filename', '/products/catalog/:filename'], async (req, res) => {
  if (!productMediaPaths.has(req.path)) {
    res.sendStatus(404); return;
  }
  try {
    let data = await getMediaObject(req.path.slice(1));
    // Stage this catalog addition into the existing private bucket on first access.
    // Subsequent requests and deployments keep using the stored object.
    if (!data && /^(?:(a3blcwh|a4|ashki-20261024|avizorange|meshkikhelal|medusa-20261024|deforange|p9-20261024|defmeshki)-[123]|avizheart-[234]|p9-model-20261027|setare-rahnama-20261116-[1-7]|zioto-kids-(?:gold|silver)-[a-z-]+|zioto-(?:gold|plus|silver|granules|ziboko)-[a-z0-9-]+|tokeniko-(?:gold|silver|granules)-[a-z0-9-]+)\.jpeg$/.test(req.params.filename)) {
      const staged = await readFile(path.join(currentDir, 'product-media', 'pearls', req.params.filename));
      await putMediaObject(req.path.slice(1), staged, 'image/jpeg');
      data = await getMediaObject(req.path.slice(1));
      if (!data?.equals(staged)) throw new Error('Product photo upload verification failed');
    }
    if (!data) { res.sendStatus(404); return; }
    const contentType = req.params.filename.endsWith('.webp') ? 'image/webp' : req.params.filename.endsWith('.jpeg') ? 'image/jpeg' : 'image/png';
    const image = await optimizeImage(req.path, data, contentType, req.get('accept'), imageWidth(req.query.w), previewFormat(req.query.f));
    res.set('Content-Type', image.contentType);
    res.set('Cache-Control', 'public, max-age=604800');
    res.set('Vary', 'Accept');
    res.set('X-Content-Type-Options', 'nosniff');
    res.send(image.data);
  } catch {
    res.sendStatus(503);
  }
});

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const clientDir = path.join(currentDir, 'client');

async function publicApi(apiPath: string, query = ''): Promise<any> {
  const request = new Request(`http://internal${apiPath}${query}`);
  const response = await runPostgresRequest('GET', apiPath, { ...process.env, NODE_ENV: 'production' },
    (snapshot, requestEnv) => createApp(snapshot, requestEnv).fetch(request.clone(), { clientIp: 'internal' }));
  if (!response.ok) throw new Error(`${apiPath} unavailable`);
  return response.json();
}

// Collections and settings written into every page. A page never waits for them: it gets the
// last copy, and a copy older than a minute is renewed in the background. The app then checks again itself.
let startCache: { at: number; data: StartData } | null = null;
let startRefresh: Promise<void> | null = null;
function startData(): StartData | null {
  if (!startRefresh && (!startCache || Date.now() - startCache.at > 60_000)) {
    startRefresh = Promise.all([publicApi('/api/collections'), publicApi('/api/settings')])
      .then(([collections, settings]) => { startCache = { at: Date.now(), data: { collections, settings } }; })
      .catch(error => console.error('Start data for pages failed', error))
      .finally(() => { startRefresh = null; });
  }
  return startCache?.data || null;
}

// Published articles, kept like the catalog: a copy for a minute, and the last one if the database is away.
let blogCache: { at: number; posts: BlogPost[] } | null = null;
let blogRefresh: Promise<BlogPost[] | null> | null = null;
async function publicPosts(maxAge = 60_000): Promise<BlogPost[] | null> {
  if (blogCache && Date.now() - blogCache.at < maxAge) return blogCache.posts;
  blogRefresh ??= publicApi('/api/blog', '?full=1')
    .then(posts => { blogCache = { at: Date.now(), posts }; return blogCache.posts; })
    .catch(error => { console.error('Articles for pages failed', error); return blogCache?.posts || null; })
    .finally(() => { blogRefresh = null; });
  return blogRefresh;
}

// The public catalog as the API returns it (with today's prices), kept for a minute so
// page views, previews and the sitemap do not each read the database. Pages take a copy up to ten
// minutes old at once while a fresh one is fetched behind them; the app then loads live prices itself.
let catalogCache: { at: number; products: any[] } | null = null;
let catalogRefresh: Promise<any[] | null> | null = null;
async function publicCatalog(mayBeOlder = false): Promise<any[] | null> {
  const age = catalogCache ? Date.now() - catalogCache.at : Infinity;
  if (catalogCache && age < 60_000) return catalogCache.products;
  catalogRefresh ??= readCatalog().finally(() => { catalogRefresh = null; });
  return mayBeOlder && catalogCache && age < 600_000 ? catalogCache.products : catalogRefresh;
}
async function readCatalog(): Promise<any[] | null> {
  try {
    const body = await publicApi('/api/products');
    const products = Array.isArray(body) ? body : body.products;
    if (!Array.isArray(products)) throw new Error('Catalog unavailable');
    catalogCache = { at: Date.now(), products };
    return products;
  } catch (error) {
    console.error('Catalog for page previews failed', error);
    return catalogCache?.products || null;
  }
}

app.get('/robots.txt', (_req, res) => { res.type('text/plain').set('Cache-Control', 'public, max-age=3600').send(robotsTxt()); });
app.get('/sitemap.xml', async (_req, res) => {
  const [products, posts] = await Promise.all([publicCatalog(), publicPosts()]);
  if (!products || !posts) { res.sendStatus(503); return; }
  res.type('application/xml').set('Cache-Control', 'public, max-age=3600').send(sitemapXml(products, posts));
});

// Built files carry a fingerprint in their names, so a browser may keep them for good.
app.use('/assets', express.static(path.join(clientDir, 'assets'), { maxAge: '1y', immutable: true, index: false }));
app.use(express.static(clientDir, { maxAge: '1d', index: false }));
// Missing files answer 404 instead of the app shell.
app.get(/^(?!\/product\/).*\.[a-z0-9]{2,5}$/i, (_req, res) => { res.sendStatus(404); });

// Every page address gets the app shell with its own title, description and picture,
// which is what link previews and search engines read. Unknown addresses answer 404.
let pageTemplate: string | null = null;
app.get('*', async (req, res) => {
  try {
    pageTemplate ??= await readFile(path.join(clientDir, 'index.html'), 'utf8');
    const address = new URL(req.originalUrl, 'http://internal');
    const moved = categoryRedirect(req.path, address.searchParams);
    if (moved) { res.redirect(301, moved); return; }
    const pagePath = req.path.replace(/\/+$/, '') || '/';
    const inBlog = /^\/blog(\/|$)/.test(pagePath);
    const needsCatalog = /^\/(shop|product|blog)\/|^\/shop$/.test(pagePath);
    // The home page never waits for the catalog; it takes the copy at hand.
    if (pagePath === '/') void publicCatalog();
    let products = needsCatalog ? await publicCatalog(true) : catalogCache?.products || null;
    // Only the blog waits for the articles; other pages just need to know whether there are any.
    if (!inBlog) void publicPosts();
    let posts = inBlog ? await publicPosts() : blogCache?.posts || null;
    let meta = resolvePage(pagePath, products, posts);
    // An article published a moment ago may be missing from the copy.
    if (meta.status === 404 && inBlog) {
      posts = await publicPosts(5_000);
      meta = resolvePage(pagePath, products, posts);
    }
    const movedArticle = blogRedirect(pagePath, posts);
    if (movedArticle) { res.redirect(301, movedArticle); return; }
    // A product added a moment ago may be missing from an older copy.
    if (meta.status === 404 && pagePath.startsWith('/product/')) {
      products = await publicCatalog();
      meta = resolvePage(pagePath, products);
    }
    const start: StartData = { ...startData(), hasArticles: Boolean(posts?.length) };
    // The prepared list is the whole category, so a filtered address starts without it.
    const filtered = pagePath.startsWith('/shop') && buildSiteRoute(parseSiteRoute(pagePath, address.search)) !== pagePath;
    const body = meta.status === 200 && !filtered ? pageBody(pagePath, { products, collections: start.collections, posts }) : '';
    res.status(meta.status).type('text/html').set('Cache-Control', 'no-cache').send(renderPage(pageTemplate, meta, startTags(pagePath, start, products || []), body));
  } catch (error) {
    console.error('Page render failed', error);
    res.sendFile(path.join(clientDir, 'index.html'));
  }
});

const port = Number(process.env.PORT || 3000);
app.listen(port, '0.0.0.0', () => console.log(`INANA GOLD listening on port ${port}`));
startData();
void publicCatalog();
void publicPosts();
startGoldScheduler(process.env);
startSmsScheduler(process.env);
