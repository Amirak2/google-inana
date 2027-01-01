import { readStartData } from '../utils/startData';
import { readApiResponse } from '../utils/apiResponse';
import type { ProductUpdates } from '../utils/adminProductForm';
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { INITIAL_COLLECTIONS } from '../data/seedData';
import {
  CartItem,
  CollectionInfo,
  GoldPriceData,
  PricingSettings,
  Product,
} from '../types';
import { DEFAULT_SETTINGS } from '../utils/pricingEngine';
import { defaultLockColor, offersLockColor, type LockColor } from '../utils/lockColor';
import { getAuthHeaders } from '../utils/authHelper';
import { useAuth } from './AuthContext';
import { NAVIGATION_KEY, readNavigationState, saveSessionValue } from '../utils/navigationState';
import { buildSiteRoute, parseSiteRoute } from '../utils/siteRoutes';
import { DEFAULT_CATALOG_FILTERS, normalizeCatalogFilters, type CatalogFilters, type CatalogSort } from '../utils/catalogFilters';

interface GoldStoreContextType extends CatalogFilters {
  goldPrice: GoldPriceData;
  settings: PricingSettings;
  products: Product[];
  collections: CollectionInfo[];
  cart: CartItem[];
  favorites: string[];
  activeTab: string;
  selectedCategory: string | null;
  selectedCollection: string | null;
  searchQuery: string;
  quickViewProduct: Product | null;
  isCartOpen: boolean;
  isLoading: boolean;
  productsLoading: boolean;
  productsError: string | null;
  setActiveTab: (tab: string) => void;
  setSelectedCategory: (cat: string | null) => void;
  setSelectedCollection: (col: string | null) => void;
  setSearchQuery: (query: string) => void;
  setSelectedLetter: (letter: string | null) => void;
  setMaxWeight: (weight: number | null) => void;
  setOnlyInStock: (only: boolean) => void;
  setSortBy: (sort: CatalogSort) => void;
  resetCatalogFilters: () => void;
  openCatalog: (filters?: Partial<CatalogFilters>) => void;
  setQuickViewProduct: (product: Product | null) => void;
  setIsCartOpen: (open: boolean) => void;
  addToCart: (product: Product, quantity?: number, lockColor?: LockColor) => void;
  setCartLockColor: (productId: string, lockColor: LockColor) => void;
  removeFromCart: (productId: string) => void;
  updateCartQuantity: (productId: string, quantity: number) => void;
  clearCart: () => void;
  toggleFavorite: (productId: string) => void;
  isFavorite: (productId: string) => boolean;
  refreshGoldPrice: (force?: boolean) => Promise<void>;
  refreshProducts: () => Promise<void>;
  updateSettings: (newSettings: Partial<PricingSettings>) => Promise<void>;
  updateStoreSettings: (newSettings: Partial<PricingSettings>) => Promise<void>;
  addProduct: (product: Product) => Promise<Product>;
  updateProduct: (id: string, updates: ProductUpdates) => Promise<Product>;
  updateSingleProductPricing: (
    productId: string,
    makingChargePercent: number | null,
    profitPercent: number | null,
    discountPercent?: number
  ) => Promise<void>;
  deleteProduct: (id: string) => Promise<void>;
  saveCollection: (collection: Partial<CollectionInfo>) => Promise<CollectionInfo>;
  deleteCollection: (id: string) => Promise<void>;
  reorderCollections: (ids: string[]) => Promise<void>;
  /** The article open in the blog, by the last part of its address. */
  articleSlug?: string;
  openArticle: (slug: string) => void;
  /** The menus show the blog once it has an article. */
  showBlog: boolean;
}

const initialGoldPrice: GoldPriceData = {
  pricePerGram: 0,
  currency: 'تومان',
  purity: '18 عیار (750)',
  timestamp: '',
  jalaliTimestamp: '',
  source: 'نرخ طلا هنوز دریافت نشده است',
  changePercent: 0,
  dailyHigh: 0,
  dailyLow: 0,
  previousPrice: 0,
  isManualOverride: false,
  status: 'cached',
  otherMarkets: {},
};

const GoldStoreContext = createContext<GoldStoreContextType | undefined>(undefined);

export const GoldStoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser, loading: authLoading } = useAuth();
  const [startData] = useState(readStartData);
  const [goldPrice, setGoldPrice] = useState<GoldPriceData>(initialGoldPrice);
  const [settings, setSettings] = useState<PricingSettings>(() => ({ ...DEFAULT_SETTINGS, ...startData.settings }));
  const [products, setProducts] = useState<Product[]>([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [productsError, setProductsError] = useState<string | null>(null);
  // Filled from the server (the admin edits them); the built-in list is only a fallback if that fails.
  const [collections, setCollections] = useState<CollectionInfo[]>(startData.collections || []);
  const [cart, setCart] = useState<CartItem[]>(() => {
    try {
      const saved = localStorage.getItem('inana_cart');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [favorites, setFavorites] = useState<string[]>([]);
  const favoritesRef = useRef<string[]>([]);
  const favoriteQueue = useRef<Promise<void>>(Promise.resolve());
  const favoriteVersions = useRef(new Map<string, number>());
  const favoriteMutation = useRef(0);
  const favoriteUser = useRef(currentUser?.uid);
  favoriteUser.current = currentUser?.uid;
  const [favoriteError, setFavoriteError] = useState<string | null>(null);
  const applyFavorites = (next: string[]) => { favoritesRef.current = next; setFavorites(next); };


  const [initialNavigation] = useState(() => ({ ...readNavigationState(), ...parseSiteRoute(window.location.pathname, window.location.search) }));
  const [activeTab, setActiveTabState] = useState<string>(initialNavigation.activeTab);
  const [catalogFilters, setCatalogFilters] = useState<CatalogFilters>(() => normalizeCatalogFilters(initialNavigation));
  const { selectedCategory, selectedCollection, searchQuery } = catalogFilters;
  const updateCatalogFilters = (updates: Partial<CatalogFilters>) => setCatalogFilters(previous => normalizeCatalogFilters({ ...previous, ...updates }));
  const setSelectedCategory = (category: string | null) => updateCatalogFilters({ selectedCategory: category, selectedLetter: null });
  const setSelectedCollection = (collection: string | null) => updateCatalogFilters({ selectedCollection: collection, selectedLetter: null });
  const setSearchQuery = (query: string) => updateCatalogFilters({ searchQuery: query });
  const setSelectedLetter = (letter: string | null) => updateCatalogFilters({ selectedLetter: letter });
  const setMaxWeight = (weight: number | null) => updateCatalogFilters({ maxWeight: weight });
  const setOnlyInStock = (only: boolean) => updateCatalogFilters({ onlyInStock: only });
  const setSortBy = (sort: CatalogSort) => updateCatalogFilters({ sortBy: sort });
  const resetCatalogFilters = () => setCatalogFilters({ ...DEFAULT_CATALOG_FILTERS });
  const [quickViewProductId, setQuickViewProductId] = useState<string | null>(initialNavigation.quickViewProductId);
  const quickViewProduct = products.find(product => product.id === quickViewProductId) || null;
  const setQuickViewProduct = (product: Product | null) => setQuickViewProductId(product?.id || null);
  const [articleSlug, setArticleSlug] = useState<string | undefined>(initialNavigation.articleSlug);
  const openArticle = (slug: string) => {
    setActiveTabState('blog');
    setArticleSlug(slug);
    setQuickViewProductId(null);
  };
  const setActiveTab = (tab: string) => {
    setActiveTabState(tab);
    setArticleSlug(undefined);
    setQuickViewProductId(null);
  };
  const openCatalog = (filters: Partial<CatalogFilters> = {}) => {
    setCatalogFilters(normalizeCatalogFilters({ ...DEFAULT_CATALOG_FILTERS, ...filters }));
    setActiveTab('shop');
  };
  const [isCartOpen, setIsCartOpen] = useState<boolean>(initialNavigation.isCartOpen);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const lastRoute = useRef<string | null>(null);

  useEffect(() => {
    const route = buildSiteRoute({ activeTab, ...catalogFilters, quickViewProductId, articleSlug });
    if (lastRoute.current === route) return;
    if (lastRoute.current === null) window.history.replaceState(null, '', route);
    else window.history.pushState(null, '', route);
    lastRoute.current = route;
  }, [activeTab, catalogFilters, quickViewProductId, articleSlug]);

  useEffect(() => {
    const restoreRoute = () => {
      const route = parseSiteRoute(window.location.pathname, window.location.search);
      lastRoute.current = buildSiteRoute(route);
      setActiveTabState(route.activeTab);
      setArticleSlug(route.articleSlug);
      setCatalogFilters(normalizeCatalogFilters(route));
      setQuickViewProductId(route.quickViewProductId);
    };
    window.addEventListener('popstate', restoreRoute);
    return () => window.removeEventListener('popstate', restoreRoute);
  }, []);

  useEffect(() => {
    saveSessionValue(NAVIGATION_KEY, { activeTab, ...catalogFilters, quickViewProductId, isCartOpen });
  }, [activeTab, catalogFilters, quickViewProductId, isCartOpen]);

  useEffect(() => {
    if (!productsLoading && !productsError && quickViewProductId && !products.some(product => product.id === quickViewProductId)) {
      setQuickViewProductId(null);
    }
  }, [productsLoading, productsError, products, quickViewProductId]);

  // Save cart & favorites to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('inana_cart', JSON.stringify(cart));
    } catch (e) {
      console.error(e);
    }
  }, [cart]);

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    const mutation = favoriteMutation.current;
    setFavoriteError(null);
    applyFavorites([]);
    if (!currentUser) {
      try { applyFavorites(JSON.parse(localStorage.getItem('inana_favorites_guest') || '[]')); } catch { applyFavorites([]); }
      return;
    }
    fetch('/api/user/favorites', { headers: getAuthHeaders() })
      .then(async res => {
        if (!res.ok) throw new Error('favorites');
        const data = await res.json();
        if (!cancelled && mutation === favoriteMutation.current) applyFavorites(Array.isArray(data.favorites) ? data.favorites : []);
      })
      .catch(() => { if (!cancelled) setFavoriteError('دریافت علاقه‌مندی‌ها انجام نشد. دوباره وارد این صفحه شوید.'); });
    return () => { cancelled = true; };
  }, [currentUser?.uid, authLoading]);

  useEffect(() => {
    if (!authLoading && !currentUser) {
      try { localStorage.setItem('inana_favorites_guest', JSON.stringify(favorites)); } catch {}
    }
  }, [favorites, currentUser, authLoading]);

  // Fetch initial data from server
  const refreshGoldPrice = async (force: boolean = false) => {
    try {
      const url = force ? '/api/gold-price?force=true' : '/api/gold-price';
      const res = await fetch(url);
      if (!res.ok) throw new Error('دریافت نرخ طلا انجام نشد.');
      if (res.ok) {
        const data = await res.json();
        setGoldPrice(data);
      }
    } catch (err) {
      setGoldPrice(prev => ({ ...prev, status: 'cached' }));
      console.warn('Using local gold price state', err);
    }
  };

  const refreshProducts = async () => {
    try {
      setIsLoading(true);
      setProductsLoading(true);
      setProductsError(null);
      // All three are asked for at once; the collections and settings do not wait for the long product list.
      const optional = (url: string) => fetch(url).then(res => (res.ok ? res.json() : null)).catch(() => null);
      const extras = Promise.all([optional('/api/collections'), optional('/api/settings')]).then(([cols, sets]) => {
        setCollections(previous => (Array.isArray(cols) ? cols : previous.length ? previous : INITIAL_COLLECTIONS));
        if (sets) setSettings(sets);
      });
      const res = await fetch('/api/products');
      if (!res.ok) throw new Error('دریافت محصولات انجام نشد.');
      const data = await res.json();
      if (!Array.isArray(data)) throw new Error('پاسخ محصولات معتبر نیست.');
      setProducts(data);
      setProductsLoading(false);
      await extras;
    } catch (err) {
      setProductsError('دریافت اطلاعات فروشگاه انجام نشد. دوباره تلاش کنید.');
      console.warn('Failed to load store data', err);
    } finally {
      setIsLoading(false);
      setProductsLoading(false);
    }
  };

  useEffect(() => {
    refreshGoldPrice();
    refreshProducts();

    // Refresh availability without resetting loading states or admin forms.
    let disposed = false;
    const syncAvailability = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const response = await fetch('/api/products', { cache: 'no-store' });
        if (!response.ok) return;
        const latest = await response.json();
        if (!disposed && Array.isArray(latest)) setProducts(latest);
      } catch { /* Keep the last successful inventory during a network outage. */ }
    };
    const stockInterval = setInterval(syncAvailability, 30000);
    window.addEventListener('focus', syncAvailability);
    document.addEventListener('visibilitychange', syncAvailability);

    // Auto-poll gold price every 1 hour (3600000 ms)
    const ONE_HOUR_MS = 60 * 60 * 1000;
    const interval = setInterval(refreshGoldPrice, ONE_HOUR_MS);

    return () => {
      disposed = true;
      clearInterval(stockInterval);
      window.removeEventListener('focus', syncAvailability);
      document.removeEventListener('visibilitychange', syncAvailability);
      clearInterval(interval);
    };
  }, []);

  const addToCart = (product: Product, quantity = 1, lockColor?: LockColor) => {
    // Products with a metal clasp carry the customer's colour (the product's own colour if none was picked).
    const clasp = offersLockColor(product) ? lockColor || defaultLockColor(product) : undefined;
    setCart((prev) => {
      const available = Math.max(0, product.availableStock ?? product.stock ?? 0);
      if (available === 0) return prev;
      const existing = prev.find((item) => item.product.id === product.id);
      if (existing) {
        return prev.map((item) =>
          item.product.id === product.id
            ? { ...item, quantity: Math.min(available, item.quantity + quantity), ...(lockColor && clasp ? { lockColor: clasp } : {}) }
            : item
        );
      }
      return [...prev, { product, quantity: Math.min(available, Math.max(1, quantity)), ...(clasp ? { lockColor: clasp } : {}) }];
    });
    setIsCartOpen(true);
  };

  const setCartLockColor = (productId: string, lockColor: LockColor) => {
    setCart((prev) => prev.map((item) => item.product.id === productId && offersLockColor(item.product) ? { ...item, lockColor } : item));
  };

  const removeFromCart = (productId: string) => {
    setCart((prev) => prev.filter((item) => item.product.id !== productId));
  };

  const updateCartQuantity = (productId: string, quantity: number) => {
    if (quantity <= 0) {
      removeFromCart(productId);
      return;
    }
    setCart((prev) =>
      prev.map((item) =>
        item.product.id === productId
          ? { ...item, quantity: Math.min(quantity, Math.max(0, item.product.availableStock ?? item.product.stock ?? 0)) }
          : item
      )
    );
  };

  const clearCart = () => {
    setCart([]);
  };

  const toggleFavorite = (productId: string) => {
    const wasFavorite = favoritesRef.current.includes(productId);
    const next = wasFavorite ? favoritesRef.current.filter(id => id !== productId) : [...favoritesRef.current, productId];
    const version = ++favoriteMutation.current;
    favoriteVersions.current.set(productId, version);
    applyFavorites(next);
    setFavoriteError(null);
    if (!currentUser) return;
    const uid = currentUser.uid;
    const headers = { 'Content-Type': 'application/json', ...getAuthHeaders() };
    favoriteQueue.current = favoriteQueue.current.then(async () => {
      if (favoriteUser.current !== uid) return;
      try {
        const response = await fetch('/api/user/favorites', {
          method: 'PATCH', headers,
          body: JSON.stringify({ productId, action: wasFavorite ? 'remove' : 'add' }),
        });
        if (!response.ok) throw new Error('favorites');
      } catch {
        if (favoriteUser.current !== uid) return;
        if (favoriteVersions.current.get(productId) === version) {
          const current = favoritesRef.current.filter(id => id !== productId);
          applyFavorites(wasFavorite ? [...current, productId] : current);
        }
        setFavoriteError('تغییر علاقه‌مندی ذخیره نشد. اتصال را بررسی کنید و دوباره تلاش کنید.');
      }
    });
  };

  const isFavorite = (productId: string) => favorites.includes(productId);

  const updateSettings = async (newSettings: Partial<PricingSettings>) => {
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify(newSettings),
      });
      {
        const data = await readApiResponse<{settings: PricingSettings}>(res, 'تنظیمات ذخیره نشد. دوباره تلاش کنید.');
        setSettings(data.settings);
        refreshProducts();
      }
    } catch (e) {
      throw e;
    }
  };

  const updateStoreSettings = updateSettings;

  const addProduct = async (product: Product) => {
    const prodWithId: Product = {
      ...product,
      id: product.id || `ina-prod-${Date.now()}`,
      createdAt: product.createdAt || new Date().toISOString(),
    };
    const res = await fetch('/api/admin/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(prodWithId),
    });
    const savedProduct = await readApiResponse<Product>(res, 'ذخیره محصول در سرور انجام نشد.');
    setProducts((prev) => [savedProduct, ...prev.filter((p) => p.id !== savedProduct.id)]);
    return savedProduct;
  };

  const updateProduct = async (id: string, updates: ProductUpdates) => {
    const res = await fetch(`/api/admin/products/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(updates),
    });
    const savedProduct = await readApiResponse<Product>(res, 'ویرایش محصول در سرور انجام نشد.');
    setProducts((prev) => prev.map((p) => (p.id === id ? savedProduct : p)));
    return savedProduct;
  };

  const updateSingleProductPricing = async (
    productId: string,
    makingChargePercent: number | null,
    profitPercent: number | null,
    discountPercent?: number
  ) => {
    const updates: ProductUpdates = {
      customMakingChargePercent: makingChargePercent,
      customProfitPercent: profitPercent,
      ...(discountPercent !== undefined ? { discountPercent } : {}),
    };
    const res = await fetch(`/api/admin/products/${productId}/pricing`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(updates),
    });
    const data = await readApiResponse<{product: Product}>(res, 'ذخیره قیمت‌گذاری محصول در سرور انجام نشد.');
    setProducts((prev) => prev.map((p) => p.id === productId ? { ...p, ...data.product } : p));
  };

  // Collections: new when there is no id, otherwise an edit. Renaming moves the collection's products too.
  const saveCollection = async (collection: Partial<CollectionInfo>) => {
    const res = await fetch(collection.id ? `/api/admin/collections/${collection.id}` : '/api/admin/collections', {
      method: collection.id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(collection),
    });
    const data = await readApiResponse<CollectionInfo | { collection: CollectionInfo; movedProducts: number }>(res, 'ذخیرهٔ کالکشن انجام نشد.');
    const saved = 'collection' in data ? data.collection : data;
    const previous = collections.find(c => c.id === saved.id);
    setCollections(list => [...list.filter(c => c.id !== saved.id), saved].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)));
    if (previous && previous.name !== saved.name) setProducts(list => list.map(p => p.collection === previous.name ? { ...p, collection: saved.name } : p));
    return saved;
  };

  const deleteCollection = async (id: string) => {
    const res = await fetch(`/api/admin/collections/${id}`, { method: 'DELETE', headers: { ...getAuthHeaders() } });
    await readApiResponse(res, 'حذف کالکشن انجام نشد.');
    setCollections(list => list.filter(c => c.id !== id));
  };

  const reorderCollections = async (ids: string[]) => {
    const res = await fetch('/api/admin/collections/order', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ ids }),
    });
    setCollections(await readApiResponse<CollectionInfo[]>(res, 'تغییر ترتیب کالکشن‌ها انجام نشد.'));
  };

  const deleteProduct = async (id: string) => {
    const res = await fetch(`/api/admin/products/${id}`, {
      method: 'DELETE',
      headers: { ...getAuthHeaders() },
    });
    if (!res.ok) throw new Error('حذف محصول از سرور انجام نشد.');
    setProducts((prev) => prev.filter((p) => p.id !== id));
  };

  return (
    <GoldStoreContext.Provider
      value={{
        goldPrice,
        settings,
        products,
        collections,
        cart,
        favorites,
        activeTab,
        selectedCategory,
        selectedCollection,
        searchQuery,
        selectedLetter: catalogFilters.selectedLetter,
        maxWeight: catalogFilters.maxWeight,
        onlyInStock: catalogFilters.onlyInStock,
        sortBy: catalogFilters.sortBy,
        quickViewProduct,
        isCartOpen,
        isLoading,
        productsLoading,
        productsError,
        setActiveTab,
        setSelectedCategory,
        setSelectedCollection,
        setSearchQuery,
        setSelectedLetter,
        setMaxWeight,
        setOnlyInStock,
        setSortBy,
        resetCatalogFilters,
        openCatalog,
        setQuickViewProduct,
        setIsCartOpen,
        addToCart,
        setCartLockColor,
        removeFromCart,
        updateCartQuantity,
        clearCart,
        toggleFavorite,
        isFavorite,
        refreshGoldPrice,
        refreshProducts,
        updateSettings,
        updateStoreSettings,
        addProduct,
        updateProduct,
        updateSingleProductPricing,
        deleteProduct,
        saveCollection,
        deleteCollection,
        reorderCollections,
        articleSlug,
        openArticle,
        showBlog: Boolean(startData.hasArticles) || activeTab === 'blog',
      }}
    >
      {favoriteError && <div role="alert" className="fixed top-20 inset-x-4 z-[200] mx-auto max-w-lg rounded-xl bg-rose-950 text-white p-3 text-sm shadow-lg flex gap-3 justify-between"><span>{favoriteError}</span><button type="button" aria-label="بستن پیام" onClick={() => setFavoriteError(null)}>×</button></div>}
      {children}
    </GoldStoreContext.Provider>
  );
};

export const useGoldStore = () => {
  const context = useContext(GoldStoreContext);
  if (!context) {
    throw new Error('useGoldStore must be used within a GoldStoreProvider');
  }
  return context;
};
