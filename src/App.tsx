import { plainDescription } from './utils/richText';
import { blogPath, type BlogPost } from './utils/blog';
import React, { Suspense, lazy, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { NotificationsProvider } from './context/NotificationsContext';
import { NotificationCenter } from './components/NotificationCenter';
import { GoldStoreProvider, useGoldStore } from './context/GoldStoreContext';
import { Snowfall } from './components/ChristmasDecor';
import { Navbar } from './components/Navbar';
// The earlier opener lives in ./components/HeroSection; import it here instead to restore it.
import { CollectionsHero } from './components/CollectionsHero';
import { LiveGoldTicker } from './components/LiveGoldTicker';
import { ShopCatalog } from './components/ShopCatalog';
import { CollectionsShowcase } from './components/CollectionsShowcase';
import { HomeShowcase } from './components/HomeShowcase';
import { InanaStory } from './components/InanaStory';
import { TestimonialsFAQ } from './components/TestimonialsFAQ';
import { ContactSection } from './components/ContactSection';
import { Footer } from './components/Footer';
import { MobileBottomNav } from './components/MobileBottomNav';
import { CartDrawer } from './components/CartDrawer';
import { ProductDetailModal } from './components/ProductDetailModal';
import { AuthModal } from './components/AuthModal';
// Admin and accounting code is large and only needed by administrators.
const AdminDashboard = lazy(() => import('./components/AdminDashboard').then(module => ({ default: module.AdminDashboard })));
import { FavoritesView } from './components/FavoritesView';
const Blog = lazy(() => import('./components/Blog').then(module => ({ default: module.Blog })));
const PartnerCalculator = lazy(() => import('./components/PartnerCalculator').then(module => ({ default: module.PartnerCalculator })));
import { DynamicBackgroundMotion } from './components/DynamicBackgroundMotion';
import { PAGE_PATHS, productPath } from './utils/siteRoutes';
import { startContentHere } from './utils/startData';
import { categoryPageByName, categoryPagePath } from './data/categoryPages';

const MainLayout: React.FC = () => {
  const { activeTab, setActiveTab, quickViewProduct, setQuickViewProduct, settings, selectedCategory, products, productsLoading, articleSlug } = useGoldStore();
  const categoryPage = activeTab === 'shop' ? categoryPageByName(selectedCategory) : undefined;
  const [article, setArticle] = useState<BlogPost | null>(null);
  // A product page opened directly keeps the product the server drew until the app can open it.
  const [startProduct] = useState(() => window.location.pathname.startsWith('/product/') ? startContentHere() : null);
  const waitingProduct = productsLoading && !products.length ? startProduct : null;
  const { isAdmin, isPartner, currentUser, openAuthModal, loading: authLoading } = useAuth();

  useEffect(() => {
    // The server already wrote the article's own title; keep it until the article is here.
    if (articleSlug && !article && !quickViewProduct) return;
    const titles: Record<string, string> = { home: 'اینانا گلد', shop: 'ویترین زیورآلات', 'gold-price': 'نرخ طلا', collections: 'کالکشن‌ها', favorites: 'علاقه‌مندی‌ها', about: 'درباره اینانا', contact: 'تماس با اینانا', admin: 'مدیریت', partner: 'ماشین حساب همکاران', blog: 'بلاگ طلا و مروارید' };
    const title = `${quickViewProduct?.title || article?.seoTitle || article?.title || categoryPage?.title || titles[activeTab] || 'اینانا گلد'} | INANA GOLD`;
    const descriptions: Record<string, string> = {
      home: 'خرید آنلاین زیورآلات و طلای ۱۸ عیار از INANA GOLD با محاسبه لحظه‌ای قیمت طلا و طراحی مدرن و اصیل ایرانی.',
      shop: 'ویترین زیورآلات طلای ۱۸ عیار و مروارید اینانا گلد با قیمت روز طلا و امکان خرید آنلاین.',
      'gold-price': 'نرخ لحظه‌ای طلای ۱۸ عیار و محاسبه قیمت زیورآلات اینانا گلد بر اساس قیمت روز.',
      blog: 'راهنمای خرید و نگهداری طلا و مروارید در بلاگ اینانا گلد.',
      collections: 'کالکشن‌های اینانا گلد: مروارید، ترکیب مروارید و طلا، دریا و حروف اختصاصی طلای ۱۸ عیار.',
    };
    const description = plainDescription(quickViewProduct?.description).replace(/\s+/g, ' ') || article?.seoDescription || article?.summary || categoryPage?.description || descriptions[activeTab] || `${titles[activeTab] || 'زیورآلات طلا و مروارید'} در گالری اینانا گلد، زیورآلات طلای ۱۸ عیار و مروارید.`;
    document.title = title;
    const setMeta = (selector: string, content: string) => document.querySelector(selector)?.setAttribute('content', content);
    setMeta('meta[name="description"]', description);
    setMeta('meta[property="og:title"]', title);
    setMeta('meta[property="og:description"]', description);
    let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) { canonical = document.createElement('link'); canonical.rel = 'canonical'; document.head.appendChild(canonical); }
    canonical.href = new URL(quickViewProduct ? productPath(quickViewProduct.id) : article ? blogPath(article.slug) : categoryPage ? categoryPagePath(categoryPage) : PAGE_PATHS[activeTab] || '/', window.location.origin).href;
  }, [activeTab, article, articleSlug, categoryPage, quickViewProduct?.id, quickViewProduct?.title, quickViewProduct?.description]);

  // Strict guard: Ordinary users are never shown the admin panel and are routed to home
  useEffect(() => {
    if (!authLoading && activeTab === 'admin' && !isAdmin) {
      setActiveTab('home');
    }
  }, [activeTab, isAdmin, authLoading, setActiveTab]);

  return (
    <div className="min-h-screen bg-[#060B15] text-slate-100 flex flex-col font-sans selection:bg-[#D4AF37] selection:text-slate-950 w-full max-w-full overflow-x-clip relative">
      {/* Top Navbar */}
      <Navbar />
      {settings.seasonalTheme === 'christmas' && activeTab !== 'admin' && <Snowfall />}
      {/* Main Content Router based on activeTab */}
      <main className="flex-1 relative w-full max-w-full overflow-x-clip">
        {activeTab === 'home' && (
          <>
            <CollectionsHero />
            <HomeShowcase />
            <LiveGoldTicker compact />
            <TestimonialsFAQ compact />
          </>
        )}

        {activeTab === 'shop' && (
          <div className="relative pt-24 min-h-[90vh]">
            <DynamicBackgroundMotion variant="shop-sparkles" />
            <div className="relative z-10">
              <ShopCatalog />
            </div>
          </div>
        )}

        {activeTab === 'gold-price' && (
          <div className="relative pt-24 min-h-[90vh]">
            <DynamicBackgroundMotion variant="gold-flow" />
            <div className="relative z-10">
              <LiveGoldTicker />
              <ShopCatalog />
            </div>
          </div>
        )}

        {activeTab === 'collections' && (
          <div className="relative pt-24 min-h-[90vh]">
            <DynamicBackgroundMotion variant="collections-constellation" />
            <div className="relative z-10">
              <CollectionsShowcase />
              <ShopCatalog />
            </div>
          </div>
        )}

        {activeTab === 'favorites' && (
          <div className="relative pt-24 min-h-[90vh]">
            <DynamicBackgroundMotion variant="favorites-twilight" />
            <div className="relative z-10">
              <FavoritesView />
            </div>
          </div>
        )}

        {activeTab === 'blog' && (
          <Suspense fallback={<div className="min-h-screen px-3 pt-32 pb-24 sm:px-6 lg:px-8"><div className="mx-auto max-w-7xl" dangerouslySetInnerHTML={{ __html: startContentHere() || '' }} /></div>}>
            <Blog onArticle={setArticle} />
          </Suspense>
        )}

        {activeTab === 'about' && (
          <div className="relative pt-24 min-h-[90vh]">
            <DynamicBackgroundMotion variant="story-mythology" />
            <div className="relative z-10">
              <InanaStory />
              <TestimonialsFAQ />
              <ContactSection />
            </div>
          </div>
        )}

        {activeTab === 'contact' && (
          <div className="relative pt-24 min-h-[90vh]">
            <DynamicBackgroundMotion variant="contact-aurora" />
            <div className="relative z-10">
              <ContactSection />
            </div>
          </div>
        )}

        {activeTab === 'partner' && (
          <div className="relative pt-32 sm:pt-36 min-h-[90vh]">
            <div className="relative z-10">
              {authLoading ? (
                <p role="status" className="py-24 text-center text-sm text-slate-400">در حال بررسی دسترسی…</p>
              ) : isPartner || isAdmin ? (
                <Suspense fallback={<div className="py-24 text-center text-sm text-slate-400">در حال بارگذاری ماشین حساب...</div>}>
                  <PartnerCalculator />
                </Suspense>
              ) : (
                <div dir="rtl" className="max-w-lg mx-auto my-16 rounded-3xl border border-[#D4AF37]/30 bg-[#0B1424] p-6 text-center space-y-4">
                  <h1 className="text-xl font-bold text-[#F5E8C7]">ماشین حساب همکاران</h1>
                  <p className="text-sm text-slate-300">{currentUser ? 'این بخش فقط برای همکاران اینانا است. برای گرفتن دسترسی با مدیریت تماس بگیرید.' : 'این بخش فقط برای همکاران اینانا است. اگر همکار هستید، وارد حساب کاربری خود شوید.'}</p>
                  {!currentUser && <button type="button" onClick={() => openAuthModal('login')} className="min-h-11 rounded-xl bg-[#D4AF37] px-5 text-sm font-bold text-slate-950">ورود به حساب</button>}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'admin' && isAdmin && (
          <div className="relative pt-24 min-h-[90vh]">
            <DynamicBackgroundMotion variant="admin-cyber" />
            <div className="relative z-10">
              <Suspense fallback={<div className="py-24 text-center text-sm text-slate-400">در حال بارگذاری پنل مدیریت...</div>}>
                <AdminDashboard />
              </Suspense>
            </div>
          </div>
        )}
      </main>

      {waitingProduct && (
        <div className="fixed inset-0 z-40 overflow-y-auto bg-[#060B15] px-3 pt-32 pb-24 sm:px-6 lg:px-8">
          <div className="max-w-7xl mx-auto" dangerouslySetInnerHTML={{ __html: waitingProduct }} />
        </div>
      )}

      {/* Global Modals & Drawers */}
      <CartDrawer />
      <ProductDetailModal
        key={quickViewProduct?.id || 'closed'}
        product={quickViewProduct}
        onClose={() => setQuickViewProduct(null)}
      />
      <AuthModal />
      <NotificationCenter />

      {/* Footer */}
      <Footer />

      {/* Mobile App Navigation Bar */}
      <MobileBottomNav />
    </div>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <NotificationsProvider>
      <GoldStoreProvider>
        <MainLayout />
      </GoldStoreProvider>
      </NotificationsProvider>
    </AuthProvider>
  );
}
