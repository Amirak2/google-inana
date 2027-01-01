import { blogSlug, MAX_ARTICLE_LENGTH, newestFirst, type BlogPost } from '../src/utils/blog';
import type { Store } from './storage';

type Body = Record<string, unknown>;
export class BlogError extends Error { constructor(message: string, public status = 400) { super(message); } }

/** The admin's articles. Visitors only ever get the published ones. */
export function createBlog(store: Store) {
  const all = (): BlogPost[] => [...store.map<BlogPost>('posts').values()].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const published = () => all().filter(post => post.status === 'published').sort(newestFirst);
  const text = (value: unknown, max: number, name: string) => {
    const clean = String(value ?? '').replace(/\r\n?/g, '\n').trim();
    // Refuse instead of cutting: a long article must never lose its end without a word.
    if (clean.length > max) throw new BlogError(`${name} طولانی‌تر از حد مجاز است.`);
    return clean;
  };

  function save(body: Body, current?: BlogPost): BlogPost {
    const title = text(body.title, 120, 'عنوان مقاله');
    if (title.length < 3) throw new BlogError('عنوان مقاله را بنویسید.');
    const slug = blogSlug(body.slug) || blogSlug(title);
    if (!slug) throw new BlogError('آدرس مقاله را با حرف یا عدد بنویسید.');
    if (all().some(post => post.id !== current?.id && post.slug === slug)) throw new BlogError('مقالهٔ دیگری با همین آدرس وجود دارد. آدرس را عوض کنید.');
    const coverImage = String(body.coverImage ?? '');
    if (coverImage && (!/^(data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$|\/(media|products)\/[\w./-]+$)/.test(coverImage) || coverImage.length > 3_500_000)) throw new BlogError('عکس مقاله معتبر نیست.');
    const faq = (Array.isArray(body.faq) ? body.faq : []).slice(0, 20)
      .map(item => ({ question: text(item?.question, 200, 'پرسش'), answer: text(item?.answer, 1500, 'پاسخ') })).filter(item => item.question || item.answer);
    if (faq.some(item => !item.question || !item.answer)) throw new BlogError('برای هر پرسش، هم سؤال و هم پاسخ را بنویسید.');
    const status = body.status === 'published' ? 'published' : 'draft';
    const now = new Date().toISOString();
    const post: BlogPost = {
      id: current?.id || `post-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 6)}`, slug, title, coverImage, faq, status,
      summary: text(body.summary, 600, 'جواب کوتاه'), body: text(body.body, MAX_ARTICLE_LENGTH, 'متن مقاله'),
      seoTitle: text(body.seoTitle, 120, 'عنوان گوگل'), seoDescription: text(body.seoDescription, 320, 'توضیح گوگل'),
      productIds: [...new Set((Array.isArray(body.productIds) ? body.productIds : []).filter((id): id is string => typeof id === 'string' && id.length < 100))].slice(0, 12),
      createdAt: current?.createdAt || now, updatedAt: now, publishedAt: current?.publishedAt || (status === 'published' ? now : undefined),
      // Only an address visitors may have seen needs to keep working.
      oldSlugs: [...new Set([...(current?.oldSlugs || []), ...(current?.publishedAt && current.slug !== slug ? [current.slug] : [])])].filter(old => old !== slug),
    };
    if (status === 'published') {
      if (!post.summary) throw new BlogError('برای انتشار، جواب کوتاه را بنویسید.');
      if (!post.body) throw new BlogError('برای انتشار، متن مقاله را بنویسید.');
      if (!coverImage) throw new BlogError('برای انتشار، یک عکس انتخاب کنید.');
    }
    store.set('posts', post.id, post);
    return post;
  }
  const existing = (id: string) => {
    const post = store.get<BlogPost>('posts', id);
    if (!post) throw new BlogError('مقاله پیدا نشد.', 404);
    return post;
  };

  return {
    all, published,
    add: (body: Body) => save(body),
    update: (id: string, body: Body) => save(body, existing(id)),
    remove(id: string) { existing(id); store.map('posts').delete(id); return { success: true }; },
  };
}

/** The published article at an address; an article's earlier address also finds it. */
export const postAt = (posts: BlogPost[], slug: string) => posts.find(post => post.slug === slug) || posts.find(post => post.oldSlugs?.includes(slug));
