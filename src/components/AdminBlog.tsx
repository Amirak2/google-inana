import React, { useEffect, useRef, useState } from 'react';
import { useGoldStore } from '../context/GoldStoreContext';
import { readApiResponse } from '../utils/apiResponse';
import { getAuthHeaders } from '../utils/authHelper';
import { articleHtml, blogPath, blogSlug, MAX_ARTICLE_LENGTH, type BlogPost } from '../utils/blog';
import { readSessionValue, saveSessionValue } from '../utils/navigationState';
import { normalizeCatalogText } from '../utils/catalogFilters';
import { toPersianDigits } from '../utils/persianFormatter';
import { fileToProductPhoto } from '../utils/productPhoto';
import { RelatedProducts } from './Blog';
import { RichTextEditor } from './RichTextEditor';

type Draft = Omit<BlogPost, 'id' | 'createdAt' | 'updatedAt' | 'oldSlugs'> & { id?: string };
const EMPTY: Draft = { title: '', slug: '', summary: '', body: '', coverImage: '', seoTitle: '', seoDescription: '', faq: [], productIds: [], status: 'draft' };
const DRAFT_KEY = 'inana_blog_draft';
const field = 'mt-1 w-full rounded-xl border border-slate-700 bg-[#060B14] px-3.5 py-2.5 text-white outline-none focus:border-[#D4AF37]';
const quiet = 'rounded-xl border border-slate-700 px-4 py-2.5 text-slate-300 disabled:opacity-40';
const golden = 'rounded-xl border border-[#D4AF37]/50 px-4 py-2.5 font-bold text-[#E6CA65] disabled:opacity-40';
const solid = 'rounded-xl bg-[#D4AF37] px-5 py-2.5 font-bold text-slate-950 disabled:opacity-40';
const length = (text: string, best: number) => `${toPersianDigits(text.length)} حرف؛ بهتر است تا ${toPersianDigits(best)} حرف باشد.`;

/** Admin: write, preview, publish, edit and delete blog articles. */
export function AdminBlog() {
  const { products, openArticle } = useGoldStore();
  const [posts, setPosts] = useState<BlogPost[] | null>(null);
  // An unfinished article survives a closed form or a refreshed page.
  const [draft, setDraftState] = useState<Draft | null>(() => readSessionValue(DRAFT_KEY) as Draft | null);
  const [preview, setPreview] = useState(false);
  const [changed, setChanged] = useState(() => Boolean(readSessionValue(DRAFT_KEY)));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const top = useRef<HTMLElement>(null);

  const setDraft = (next: Draft | null) => { setDraftState(next); setChanged(false); setPreview(false); setSearch(''); saveSessionValue(DRAFT_KEY, null); };
  const edit = (values: Partial<Draft>) => { setDraftState(previous => previous && { ...previous, ...values }); setChanged(true); };
  useEffect(() => {
    if (!draft || !changed) return;
    const timer = setTimeout(() => saveSessionValue(DRAFT_KEY, draft), 400);
    return () => clearTimeout(timer);
  }, [draft, changed]);

  const call = async <T,>(path: string, method: string, body?: unknown) => readApiResponse<T>(await fetch(`/api/admin/blog${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }, body: body === undefined ? undefined : JSON.stringify(body),
  }), 'انجام نشد. دوباره تلاش کنید.');
  const run = async (work: () => Promise<string>) => {
    setBusy(true); setError(''); setMessage('');
    try { setMessage(await work()); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'انجام نشد. دوباره تلاش کنید.'); }
    finally { setBusy(false); top.current?.scrollIntoView({ block: 'start' }); }
  };
  const load = () => call<BlogPost[]>('', 'GET').then(setPosts).catch(reason => setError(reason.message));
  useEffect(() => { void load(); }, []);

  const save = (status: BlogPost['status']) => draft && run(async () => {
    const saved = await call<BlogPost>(draft.id ? `/${draft.id}` : '', draft.id ? 'PUT' : 'POST', { ...draft, status });
    setPosts(list => [saved, ...(list || []).filter(post => post.id !== saved.id)]);
    setDraft(status === 'published' ? null : saved);
    return status === 'published' ? 'مقاله منتشر شد. تا یک دقیقهٔ دیگر برای گوگل هم آماده است.' : 'پیش‌نویس ذخیره شد. مشتری آن را نمی‌بیند.';
  });
  const close = () => { if (!changed || window.confirm('تغییرات ذخیره‌نشدهٔ این مقاله پاک شود؟')) { setDraft(null); setError(''); } };
  const open = (next: Draft) => { setDraft(next); setMessage(''); setError(''); top.current?.scrollIntoView({ block: 'start' }); };
  const remove = (post: BlogPost) => {
    if (!window.confirm(`مقالهٔ «${post.title}» برای همیشه حذف شود؟`)) return;
    void run(async () => { await call(`/${post.id}`, 'DELETE'); setPosts(list => (list || []).filter(item => item.id !== post.id)); return 'مقاله حذف شد.'; });
  };
  const pickCover = async (file?: File) => {
    if (!file) return;
    setError('');
    try { edit({ coverImage: await fileToProductPhoto(file) }); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'عکس آماده نشد.'); }
  };

  const published = draft?.status === 'published';
  const words = normalizeCatalogText(search);
  const found = words ? products.filter(product => !draft?.productIds.includes(product.id) && normalizeCatalogText(product.title).includes(words)).slice(0, 8) : [];
  const question = (index: number, values: Partial<Draft['faq'][number]>) => draft && edit({ faq: draft.faq.map((item, at) => (at === index ? { ...item, ...values } : item)) });

  return <section ref={top} aria-labelledby="admin-blog-title" className="scroll-mt-32 space-y-5 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 id="admin-blog-title" className="text-lg font-bold text-white">بلاگ</h2>
        <p className="mt-1 text-slate-400">مقاله‌ها را اینجا بنویسید. پیش‌نویس را فقط شما می‌بینید و مقالهٔ منتشرشده در صفحهٔ بلاگ نمایش داده می‌شود.</p>
      </div>
      {!draft && <button type="button" disabled={busy} onClick={() => open({ ...EMPTY })} className={solid}>+ مقالهٔ جدید</button>}
    </div>

    {message && <p role="status" className="rounded-xl border border-emerald-500/40 bg-emerald-950/40 p-3 text-emerald-300">{message}</p>}
    {error && <p role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/40 p-3 text-rose-300">{error}</p>}

    {draft && <form onSubmit={event => { event.preventDefault(); void save(published ? 'published' : 'draft'); }} className="space-y-5 rounded-2xl border border-[#D4AF37]/40 bg-[#0A1120] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-[#E6CA65]">{draft.id ? (published ? 'ویرایش مقالهٔ منتشرشده' : 'ویرایش پیش‌نویس') : 'مقالهٔ جدید'}</h3>
        <button type="button" onClick={() => setPreview(!preview)} aria-pressed={preview} className={golden}>{preview ? 'برگشت به نوشتن' : 'پیش‌نمایش'}</button>
      </div>

      {preview ? <div className="rounded-2xl border border-slate-700 p-3 sm:p-6" onClick={event => { if ((event.target as Element).closest('a:not([href^="#"])')) event.preventDefault(); }}>
        <div dangerouslySetInnerHTML={{ __html: articleHtml({ ...draft, id: '', createdAt: '', updatedAt: '', publishedAt: draft.publishedAt || new Date().toISOString(), title: draft.title || 'عنوان مقاله' }) }} />
        <RelatedProducts ids={draft.productIds} />
      </div> : <>
        <label className="block text-slate-300">عنوان مقاله: *
          <input required maxLength={120} value={draft.title} onChange={e => edit({ title: e.target.value })} className={`${field} text-sm`} placeholder="مثلاً: قیمت طلای ۱۸ عیار چطور حساب می‌شود؟" />
        </label>

        <div className="flex flex-wrap items-center gap-3">
          {draft.coverImage && <img src={draft.coverImage} alt="عکس مقاله" className="aspect-video h-24 rounded-xl bg-white object-contain" />}
          <input ref={picker} type="file" accept="image/*" hidden aria-label="انتخاب عکس مقاله از دستگاه" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void pickCover(file); }} />
          <div>
            <button type="button" onClick={() => picker.current?.click()} className={golden}>{draft.coverImage ? 'عوض کردن عکس' : 'انتخاب عکس مقاله'}</button>
            <p className="mt-1.5 text-slate-400">عکس افقی بهتر است؛ بالای مقاله و روی کارت آن دیده می‌شود.</p>
          </div>
        </div>

        <label className="block text-slate-300">جواب کوتاه:
          <textarea rows={3} maxLength={600} value={draft.summary} onChange={e => edit({ summary: e.target.value })} className={`${field} resize-y text-sm leading-7`} placeholder="جواب اصلی مقاله در دو یا سه جمله" />
          <span className="mt-1 block text-slate-400">اول مقاله و روی کارت آن دیده می‌شود.</span>
        </label>

        <div>
          <span id="admin-blog-body" className="mb-1 block text-slate-300">متن مقاله:</span>
          <RichTextEditor labelId="admin-blog-body" placeholder="متن مقاله را اینجا بنویسید…" disabled={busy} value={draft.body} onChange={body => edit({ body })} />
          <p className={`mt-1 ${draft.body.length > MAX_ARTICLE_LENGTH ? 'text-rose-400' : 'text-slate-400'}`}>{draft.body.length > MAX_ARTICLE_LENGTH ? 'متن از حد مجاز طولانی‌تر است؛ آن را کوتاه کنید.' : 'برای هر بخش یک «تیتر» بگذارید. با سه تیتر یا بیشتر، فهرست مطلب خودکار ساخته می‌شود.'}</p>
        </div>

        <fieldset className="space-y-3">
          <legend className="mb-2 font-bold text-white">محصولات مرتبط</legend>
          {draft.productIds.length > 0 && <ul className="flex flex-wrap gap-2">{draft.productIds.map(id => {
            const title = products.find(product => product.id === id)?.title || 'محصول حذف‌شده';
            return <li key={id} className="flex items-center gap-2 rounded-xl border border-[#D4AF37]/40 px-3 py-2 text-white">{title}
              <button type="button" aria-label={`برداشتن «${title}»`} onClick={() => edit({ productIds: draft.productIds.filter(other => other !== id) })} className="px-1 text-rose-300">✕</button></li>;
          })}</ul>}
          {draft.productIds.length < 12 && <input type="search" aria-label="جستجوی محصول مرتبط" value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} className={field} placeholder="نام محصول را بنویسید و انتخاب کنید" />}
          {words && <ul className="space-y-1">{found.map(product => <li key={product.id}>
            <button type="button" onClick={() => { edit({ productIds: [...draft.productIds, product.id] }); setSearch(''); }} className="flex w-full items-center gap-3 rounded-xl border border-slate-800 p-2 text-right text-white">
              {product.images?.[0] && <img src={product.images[0]} alt="" loading="lazy" className="h-10 w-10 rounded-lg bg-white object-cover" />}{product.title}</button>
          </li>)}{!found.length && <li className="text-slate-400">محصولی با این نام نیست.</li>}</ul>}
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="mb-2 font-bold text-white">پرسش‌های متداول</legend>
          {draft.faq.map((item, index) => <div key={index} className="space-y-2 rounded-xl border border-slate-800 p-3">
            <input maxLength={200} aria-label={`پرسش ${toPersianDigits(index + 1)}`} value={item.question} onChange={e => question(index, { question: e.target.value })} className={field} placeholder="پرسش" />
            <textarea rows={2} maxLength={1500} aria-label={`پاسخ ${toPersianDigits(index + 1)}`} value={item.answer} onChange={e => question(index, { answer: e.target.value })} className={`${field} resize-y leading-7`} placeholder="پاسخ" />
            <button type="button" onClick={() => edit({ faq: draft.faq.filter((_, at) => at !== index) })} className="text-rose-300">حذف این پرسش</button>
          </div>)}
          {draft.faq.length < 20 && <button type="button" onClick={() => edit({ faq: [...draft.faq, { question: '', answer: '' }] })} className={golden}>+ پرسش</button>}
        </fieldset>

        <details className="rounded-xl border border-slate-800 p-3">
          <summary className="cursor-pointer font-bold text-white">گوگل و آدرس مقاله</summary>
          <p className="mt-2 text-slate-400">اگر خالی بماند، از عنوان و جواب کوتاه استفاده می‌شود.</p>
          <div className="mt-3 space-y-3">
            <label className="block text-slate-300">آدرس مقاله:
              <input dir="auto" maxLength={80} value={draft.slug} onChange={e => edit({ slug: e.target.value })} className={field} placeholder={blogSlug(draft.title)} />
              {published && <span className="mt-1 block text-slate-400">اگر آدرس را عوض کنید، آدرس قبلی هم به همین مقاله می‌رسد.</span>}
            </label>
            <label className="block text-slate-300">عنوان در گوگل:
              <input maxLength={120} value={draft.seoTitle} onChange={e => edit({ seoTitle: e.target.value })} className={field} placeholder={draft.title} />
              <span className="mt-1 block text-slate-400">{length(draft.seoTitle || draft.title, 60)}</span>
            </label>
            <label className="block text-slate-300">توضیح در گوگل:
              <textarea rows={2} maxLength={320} value={draft.seoDescription} onChange={e => edit({ seoDescription: e.target.value })} className={`${field} resize-y leading-7`} placeholder={draft.summary} />
              <span className="mt-1 block text-slate-400">{length(draft.seoDescription || draft.summary, 155)}</span>
            </label>
            <div className="rounded-xl bg-white p-4" aria-label="نمونهٔ نتیجهٔ گوگل">
              <p className="break-all" style={{ color: '#202124' }}>inanagold.ir › blog › {blogSlug(draft.slug) || blogSlug(draft.title)}</p>
              <p className="mt-1 text-base" style={{ color: '#1a0dab' }}>{draft.seoTitle || draft.title || 'عنوان مقاله'} | INANA GOLD</p>
              <p className="mt-1 line-clamp-2 leading-6" style={{ color: '#4d5156' }}>{draft.seoDescription || draft.summary || 'توضیح مقاله'}</p>
            </div>
          </div>
        </details>
      </>}

      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" disabled={busy} onClick={close} className={quiet}>بستن</button>
        {published
          ? <button type="button" disabled={busy} onClick={() => { if (window.confirm('مقاله از سایت برداشته و پیش‌نویس شود؟')) void save('draft'); }} className={quiet}>برداشتن از سایت</button>
          : <button type="submit" disabled={busy} className={golden}>{busy ? 'در حال ذخیره…' : 'ذخیرهٔ پیش‌نویس'}</button>}
        <button type="button" disabled={busy} onClick={() => void save('published')} className={solid}>{busy ? 'در حال ذخیره…' : published ? 'ذخیرهٔ تغییرات' : 'انتشار در سایت'}</button>
      </div>
    </form>}

    {!draft && <ul className="space-y-2">
      {posts?.map(post => <li key={post.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-800 bg-[#0A1120] p-3">
        {post.coverImage && <img src={post.coverImage} alt="" loading="lazy" className="aspect-video h-14 shrink-0 rounded-xl bg-white object-contain" />}
        <div className="min-w-0 flex-1">
          <p className="font-bold leading-6 text-white">{post.title}</p>
          <p className={`mt-0.5 ${post.status === 'published' ? 'text-emerald-400' : 'text-slate-400'}`}>{post.status === 'published' ? 'منتشرشده' : 'پیش‌نویس'}</p>
        </div>
        <div className="flex w-full flex-wrap justify-end gap-1.5 sm:w-auto">
          {post.status === 'published' && <a href={blogPath(post.slug)} onClick={event => { if (event.ctrlKey || event.metaKey || event.shiftKey) return; event.preventDefault(); openArticle(post.slug); window.scrollTo({ top: 0 }); }} className="rounded-lg border border-slate-700 px-3 py-2 text-slate-300">دیدن</a>}
          <button type="button" disabled={busy} onClick={() => open(post)} className="rounded-lg border border-[#D4AF37]/50 px-3 py-2 text-[#E6CA65]">ویرایش</button>
          <button type="button" disabled={busy} onClick={() => remove(post)} className="rounded-lg border border-rose-700 px-3 py-2 text-rose-300">حذف</button>
        </div>
      </li>)}
      {posts && !posts.length && <li className="rounded-2xl border border-slate-800 p-4 text-slate-400">هنوز مقاله‌ای نیست. با «مقالهٔ جدید» اولین مقاله را بنویسید.</li>}
      {!posts && !error && <li role="status" className="p-4 text-slate-400">در حال گرفتن مقاله‌ها…</li>}
    </ul>}
  </section>;
}
