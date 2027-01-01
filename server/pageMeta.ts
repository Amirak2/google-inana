import { PAGE_PATHS, productPath } from '../src/utils/siteRoutes';
import { plainDescription } from '../src/utils/richText';
import { collectionCover } from '../src/utils/collectionCover';
import { coverImageSource } from '../src/utils/productImages';
import { START_DATA_ID, type StartData } from '../src/utils/startData';
import type { Product } from '../src/types';
import { CATEGORY_PAGES, categoryPageByName, categoryPageByPath, categoryPagePath } from '../src/data/categoryPages';
import { shownProducts } from './pageBody';
import { postAt } from './blog';
import { BLOG_HEADING, blogPath, blogSlugOf, type BlogPost } from '../src/utils/blog';

// Link previews (Instagram, Telegram, WhatsApp) and search engines read the HTML the
// server sends and never run the app, so each page's title, description and picture
// are written into the HTML shell here.

export const SITE_ORIGIN = 'https://inanagold.ir';
const BRAND = 'INANA GOLD';

export interface PageMeta {
  status: 200 | 404;
  title: string;
  description: string;
  image: string;
  path: string;
  type: 'website' | 'product' | 'article';
  noindex?: boolean;
  jsonLd?: Record<string, unknown>;
  /** The way from the home page to this page, for search results. */
  trail?: { name: string; path: string }[];
}

interface CatalogProduct {
  id: string; title: string; description?: string; images?: string[]; sku?: string; category?: string;
  calculatedPrice?: number; stock?: number; availableStock?: number; createdAt?: string; updatedAt?: string;
}

const HOME_DESCRIPTION = 'خرید آنلاین زیورآلات و طلای ۱۸ عیار از INANA GOLD با محاسبه لحظه‌ای قیمت طلا و طراحی مدرن و اصیل ایرانی.';
// Same wording the app sets in the browser (src/App.tsx).
const PAGES: Record<string, { title: string; description: string; noindex?: boolean }> = {
  home: { title: `${BRAND} | زیورآلات و طلای لوکس ۱۸ عیار`, description: HOME_DESCRIPTION },
  shop: { title: `ویترین زیورآلات | ${BRAND}`, description: 'ویترین زیورآلات طلای ۱۸ عیار و مروارید اینانا گلد با قیمت روز طلا و امکان خرید آنلاین.' },
  'gold-price': { title: `نرخ طلا | ${BRAND}`, description: 'نرخ لحظه‌ای طلای ۱۸ عیار و محاسبه قیمت زیورآلات اینانا گلد بر اساس قیمت روز.' },
  collections: { title: `کالکشن‌ها | ${BRAND}`, description: 'کالکشن‌های اینانا گلد: مروارید، ترکیب مروارید و طلا، دریا و حروف اختصاصی طلای ۱۸ عیار.' },
  about: { title: `درباره اینانا | ${BRAND}`, description: 'درباره اینانا در گالری اینانا گلد، زیورآلات طلای ۱۸ عیار و مروارید.' },
  contact: { title: `تماس با اینانا | ${BRAND}`, description: 'تماس با اینانا در گالری اینانا گلد، زیورآلات طلای ۱۸ عیار و مروارید.' },
  blog: { title: `بلاگ طلا و مروارید | ${BRAND}`, description: 'راهنمای خرید و نگهداری طلا و مروارید در بلاگ اینانا گلد.' },
  favorites: { title: `علاقه‌مندی‌ها | ${BRAND}`, description: HOME_DESCRIPTION, noindex: true },
  admin: { title: `مدیریت | ${BRAND}`, description: HOME_DESCRIPTION, noindex: true },
  partner: { title: `ماشین حساب همکاران | ${BRAND}`, description: HOME_DESCRIPTION, noindex: true },
};
// Who runs the site, as written on its contact section and footer.
const SHOP_LD = {
  '@context': 'https://schema.org', '@type': 'OnlineStore', '@id': `${SITE_ORIGIN}/#store`, name: 'اینانا گلد', alternateName: BRAND, url: `${SITE_ORIGIN}/`,
  logo: `${SITE_ORIGIN}/icon-512.png`, image: `${SITE_ORIGIN}/logo.jpg`, telephone: '+989909622895',
  sameAs: ['https://instagram.com/inanagold', 'https://t.me/Inana_gold'],
};
const DEFAULT_IMAGE = `${SITE_ORIGIN}/logo.jpg`;

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const oneLine = (text = '', max = 200) => {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
};

// Preview crawlers want an absolute JPEG; the site's own photos are converted on request.
export function previewImage(src?: string): string {
  if (!src) return DEFAULT_IMAGE;
  if (/^https?:\/\//.test(src)) return src;
  return `${SITE_ORIGIN}${src}${src.includes('?') ? '&' : '?'}w=960&f=jpg`;
}

function productMeta(product: CatalogProduct, path: string): PageMeta {
  const description = oneLine(plainDescription(product.description)) || `${product.title} از گالری اینانا گلد.`;
  const images = (product.images || []).slice(0, 4).map(previewImage);
  const inStock = (product.availableStock ?? product.stock ?? 0) > 0;
  const url = `${SITE_ORIGIN}${path}`;
  const category = categoryPageByName(product.category);
  return {
    trail: [{ name: 'فروشگاه', path: '/shop' }, ...(category ? [{ name: category.heading, path: categoryPagePath(category) }] : []), { name: product.title, path }],
    status: 200, type: 'product', path, title: `${product.title} | ${BRAND}`, description, image: images[0] || DEFAULT_IMAGE,
    jsonLd: {
      '@context': 'https://schema.org', '@type': 'Product', name: product.title, description, image: images, url,
      ...(product.sku ? { sku: product.sku } : {}), ...(product.category ? { category: product.category } : {}),
      brand: { '@type': 'Brand', name: BRAND },
      // Prices are stored in toman; search engines expect the official currency, the rial.
      ...(product.calculatedPrice && product.calculatedPrice > 0 ? { offers: {
        '@type': 'Offer', url, priceCurrency: 'IRR', price: product.calculatedPrice * 10,
        availability: `https://schema.org/${inStock ? 'InStock' : 'OutOfStock'}`,
      } } : {}),
    },
  };
}

function articleMeta(post: BlogPost): PageMeta {
  const path = blogPath(post.slug), image = previewImage(post.coverImage);
  const description = oneLine(post.seoDescription || post.summary);
  const publisher = { '@type': 'Organization', name: BRAND, url: `${SITE_ORIGIN}/`, logo: `${SITE_ORIGIN}/icon-512.png` };
  return {
    status: 200, type: 'article', path, title: `${post.seoTitle || post.title} | ${BRAND}`, description, image,
    trail: [{ name: 'بلاگ', path: '/blog' }, { name: post.title, path }],
    jsonLd: {
      '@context': 'https://schema.org', '@type': 'BlogPosting', headline: post.title, description, image: [image], inLanguage: 'fa-IR',
      mainEntityOfPage: SITE_ORIGIN + path, datePublished: post.publishedAt, dateModified: post.updatedAt, author: publisher, publisher,
    },
  };
}

/** Decides what a requested address is: a known page, a product, an article, or nothing (404). */
export function resolvePage(pathname: string, products: CatalogProduct[] | null, posts: BlogPost[] | null = null): PageMeta {
  const path = pathname.replace(/\/+$/, '') || '/';
  const missing: PageMeta = { status: 404, type: 'website', path, title: `صفحه پیدا نشد | ${BRAND}`, description: HOME_DESCRIPTION, image: DEFAULT_IMAGE, noindex: true };
  const tab = Object.keys(PAGE_PATHS).find(key => PAGE_PATHS[key] === path);
  // An empty blog stays open to visitors, but is not offered to search engines.
  if (tab === 'blog') return { status: 200, type: 'website', path, image: DEFAULT_IMAGE, ...PAGES.blog, noindex: posts?.length === 0, trail: [{ name: BLOG_HEADING, path }] };
  const slug = blogSlugOf(path);
  if (slug) {
    // If the articles could not be read, the page still opens with the general preview.
    if (!posts) return { status: 200, type: 'website', path, image: DEFAULT_IMAGE, ...PAGES.blog };
    const post = postAt(posts, slug);
    return post ? articleMeta(post) : missing;
  }
  if (tab) return { status: 200, type: 'website', path, image: DEFAULT_IMAGE, ...PAGES[tab], ...(tab === 'home' ? { jsonLd: SHOP_LD } : {}) };
  const category = categoryPageByPath(path);
  if (category) {
    const items = products ? shownProducts(products as Product[], category.category) : [];
    return {
      status: 200, type: 'website', path, title: `${category.title} | ${BRAND}`, description: category.description,
      image: items[0]?.images?.[0] ? previewImage(items[0].images[0]) : DEFAULT_IMAGE,
      // A category the shop has nothing in stays open to visitors, but is not offered to search engines.
      noindex: Boolean(products && !items.length),
      trail: [{ name: 'فروشگاه', path: '/shop' }, { name: category.heading, path }],
      jsonLd: items.length ? {
        '@context': 'https://schema.org', '@type': 'ItemList', name: category.heading,
        itemListElement: items.map((item, index) => ({ '@type': 'ListItem', position: index + 1, url: SITE_ORIGIN + productPath(item.id) })),
      } : undefined,
    };
  }
  if (!path.startsWith('/product/')) return missing;
  let id = '';
  try { id = decodeURIComponent(path.slice('/product/'.length)); } catch { return missing; }
  // If the catalog could not be read, the page still opens with the general preview.
  if (!products) return { status: 200, type: 'website', path, image: DEFAULT_IMAGE, ...PAGES.shop };
  const product = products.find(item => item.id === id);
  return product ? productMeta(product, productPath(product.id)) : missing;
}

/** The present address of an article asked for by an earlier one. */
export function blogRedirect(path: string, posts: BlogPost[] | null): string | null {
  const slug = blogSlugOf(path);
  const post = slug && posts ? postAt(posts, slug) : undefined;
  return post && post.slug !== slug ? blogPath(post.slug) : null;
}

/** The old filter address of a category that now has its own page, e.g. /shop?category=… → /shop/gold-bars. */
export function categoryRedirect(path: string, query: URLSearchParams): string | null {
  const page = path === '/shop' ? categoryPageByName(query.get('category')) : undefined;
  if (!page) return null;
  const rest = new URLSearchParams(query);
  rest.delete('category');
  return categoryPagePath(page) + (rest.size ? `?${rest}` : '');
}

const trailLd = (trail: NonNullable<PageMeta['trail']>) => ({
  '@context': 'https://schema.org', '@type': 'BreadcrumbList',
  itemListElement: [{ name: 'خانه', path: '/' }, ...trail].map((step, index) => ({ '@type': 'ListItem', position: index + 1, name: step.name, item: SITE_ORIGIN + step.path })),
});

/** Lets the browser start on the data and the first photo at once, instead of after the app has loaded. */
export function startTags(path: string, start: StartData, products: CatalogProduct[] = []): string {
  const first = path === '/' ? start.collections?.[0] : undefined;
  const cover = first && collectionCover(first, products as Product[]);
  const image = cover && coverImageSource(cover, true);
  return [
    image ? `<link rel="preload" as="image" href="${escapeHtml(image.src)}"${image.srcSet ? ` imagesrcset="${escapeHtml(image.srcSet)}" imagesizes="${escapeHtml(image.sizes)}"` : ''} fetchpriority="high" referrerpolicy="no-referrer" />` : '',
    '<link rel="preload" as="fetch" href="/api/products" crossorigin="anonymous" />',
    `<script type="application/json" id="${START_DATA_ID}">${JSON.stringify(start).replace(/</g, '\\u003c')}</script>`,
  ].filter(Boolean).join('\n    ');
}

/** Writes one page's preview information into the built HTML shell. */
export function renderPage(template: string, meta: PageMeta, head = '', body = ''): string {
  const url = `${SITE_ORIGIN}${meta.path}`;
  const replaceContent = (html: string, attribute: string, value: string) =>
    html.replace(new RegExp(`(<meta ${attribute} content=")[^"]*(")`), (_match, before, after) => `${before}${escapeHtml(value)}${after}`);
  let html = template.replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(meta.title)}</title>`);
  html = replaceContent(html, 'name="description"', meta.description);
  html = replaceContent(html, 'property="og:title"', meta.title);
  html = replaceContent(html, 'property="og:description"', meta.description);
  html = replaceContent(html, 'property="og:type"', meta.type);
  html = replaceContent(html, 'property="og:image"', meta.image);
  const extra = [
    `<meta property="og:url" content="${escapeHtml(url)}" />`,
    `<meta property="og:site_name" content="${BRAND}" />`,
    meta.noindex ? '<meta name="robots" content="noindex" />' : `<link rel="canonical" href="${escapeHtml(url)}" />`,
    // "<" is escaped so product text can never close the script element.
    ...[meta.jsonLd, meta.trail && trailLd(meta.trail)].map(data => (data ? `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>` : '')),
    head,
  ].filter(Boolean).join('\n    ');
  html = html.replace('</head>', () => `  ${extra}\n  </head>`);
  // The app replaces this content with the full page as soon as it starts.
  return body ? html.replace(/(<div id="root"[^>]*>)(<\/div>)/, (_match, open, close) => open + body + close) : html;
}

export function robotsTxt(): string {
  return ['User-agent: *', 'Allow: /', 'Disallow: /admin', 'Disallow: /partner', 'Disallow: /favorites', 'Disallow: /api/',
    // Google draws the shop from these; without them it sees pages with no products.
    'Allow: /api/products', 'Allow: /api/collections', 'Allow: /api/settings', 'Allow: /api/gold-price', 'Allow: /api/gold-history', 'Allow: /api/blog', '', `Sitemap: ${SITE_ORIGIN}/sitemap.xml`, ''].join('\n');
}

export function sitemapXml(products: CatalogProduct[], posts: BlogPost[] = []): string {
  const day = (iso?: string) => (iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toISOString().slice(0, 10) : '');
  const entry = (path: string, lastmod = '') => `  <url><loc>${escapeHtml(SITE_ORIGIN + path)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`;
  const pages = Object.keys(PAGE_PATHS).filter(tab => !PAGES[tab]?.noindex && (tab !== 'blog' || posts.length)).map(tab => entry(PAGE_PATHS[tab]));
  const categories = CATEGORY_PAGES.filter(page => products.some(product => product.category === page.category)).map(page => entry(categoryPagePath(page)));
  const articles = posts.map(post => entry(blogPath(post.slug), day(post.updatedAt)));
  const items = products.map(product => entry(productPath(product.id), day(product.updatedAt || product.createdAt)));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...pages, ...categories, ...articles, ...items].join('\n')}\n</urlset>\n`;
}
