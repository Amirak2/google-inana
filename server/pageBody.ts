import { CATEGORY_PAGES, categoryPageByName, categoryPageByPath, categoryPagePath, type CategoryPage } from '../src/data/categoryPages';
import type { CollectionInfo, Product } from '../src/types';
import { DEFAULT_CATALOG_FILTERS, filterCatalogProducts } from '../src/utils/catalogFilters';
import { formatToman, formatWeight } from '../src/utils/persianFormatter';
import { sizedImage } from '../src/utils/productImages';
import { productAvailability } from '../src/utils/productVariants';
import { parseRichText, spansToHtml } from '../src/utils/richText';
import { productPath } from '../src/utils/siteRoutes';
import { articleHtml, blogCard, blogCardsHtml, blogHeadingHtml, blogSlugOf, type BlogPost } from '../src/utils/blog';

// The words, prices and links of a page, sent inside the page itself. Search engines read them at
// once, and a visitor on a slow phone sees them until the app is ready and draws the full page.
// It says the same things as the app; nothing here is only for search engines.

const esc = (text: unknown) => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// The catalog the API returns carries today's price of each product.
const price = (product: Product & { calculatedPrice?: number }) => (Number(product.calculatedPrice) > 0 ? formatToman(product.calculatedPrice) : '');

/** What the shop shows for a category, in the shop's own order: newest first, sold-out pieces last. */
export function shownProducts(products: Product[], category: string | null = null): Product[] {
  const soldOut = (product: Product) => Number(productAvailability(product) <= 0);
  return filterCatalogProducts(products, { ...DEFAULT_CATALOG_FILTERS, selectedCategory: category })
    .sort((a, b) => soldOut(a) - soldOut(b) || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

const categoryLinks = (products: Product[] | null) => {
  const pages = CATEGORY_PAGES.filter(page => !products || products.some(product => product.category === page.category));
  return `<nav aria-label="دسته‌ها" class="my-6 flex flex-wrap justify-center gap-2">${[`<a href="/shop" class="px-4 py-2 rounded-xl border border-[#D4AF37]/20 text-slate-300">همهٔ محصولات</a>`,
    ...pages.map(page => `<a href="${categoryPagePath(page)}" class="px-4 py-2 rounded-xl border border-[#D4AF37]/20 text-slate-300">${esc(page.heading)}</a>`)].join('')}</nav>`;
};

const cards = (products: Product[]) => `<ul data-start-content class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-6">${products.map((product, index) => `<li class="luxury-glass-card rounded-2xl overflow-hidden border border-[#D4AF37]/15"><a href="${esc(productPath(product.id))}">${
  product.images?.[0] ? `<img src="${esc(sizedImage(product.images[0], 480))}" alt="${esc(product.title)}"${index === 0 ? ' fetchpriority="high"' : index < 4 ? '' : ' loading="lazy"'} decoding="async" referrerpolicy="no-referrer" class="aspect-square sm:aspect-[4/5] w-full object-cover object-center" />` : ''
}<span class="block p-2.5 sm:p-5"><span class="block text-xs sm:text-base font-bold text-white">${esc(product.title)}</span><span class="block mt-2 text-[#D4AF37] font-bold">${esc(price(product))}</span></span></a></li>`).join('')}</ul>`;

const heading = (text: string, intro: string) => `<h1 class="text-center text-xl sm:text-4xl font-extrabold gold-gradient-text">${esc(text)}</h1><p class="mx-auto mt-2 mb-6 max-w-2xl text-center text-slate-300 text-xs sm:text-sm leading-relaxed">${esc(intro)}</p>`;
const shell = (content: string) => `<main class="min-h-screen pt-32 pb-24 px-3 sm:px-6 lg:px-8"><div class="max-w-7xl mx-auto">${content}</div></main>`;

function productBody(product: Product): string {
  const category = categoryPageByName(product.category);
  const features = (product.features || []).filter(line => line.trim());
  const tags = { title: 'h2', subtitle: 'h3', bullet: 'li', text: 'p' } as const;
  const description = parseRichText(product.description)
    .map(line => `<${tags[line.type]}>${spansToHtml(line.spans)}</${tags[line.type]}>`).join('').replace(/(?:<li>.*?<\/li>)+/g, list => `<ul>${list}</ul>`);
  return shell(`<nav aria-label="مسیر صفحه" class="mb-4 text-xs text-slate-300"><a href="/">خانه</a> / <a href="/shop">فروشگاه</a>${category ? ` / <a href="${categoryPagePath(category)}">${esc(category.heading)}</a>` : ''}</nav>
<div data-start-content class="grid md:grid-cols-2 gap-6">${product.images?.[0] ? `<img src="${esc(sizedImage(product.images[0], 960))}" alt="${esc(product.title)}" fetchpriority="high" referrerpolicy="no-referrer" class="w-full rounded-2xl object-contain" />` : ''}
<div><h1 class="text-lg font-extrabold text-white leading-7">${esc(product.title)}</h1>
<p class="mt-2 mb-4 font-bold text-[#D4AF37]">${esc([price(product), productAvailability(product) > 0 ? 'موجود' : 'ناموجود'].filter(Boolean).join(' · '))}</p>
${product.pricingMode !== 'fixed' && product.weight > 0 ? `<p class="mb-4 text-slate-300">وزن: ${esc(formatWeight(product.weight))}</p>` : ''}
${features.length ? `<h2 class="font-bold text-white">ویژگی‌ها و مزایا:</h2><ul class="mb-4 text-slate-300">${features.map(line => `<li>${esc(line)}</li>`).join('')}</ul>` : ''}
<div class="inana-rich text-sm text-slate-300">${description}</div></div></div>`);
}

export interface BodyData { products: Product[] | null; collections?: CollectionInfo[]; posts?: BlogPost[] | null }

/** The content of a page for the app's container, or '' for pages that have none prepared. */
export function pageBody(path: string, { products, collections = [], posts }: BodyData): string {
  if (path === '/') {
    return shell(`<h1 dir="ltr" class="text-center font-serif-brand text-[clamp(26px,7vw,52px)] font-bold uppercase leading-none tracking-[0.22em] gold-gradient-text">INANA GOLD</h1>
<p class="mt-4 mb-6 text-center text-base font-medium text-[#F5E8C7]">گالری اینانا برای زنان توانا</p>${categoryLinks(products)}${
      collections.length ? `<h2 class="text-lg font-extrabold text-white">کالکشن‌ها</h2><ul class="text-slate-300">${collections.map(item => `<li><a href="/shop?collection=${encodeURIComponent(item.name)}">${esc(item.titleFa)}</a>${item.subtitleFa ? `؛ ${esc(item.subtitleFa)}` : ''}</li>`).join('')}</ul>` : ''}`);
  }
  if (path === '/shop') {
    return shell(heading('ویترین زیورآلات اینانا', 'مجموعه‌ای از زیورآلات طلا با قیمت روز و مرواریدهای منتخب با قیمت ثابت.') + cards(shownProducts(products || [])) + categoryLinks(products));
  }
  if (path === '/blog') return posts?.length ? shell(blogHeadingHtml + blogCardsHtml(posts.map(blogCard))) : '';
  const slug = blogSlugOf(path);
  if (slug) {
    const post = posts?.find(item => item.slug === slug);
    if (!post) return '';
    const related = post.productIds.map(id => products?.find(product => product.id === id)).filter((product): product is Product => Boolean(product));
    const more = (posts || []).filter(other => other.id !== post.id).slice(0, 3);
    const title = (text: string) => `<h2 class="mt-12 mb-4 text-lg sm:text-xl font-extrabold text-white">${text}</h2>`;
    return shell(articleHtml(post) + (related.length ? title('محصولات مرتبط') + cards(related) : '') + (more.length ? title('مطالب دیگر') + blogCardsHtml(more.map(blogCard), 'h3') : ''));
  }
  const category: CategoryPage | undefined = categoryPageByPath(path);
  if (category) return shell(heading(category.heading, category.intro) + cards(shownProducts(products || [], category.category)) + categoryLinks(products));
  const product = path.startsWith('/product/') && products?.find(item => productPath(item.id) === path);
  return product ? productBody(product) : '';
}
