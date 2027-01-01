import React, { useEffect, useState } from 'react';
import { useGoldStore } from '../context/GoldStoreContext';
import type { Product } from '../types';
import { readApiResponse } from '../utils/apiResponse';
import { articleHtml, blogCardsHtml, blogHeadingHtml, blogSlugOf, type BlogCard, type BlogPost } from '../utils/blog';
import { startContentHere } from '../utils/startData';
import { ProductCard } from './ProductCard';

const sectionTitle = 'mt-12 mb-4 text-lg sm:text-xl font-extrabold text-white';

export function RelatedProducts({ ids }: { ids: string[] }) {
  const { products } = useGoldStore();
  const related = ids.map(id => products.find(product => product.id === id)).filter((product): product is Product => Boolean(product));
  if (!related.length) return null;
  return <section>
    <h2 className={sectionTitle}>محصولات مرتبط</h2>
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-6">{related.map(product => <ProductCard key={product.id} product={product} />)}</div>
  </section>;
}

/** The blog page, or one article when its address is open. `onArticle` tells the app which one, for the page title. */
export function Blog({ onArticle }: { onArticle: (post: BlogPost | null) => void }) {
  const { articleSlug, openArticle, setActiveTab } = useGoldStore();
  // What the server drew stays on screen until the app has its own copy.
  const [start] = useState(startContentHere);
  const [posts, setPosts] = useState<BlogCard[] | null>(null);
  const [article, setArticle] = useState<{ post: BlogPost; more: BlogCard[] } | null>(null);
  const [problem, setProblem] = useState<'missing' | 'failed' | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setProblem(null); setArticle(null); onArticle(null);
    fetch(articleSlug ? `/api/blog/${encodeURIComponent(articleSlug)}` : '/api/blog', { signal: controller.signal })
      .then(async response => {
        if (response.status === 404) { setProblem('missing'); return; }
        const data = await readApiResponse<any>(response, 'بلاگ باز نشد.');
        if (controller.signal.aborted) return;
        if (articleSlug) { setArticle(data); onArticle(data.post); } else setPosts(data);
      })
      .catch(() => { if (!controller.signal.aborted) setProblem('failed'); });
    return () => controller.abort();
  }, [articleSlug, attempt]);
  useEffect(() => () => onArticle(null), []);

  // Links to the blog and its articles open inside the app, like the rest of the site.
  const followLink = (event: React.MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element).closest('a');
    if (!link || link.target === '_blank' || link.origin !== window.location.origin || link.hash) return;
    const slug = blogSlugOf(link.pathname);
    if (slug) openArticle(slug);
    else if (link.pathname === '/blog' || link.pathname === '/') setActiveTab(link.pathname === '/' ? 'home' : 'blog');
    else return;
    event.preventDefault();
    window.scrollTo({ top: 0 });
  };

  const html = (content: string) => <div dangerouslySetInnerHTML={{ __html: content }} />;
  const message = (text: string, button: string, action: () => void) => <div role="status" className="py-16 text-center">
    <p className="mb-4 text-sm text-slate-300">{text}</p>
    <button type="button" onClick={action} className="min-h-11 rounded-xl bg-[#D4AF37] px-5 text-sm font-bold text-slate-950">{button}</button>
  </div>;
  const drawn = start && startContentHere() === start ? html(start) : <p role="status" className="py-24 text-center text-sm text-slate-400">در حال باز کردن…</p>;

  return <div dir="rtl" className="min-h-screen px-3 pt-32 pb-24 sm:px-6 lg:px-8" onClick={followLink}>
    <div className="mx-auto max-w-7xl">
      {!articleSlug && html(blogHeadingHtml)}
      {problem === 'failed' ? message('بلاگ باز نشد. اینترنت را بررسی کنید و دوباره تلاش کنید.', 'تلاش دوباره', () => setAttempt(attempt + 1))
        : problem === 'missing' ? message('این مقاله پیدا نشد؛ شاید برداشته شده باشد.', 'دیدن همهٔ مقاله‌ها', () => setActiveTab('blog'))
        : articleSlug ? (article ? <>
          {html(articleHtml(article.post))}
          <RelatedProducts ids={article.post.productIds} />
          {article.more.length > 0 && <section><h2 className={sectionTitle}>مطالب دیگر</h2>{html(blogCardsHtml(article.more, 'h3'))}</section>}
        </> : drawn)
        : posts ? (posts.length ? html(blogCardsHtml(posts)) : <p className="py-16 text-center text-sm text-slate-300">هنوز مقاله‌ای منتشر نشده است.</p>)
        : drawn}
    </div>
  </div>;
}
