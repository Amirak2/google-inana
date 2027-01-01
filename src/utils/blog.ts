import { toPersianDigits } from './persianFormatter';
import { sizedImage } from './productImages';
import { parseRichText, plainDescription, spansToHtml } from './richText';

export interface BlogPost {
  id: string;
  /** The last part of the article's address. */
  slug: string;
  /** Earlier addresses; they still lead to the article. */
  oldSlugs?: string[];
  title: string;
  /** The short answer at the top of the article. */
  summary: string;
  /** Same plain text with a few marks as product descriptions (see richText.ts). */
  body: string;
  coverImage: string;
  seoTitle: string;
  seoDescription: string;
  faq: { question: string; answer: string }[];
  productIds: string[];
  status: 'draft' | 'published';
  createdAt: string;
  updatedAt: string;
  publishedAt?: string;
}
/** What article cards need; the public list carries only this. */
export type BlogCard = Pick<BlogPost, 'slug' | 'title' | 'summary' | 'coverImage' | 'publishedAt'> & { readingMinutes: number };

export const MAX_ARTICLE_LENGTH = 40000;
export const BLOG_HEADING = 'بلاگ اینانا';
export const BLOG_INTRO = 'راهنمای خرید و نگهداری طلا و مروارید.';

/** Turns typed words into the last part of an address: «قیمت طلا ۱۸» → «قیمت-طلا-18». */
export const blogSlug = (text: unknown) => String(text ?? '').normalize('NFKC').toLowerCase()
  .replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
  .replace(/[\p{M}ـ]/gu, '').replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 80).replace(/^-+|-+$/g, '');

export const blogPath = (slug: string) => `/blog/${encodeURIComponent(slug)}`;

/** The article an address points to, or null for every other page. */
export function blogSlugOf(pathname: string): string | null {
  const match = /^\/blog\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  try { return decodeURIComponent(match[1]); } catch { return null; }
}

export const readingMinutes = (post: Pick<BlogPost, 'body' | 'summary' | 'faq'>) => {
  const words = [post.summary, plainDescription(post.body), ...post.faq.flatMap(item => [item.question, item.answer])].join(' ').split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
};
export const blogCard = (post: BlogPost): BlogCard => ({
  slug: post.slug, title: post.title, summary: post.summary, coverImage: post.coverImage, publishedAt: post.publishedAt, readingMinutes: readingMinutes(post),
});
export const newestFirst = (a: { publishedAt?: string }, b: { publishedAt?: string }) => Date.parse(b.publishedAt || '') - Date.parse(a.publishedAt || '');

// The HTML of an article. The server writes it into the page and the app shows the very same HTML,
// so nothing moves when the app takes over. All text is escaped.
const esc = (text: unknown) => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// The shop's own time zone, so the server and every visitor write the same day.
const day = (iso?: string) => (iso ? new Intl.DateTimeFormat('fa-IR', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Asia/Tehran' }).format(new Date(iso)) : '');
const facts = (publishedAt: string | undefined, minutes: number) => [
  publishedAt ? `<time datetime="${esc(publishedAt)}">${esc(day(publishedAt))}</time>` : '', `<span>${toPersianDigits(minutes)} دقیقه مطالعه</span>`,
].filter(Boolean).join('<span aria-hidden="true">·</span>');
const outsideLinks = (html: string) => html.replace(/<a href="(https?:\/\/(?!(?:www\.)?inanagold\.ir(?:[/"]))[^"]*)"/gi, '<a href="$1" target="_blank" rel="noopener noreferrer"');

const heading = 'text-lg sm:text-xl font-extrabold text-white';

export function articleHtml(post: BlogPost): string {
  const titles: string[] = [];
  const tags = { title: 'h2', subtitle: 'h3', bullet: 'li', text: 'p' } as const;
  const body = outsideLinks(parseRichText(post.body).map(({ type, spans }) => {
    const words = spansToHtml(spans);
    if (type !== 'title' || !words) return `<${tags[type]}>${words || '<br>'}</${tags[type]}>`;
    titles.push(esc(spans.map(span => span.text).join('')));
    return `<h2 id="section-${titles.length}">${words}</h2>`;
  }).join('').replace(/(?:<li>.*?<\/li>)+/g, list => `<ul>${list}</ul>`));
  const faq = post.faq.map(item => `<details class="border-b border-[#D4AF37]/20 py-3"><summary class="cursor-pointer font-bold text-white leading-7">${esc(item.question)}</summary><p class="mt-2 whitespace-pre-line leading-8 text-slate-300">${esc(item.answer)}</p></details>`).join('');
  return `<article data-start-content class="inana-article mx-auto max-w-3xl text-sm sm:text-base text-slate-300">
<nav aria-label="مسیر صفحه" class="mb-5 text-xs text-slate-300"><a href="/">خانه</a> / <a href="/blog">بلاگ</a></nav>
<h1 class="text-2xl sm:text-4xl font-extrabold text-white leading-relaxed sm:leading-relaxed">${esc(post.title)}</h1>
<p class="mt-3 mb-6 flex flex-wrap gap-2 text-xs text-slate-300">${facts(post.publishedAt, readingMinutes(post))}</p>
${post.coverImage ? `<img src="${esc(sizedImage(post.coverImage, 960))}" alt="${esc(post.title)}" fetchpriority="high" referrerpolicy="no-referrer" class="mb-6 aspect-video w-full rounded-2xl bg-white object-contain" />` : ''}
${post.summary ? `<p class="mb-6 whitespace-pre-line border-r-4 border-[#D4AF37] pr-4 font-medium leading-8 text-white">${esc(post.summary)}</p>` : ''}
${titles.length > 2 ? `<nav aria-label="فهرست مطلب" class="mb-8 rounded-2xl border border-[#D4AF37]/20 p-4"><p class="mb-2 font-bold text-white">در این مطلب</p><ol class="list-[persian] space-y-2 pr-5">${titles.map((title, index) => `<li><a href="#section-${index + 1}" class="text-[#D4AF37]">${title}</a></li>`).join('')}</ol></nav>` : ''}
<div class="inana-rich">${body}</div>
${faq ? `<section class="mt-10"><h2 class="${heading} mb-2">پرسش‌های متداول</h2>${faq}</section>` : ''}
</article>`;
}

/** Article cards, for the blog page and for «مطالب دیگر» under an article. */
export const blogCardsHtml = (posts: BlogCard[], tag: 'h2' | 'h3' = 'h2') => `<ul data-start-content class="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">${posts.map((post, index) => `<li class="luxury-glass-card overflow-hidden rounded-2xl border border-[#D4AF37]/15"><a href="${esc(blogPath(post.slug))}" class="block h-full">${
  post.coverImage ? `<img src="${esc(sizedImage(post.coverImage, 480))}" alt="" ${tag === 'h2' && index === 0 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" referrerpolicy="no-referrer" class="aspect-video w-full bg-white object-contain" />` : ''
}<div class="p-4"><${tag} class="text-base font-bold leading-7 text-white line-clamp-2">${esc(post.title)}</${tag}><p class="mt-2 text-xs leading-6 text-slate-300 line-clamp-3">${esc(post.summary)}</p><p class="mt-3 flex flex-wrap gap-2 text-xs text-slate-300">${facts(post.publishedAt, post.readingMinutes)}</p></div></a></li>`).join('')}</ul>`;

export const blogHeadingHtml = `<h1 class="text-center text-xl sm:text-4xl font-extrabold gold-gradient-text">${BLOG_HEADING}</h1><p class="mx-auto mt-2 mb-8 max-w-2xl text-center text-xs sm:text-sm leading-relaxed text-slate-300">${BLOG_INTRO}</p>`;
