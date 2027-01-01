import { ORDER_STATUSES, normalizeOrderStatus, canTransitionOrderStatus, canArchiveOrder } from './src/utils/orderWorkflow';
import { createReservationEngine } from './server/reservations';
import { createInventoryPolicy, expireUnreviewedInventory } from './server/inventoryPolicy';
import { cartQuantities, boundedLogDetails } from './server/checkoutSafety';
import { BRS_USER_AGENT, parseBrsGold } from './server/brsGold';
import { GOLD_POLL_INTERVAL_MS } from './server/servixGold';
import { validateReceipt } from './server/receiptValidation';
import express from './server/router';
import type { Request, Response, NextFunction } from 'express';
import type { Store } from './server/storage';
import { createAccounting } from './server/accounting';
import { createNotifications } from './server/notifications';


import crypto from 'crypto';

import { applyProductTexts, PRODUCT_TEXTS_20270101 } from './server/productTexts';
import { RETIRED_COLLECTION_NAMES, INITIAL_COLLECTIONS, INITIAL_PRODUCTS, PEARL_PRODUCTS, PEARL_GOLD_PRODUCTS, LETTER_PRODUCTS, SEA_PRODUCTS, UNCOLLECTED_GOLD_PRODUCTS, GUIDING_STAR_PRODUCT_ID, GUIDING_STAR_PHOTOS, BULLION_COLLECTION, BULLION_PRODUCTS } from './src/data/seedData';
import { GoldHistoryPoint, GoldPriceData, Order, OtherMarketsData, PricingSettings, Product, SystemLogModule, SEASONAL_THEMES } from './src/types';
import { calculateProductPrice, DEFAULT_SETTINGS, isTokenikoMarkupPercent } from './src/utils/pricingEngine';
import { productGoldSale } from './src/utils/accounting';
import { formatJalaliDateTime } from './src/utils/persianFormatter';
import { createAuthStore } from './server/authStore';
import { fullNameError, tidyNamePart } from './src/utils/personName';
import {
  validateString,
  validatePositiveNumber,
  validateInteger,
  validatePercentOrNull,
  validatePhoneNumber,
  validateEmail,
  validatePassword,
} from './server/validation';
import { createLogger } from './server/logger';
import { createDb } from './server/db';
import { defaultLockColor, isLockColor, offersLockColor } from './src/utils/lockColor';
import { cleanFeatures } from './src/utils/productFeatures';
import { MAX_DESCRIPTION_LENGTH } from './src/utils/richText';
import { CollectionError, createCollections } from './server/collections';
import { BlogError, createBlog, postAt } from './server/blog';
import { blogCard } from './src/utils/blog';
import { getTokenikoSnapshot, tokenikoRelayUrl, type TokenikoBar } from './server/tokenikoPrices';
import { PARTNER_GROUPS, RATE_INFO, PartnerQuoteError, barFromRequest, quoteFromRequest } from './server/partnerCalculator';
import { partnerLivePrices } from './server/partnerLivePrices';
import { PartnerOrderError, isPartnerItem, pricePartnerOrder } from './server/partnerOrder';

export function createApp(store: Store, env: Record<string, any>) {
const fetch: typeof globalThis.fetch = env.marketFetch || globalThis.fetch;
const { hashPassword, checkRateLimit, normalizeIranianMobile, isValidIranianMobile, createSessionToken, revokeSessionToken, verifySessionToken, sanitizeUser, findUserByMobile, updateUser, setUserRole, sendSmsOtpCode, verifySmsOtpAndAuthenticate, requestPhoneChangeOtp, verifyPhoneChangeOtp } = createAuthStore(store, env);
const { logger, requestLoggerMiddleware } = createLogger(store);
const { runDbTransaction,
  getAllProductsFromDb,
  getProductByIdFromDb,
  saveProductToDb,
  saveAllProductsToDb,
  deleteProductFromDb,
  getAllOrdersFromDb,
  getOrderByIdOrTrackingFromDb,
  saveOrderToDb: persistOrderToDb,
  deleteOrderFromDb,
  deleteOrdersBulkFromDb,
  getIdempotentOrderFromDb,
  saveIdempotencyKeyToDb,
  seedDatabaseIfEmpty, seedProductsOnce, } = createDb(store);
const app = express();
const accounting = createAccounting(store);
const notifications = createNotifications(store, env);
function saveOrderToDb(order: Order): void {
  persistOrderToDb(order);
  accounting.syncOrder(order);
}
const PORT = 3000;

app.use(express.json({ limit: '4mb' }));
app.use(express.urlencoded({ extended: true, limit: '4mb' }));
app.use(requestLoggerMiddleware);

// --- Auth Utilities & Middlewares ---
interface AuthenticatedRequest extends Request {
  user?: import('./src/types').UserProfile;
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const list: Record<string, string> = {};
  if (!cookieHeader) return list;
  cookieHeader.split(';').forEach((cookie) => {
    const parts = cookie.split('=');
    const key = parts.shift()?.trim();
    if (key) {
      list[key] = decodeURIComponent(parts.join('=') || '').trim();
    }
  });
  return list;
}

function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    let tokenStr = authHeader.slice(7).trim();
    if (tokenStr.startsWith('{')) {
      try {
        const parsed = JSON.parse(tokenStr);
        if (parsed?.token && typeof parsed.token === 'string') {
          tokenStr = parsed.token.trim();
        }
      } catch {}
    }
    if (tokenStr) {
      return tokenStr;
    }
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies.token) {
    return cookies.token.trim();
  }
  return null;
}

function extractAndVerifyUser(req: Request): import('./src/types').UserProfile | null {
  // 1. Check Authorization header
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    let tokenStr = authHeader.slice(7).trim();
    if (tokenStr.startsWith('{')) {
      try {
        const parsed = JSON.parse(tokenStr);
        if (parsed?.token && typeof parsed.token === 'string') {
          tokenStr = parsed.token.trim();
        }
      } catch {}
    }
    if (tokenStr) {
      const verified = verifySessionToken(tokenStr);
      if (verified) return verified;
    }
  }

  // 2. Check HttpOnly Cookie fallback
  const cookies = parseCookies(req.headers.cookie);
  if (cookies.token) {
    const verified = verifySessionToken(cookies.token.trim());
    if (verified) return verified;
  }

  return null;
}

function setAuthCookie(res: Response, token: string): void {
  const isProd = env.NODE_ENV === 'production';
  const maxAgeSeconds = 30 * 24 * 60 * 60; // 30 days
  const cookieVal = `token=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${isProd ? '; Secure' : ''}`;
  res.setHeader('Set-Cookie', cookieVal);
}

function clearAuthCookie(res: Response): void {
  const isProd = env.NODE_ENV === 'production';
  const cookieVal = `token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isProd ? '; Secure' : ''}`;
  res.setHeader('Set-Cookie', cookieVal);
}

const authenticateUser = (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
  const verified = extractAndVerifyUser(req);
  if (verified) {
    req.user = verified;
  }
  next();
};

const requireAuth = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const verified = extractAndVerifyUser(req);
  if (!verified) {
    res.status(401).json({ error: 'لطفاً برای دسترسی به این بخش وارد حساب کاربری خود شوید.' });
    return;
  }
  req.user = verified;
  next();
};

const requireAdminAuth = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const verified = extractAndVerifyUser(req);
  if (!verified) {
    res.status(401).json({ error: 'دسترسی غیرمجاز: لطفاً وارد حساب مدیریت سیستم شوید.' });
    return;
  }
  if (verified.role !== 'admin') {
    res.status(403).json({ error: 'دسترسی غیرمجاز: این عملیات مختص مدیریت سیستم می‌باشد.' });
    return;
  }
  req.user = verified;
  next();
};

app.post('/api/admin/accounting/sync-site', requireAdminAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await runDbTransaction(() => accounting.syncSiteOrders(req.user!.uid));
    res.json({ success: true, result });
  } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'همگام‌سازی سفارش‌های سایت انجام نشد.' }); }
});
app.get('/api/admin/accounting', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    res.json(accounting.snapshot(String(req.query.from || ''), String(req.query.to || ''), String(req.query.channel || '')));
  } catch (error: any) { res.status(error.statusCode || 400).json({ error: error.message }); }
});
app.post('/api/admin/accounting/:action', requireAdminAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await runDbTransaction(() => {
      const orderId = req.params.action === 'complete' ? store.get<any>('accountingSales', String(req.body?.saleId || ''))?.orderId : undefined;
      const before = orderId ? store.get<Order>('orders', orderId)?.status : undefined;
      const outcome = accounting.mutate(req.params.action, req.body, req.user!.uid);
      // Completing from accounting tells the customer, like completing from the orders panel.
      // A replayed request finds the order already completed and sends nothing again.
      const completed = orderId ? store.get<Order>('orders', orderId) : undefined;
      if (completed && before !== completed.status) notifications.recordOrder(completed);
      return outcome;
    });
    productsList = getAllProductsFromDb(); ordersList = getAllOrdersFromDb();
    res.json({ success: true, result });
  } catch (error: any) {
    productsList = getAllProductsFromDb(); ordersList = getAllOrdersFromDb();
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'ثبت حسابداری انجام نشد. دوباره تلاش کنید.' });
  }
});

// In-Memory Database with State Persistence across Server Lifecycles
let currentGoldState: GoldPriceData = {
  pricePerGram: 23387510, // Live 18K Gold Rate from Navasan Tech API (item: 18ayar)
  currency: 'تومان',
  purity: '18 عیار (750)',
  timestamp: new Date().toISOString(),
  jalaliTimestamp: '۱۴۰۵/۰۶/۱۲ - ۱۴:۰۰',
  source: 'سامانه نوسان (Navasan.tech Live API - 18ayar)',
  changePercent: 2.74,
  dailyHigh: 23450000,
  dailyLow: 22761900,
  previousPrice: 22761900,
  isManualOverride: false,
  status: 'live',
  otherMarkets: {
    gold24k: 31183300,
    mesghal: 10131000,
    emamiCoin: 23400000,
    halfCoin: 12000000,
    quarterCoin: 66000000,
    globalOunceUsd: 4423.12,
  },
};


const DEFAULT_SEED_ORDERS: Order[] = [
  {
    id: 'ord-103',
    trackingCode: 'INA-91042',
    customerName: 'مشتری نمونه ۱',
    customerPhone: '09000000001',
    customerAddress: 'تهران، مرکز تحویل و ارسال پستی نمونه',
    contactMethod: 'telegram',
    notes: 'فیش واریز کارت به کارت پیوست شد، لطفاً پس از تایید فاکتور ارسال فرمایید.',
    items: [
      {
        productId: 'inana-ring-diamond',
        productTitle: 'انگشتر سولیتر برلیان اینانا',
        productImage: 'https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=800&q=85',
        weight: 1.150,
        unitPrice: 24500000,
        quantity: 1,
        totalPrice: 24500000,
        goldPriceAtOrder: 23387510,
        makingChargePercent: 22,
      },
    ],
    totalWeight: 1.150,
    totalPrice: 24500000,
    goldPriceAtCheckout: 23387510,
    status: 'در انتظار بررسی',
    paymentMethod: 'card_to_card',
    paymentTrackingNumber: 'TRX-98421463',
    paymentReceiptImage: 'https://images.unsplash.com/photo-1554224155-8d04cb21cd6c?auto=format&fit=crop&w=1200&q=85',
    paymentDate: new Date(Date.now() - 1000 * 60 * 45).toISOString(),
    createdAt: new Date(Date.now() - 1000 * 60 * 45).toISOString(),
  },
  {
    id: 'ord-101',
    trackingCode: 'INA-74921',
    customerName: 'مشتری نمونه ۲',
    customerPhone: '09000000002',
    customerAddress: 'تهران، صندوق پستی نمونه ۲',
    contactMethod: 'telegram',
    notes: 'لطفاً بسته‌بندی هدیه اختصاصی اینانا باشد.',
    items: [
      {
        productId: 'inana-letter-f',
        productTitle: 'پلاک طلا حرف F اینانا',
        productImage: 'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?auto=format&fit=crop&w=800&q=85',
        weight: 0.260,
        unitPrice: 4850000,
        quantity: 1,
        totalPrice: 4850000,
        goldPriceAtOrder: 14850000,
        makingChargePercent: 24,
      },
    ],
    totalWeight: 0.260,
    totalPrice: 4850000,
    goldPriceAtCheckout: 14850000,
    status: 'در حال آماده‌سازی',
    paymentMethod: 'card_to_card',
    paymentTrackingNumber: 'TRX-55102914',
    paymentReceiptImage: 'https://images.unsplash.com/photo-1554224154-26032ffc0d07?auto=format&fit=crop&w=1200&q=85',
    reviewedAt: new Date(Date.now() - 3600 * 1000 * 20).toISOString(),
    createdAt: new Date(Date.now() - 3600 * 1000 * 24).toISOString(),
  },
  {
    id: 'ord-102',
    trackingCode: 'INA-83190',
    customerName: 'مشتری نمونه ۳',
    customerPhone: '09000000003',
    customerAddress: 'تهران، صندوق پستی نمونه ۳',
    contactMethod: 'phone',
    items: [
      {
        productId: 'inana-sig-pendant',
        productTitle: 'مدال سلطنتی زیگورات اینانا',
        productImage: 'https://images.unsplash.com/photo-1599643477877-530eb83abc8e?auto=format&fit=crop&w=800&q=85',
        weight: 2.450,
        unitPrice: 46800000,
        quantity: 1,
        totalPrice: 46800000,
        goldPriceAtOrder: 14850000,
        makingChargePercent: 26,
      },
    ],
    totalWeight: 2.450,
    totalPrice: 46800000,
    goldPriceAtCheckout: 14850000,
    status: 'تأیید شده',
    paymentMethod: 'card_to_card',
    paymentTrackingNumber: 'TRX-10928374',
    paymentReceiptImage: 'https://images.unsplash.com/photo-1554224155-8d04cb21cd6c?auto=format&fit=crop&w=1200&q=85',
    reviewedAt: new Date(Date.now() - 3600 * 1000 * 40).toISOString(),
    createdAt: new Date(Date.now() - 3600 * 1000 * 48).toISOString(),
  },
];

// --- Settings Persistence ---
function saveSettingsToDb(settings: PricingSettings): void { store.set('settings', 'pricing', settings); }
seedDatabaseIfEmpty(INITIAL_PRODUCTS, []);
// Retire the requested collections while retaining every product and its inventory.
if (!store.get('migrations', 'retireUnusedCollections20261024V1')) {
  for (const product of getAllProductsFromDb()) {
    if (RETIRED_COLLECTION_NAMES.includes(product.collection)) {
      store.set('products', product.id, { ...product, collection: '' });
    }
  }
  store.set('migrations', 'retireUnusedCollections20261024V1', true);
}

for (const product of LETTER_PRODUCTS) seedProductsOnce(`letterCatalogV1-${product.id}`, [product]);
for (const product of SEA_PRODUCTS) seedProductsOnce(`seaCatalogV1-${product.id}`, [product]);
for (const product of UNCOLLECTED_GOLD_PRODUCTS) seedProductsOnce(`uncollectedGoldV1-${product.id}`, [product]);
seedProductsOnce('pearlProductsV1', PEARL_PRODUCTS.filter((product) => product.id === 'pearl-p3'));
// Update the existing champagne necklace once; append photos to its current gallery.
if (!store.get('migrations', 'pearlMedusaDetails20261024V1')) {
  const current = store.get<Product>('products', 'pearl-p3');
  const updated = PEARL_PRODUCTS.find(product => product.id === 'pearl-p3')!;
  if (current) {
    store.set('products', current.id, {
      ...current,
      title: updated.title,
      sku: updated.sku,
      pricingMode: updated.pricingMode,
      fixedPrice: updated.fixedPrice,
      description: updated.description,
      features: [...updated.features],
      dimensions: updated.dimensions,
      stock: updated.stock,
      images: [...new Set([...current.images, ...updated.images.filter(image => image.endsWith('.jpeg'))])],
    });
  }
  store.set('migrations', 'pearlMedusaDetails20261024V1', true);
}

seedProductsOnce('pearlClass10V1', PEARL_PRODUCTS.filter((product) => product.id === 'pearl-class10'));
seedProductsOnce('pearlP9V1', PEARL_PRODUCTS.filter((product) => product.id === 'pearl-p9'));
// Add the Istanbul model photo once, preserving all existing gallery and product fields.
if (!store.get('migrations', 'pearlP9ModelPhoto20261027V1')) {
  const current = store.get<Product>('products', 'pearl-p9');
  if (current) {
    store.set('products', current.id, {
      ...current,
      images: [...new Set([...current.images, '/products/pearls/p9-model-20261027.jpeg'])],
    });
  }
  store.set('migrations', 'pearlP9ModelPhoto20261027V1', true);
}

// Append the owner's Istanbul photos once without changing product details or stock.
if (!store.get('migrations', 'pearlP9Gallery20261024V1')) {
  const current = store.get<Product>('products', 'pearl-p9');
  const additions = PEARL_PRODUCTS.find(product => product.id === 'pearl-p9')!.images
    .filter(image => image.startsWith('/products/pearls/p9-20261024-'));
  if (current) {
    store.set('products', current.id, { ...current, images: [...new Set([...current.images, ...additions])] });
  }
  store.set('migrations', 'pearlP9Gallery20261024V1', true);
}

seedProductsOnce('pearlGooshware1V1', PEARL_PRODUCTS.filter((product) => product.id === 'pearl-gooshware1'));
seedProductsOnce('pearlAphroditeV1', PEARL_PRODUCTS.filter((product) => product.id === 'pearl-aphrodite'));
seedProductsOnce('pearlAshkiV1', PEARL_PRODUCTS.filter((product) => product.id === 'pearl-ashki'));
// Apply the owner's catalog correction once, retaining all existing gallery images.
if (!store.get('migrations', 'pearlAshkiDetails20261024V1')) {
  const current = store.get<Product>('products', 'pearl-ashki');
  const updated = PEARL_PRODUCTS.find(product => product.id === 'pearl-ashki')!;
  if (current) {
    store.set('products', current.id, {
      ...current,
      title: updated.title,
      sku: updated.sku,
      pricingMode: updated.pricingMode,
      fixedPrice: updated.fixedPrice,
      description: updated.description,
      features: [...updated.features],
      dimensions: updated.dimensions,
      stock: updated.stock,
      images: [...new Set([...current.images, ...updated.images.filter(image => image.endsWith('.jpeg'))])],
    });
  }
  store.set('migrations', 'pearlAshkiDetails20261024V1', true);
}

seedProductsOnce('pearlShirazA3V1', PEARL_PRODUCTS.filter((product) => product.id === 'pearl-a3'));
seedProductsOnce('pearlTak5V1', PEARL_PRODUCTS.filter((product) => product.id === 'pearl-tak5'));
seedProductsOnce('pearlP6V1', PEARL_PRODUCTS.filter((product) => product.id === 'pearl-p6'));
seedProductsOnce('pearlA3blcwhV1', PEARL_PRODUCTS.filter((product) => product.id === 'pearl-a3blcwh'));
seedProductsOnce('pearlA4V1', PEARL_PRODUCTS.filter((product) => product.id === 'pearl-a4'));
seedProductsOnce('pearlAvizorangeV1', PEARL_PRODUCTS.filter((product) => product.id === 'pearl-avizorange'));
seedProductsOnce('pearlAvizheartV1', PEARL_PRODUCTS.filter((product) => product.id === 'pearl-avizheart'));
// Drop the first Avizheart photo (the file is corrupt); keep the rest of the gallery and product details.
if (!store.get('migrations', 'pearlAvizheartDropPhoto1V1')) {
  const current = store.get<Product>('products', 'pearl-avizheart');
  if (current?.images?.includes('/products/pearls/avizheart-1.jpeg')) {
    store.set('products', current.id, { ...current, images: current.images.filter(image => image !== '/products/pearls/avizheart-1.jpeg') });
  }
  store.set('migrations', 'pearlAvizheartDropPhoto1V1', true);
}
// Replace the gallery of the admin-created locket "ستاره راهنما" with the owner's seven photos
// (the earlier ones were temporary links that expire); every other product field stays as it is.
if (!store.get('migrations', 'guidingStarPhotos20261116V1')) {
  const current = store.get<Product>('products', GUIDING_STAR_PRODUCT_ID);
  if (current) store.set('products', current.id, { ...current, images: [...GUIDING_STAR_PHOTOS] });
  store.set('migrations', 'guidingStarPhotos20261116V1', true);
}
seedProductsOnce('pearlMeshkikhelalV1', PEARL_PRODUCTS.filter((product) => product.id === 'pearl-meshkikhelal'));
seedProductsOnce('pearlDeforangeV1', PEARL_PRODUCTS.filter((product) => product.id === 'pearl-deforange'));
seedProductsOnce('pearlDefmeshkiV1', PEARL_PRODUCTS.filter((product) => product.id === 'pearl-defmeshki'));
seedProductsOnce('pearlGoldA7V1', PEARL_GOLD_PRODUCTS.filter((product) => product.id === 'pearl-gold-a7'));
seedProductsOnce('pearlGoldA7BraceletsV1', PEARL_GOLD_PRODUCTS.filter((product) => product.category === 'دستبند مروارید و طلا'));
// Replace only the original G photo; preserve stock, prices and administrator galleries.
const gBracelet = store.get('products', 'pearl-gold-a7-g');
if (gBracelet?.images?.length === 1 && gBracelet.images[0] === '/products/pearls/a7-g-bracelet-white.webp') {
  store.set('products', gBracelet.id, { ...gBracelet, images: ['/products/pearls/a7-g-bracelet-white-v2.webp'] });
}
applyProductTexts(store, 'productTexts20270101V1', PRODUCT_TEXTS_20270101);
let pricingSettings: PricingSettings = {
  ...(store.get('settings', 'pricing') || DEFAULT_SETTINGS),
  taxPercent: 0,
};
let productsList: Product[] = getAllProductsFromDb();
let ordersList: Order[] = getAllOrdersFromDb();
const holdHours = Math.min(48, Math.max(1, Number(env.UNREVIEWED_ORDER_HOLD_HOURS) || 24));
expireUnreviewedInventory(store, productsList, ordersList, holdHours);
const inventoryPolicy = createInventoryPolicy(store);
function saveProductsToDb(products: Product[]): void { saveAllProductsToDb(products); }
function saveOrdersToDb(orders: Order[]): void { store.replaceMap('orders', new Map(orders.map(o => [o.id, o]))); }
// -------------------------------------------------------------
// Real-time Stock Lock & Concurrency Reservation Engine
// Prevents overselling & race conditions for unique jewelry pieces
// -------------------------------------------------------------
const { stockReservations, getAvailableStock, reserveCart } = createReservationEngine(store, () => productsList);

// Helper to parse numbers from Rial to Toman (1 Toman = 10 Rials)
function parseRialToToman(val: any): number {
  if (typeof val === 'number') return Math.round(val);
  if (!val) return 0;
  const clean = String(val).replace(/<[^>]*>/g, '').replace(/,/g, '').trim();
  const rial = parseFloat(clean);
  if (isNaN(rial)) return 0;
  return Math.round(rial / 10);
}

function parsePercent(val: any): number {
  if (typeof val === 'number') return val;
  if (!val) return 0;
  const isNegative = String(val).includes('class="low"') || String(val).includes('-');
  const clean = String(val).replace(/<[^>]*>/g, '').replace(/%/g, '').replace(/,/g, '').trim();
  const num = parseFloat(clean);
  if (isNaN(num)) return 0;
  return isNegative ? -Math.abs(num) : Math.abs(num);
}

function isCurrentJalaliDate(value: unknown): boolean {
  if (!value) return false;
  const normalized = String(value)
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/-/g, '/');
  const match = normalized.match(/(1[34]\d{2})\/(\d{1,2})\/(\d{1,2})/);
  if (!match) return false;
  const parts = new Intl.DateTimeFormat('en-US-u-ca-persian', {
    timeZone: 'Asia/Tehran', year: 'numeric', month: 'numeric', day: 'numeric',
  }).formatToParts(new Date());
  const current = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return Number(match[1]) === Number(current.year)
    && Number(match[2]) === Number(current.month)
    && Number(match[3]) === Number(current.day);
}

// In-memory cache for TGJU indicator summary table (historical daily records)
currentGoldState = store.get('market', 'gold') || currentGoldState;
const automaticServix = Boolean(env.SERVIX_API_KEY) || env.NODE_ENV === 'production';
if (automaticServix) currentGoldState = { ...currentGoldState, isManualOverride: false, status: currentGoldState.status === 'manual' ? 'cached' : currentGoldState.status };
let cachedTgjuData: any[][] = store.get('market', 'history') || [];
let lastFetchTimestamp = store.get<number>('market', 'fetchedAt') || 0;
let lastHistoryFetchTimestamp = store.get<number>('market', 'historyFetchedAt') || 0;
type HourlyGoldPoint = GoldHistoryPoint & { timestamp: number };
let hourlyGoldHistory: HourlyGoldPoint[] = store.get<HourlyGoldPoint[]>('market', 'hourlyHistory') || [];
const CACHE_LIFETIME_MS = 60 * 60 * 1000; // 1 hour cache (scheduled updates every 1 hour)

async function ensureTgjuHistory(): Promise<any[][]> {
  if (automaticServix) return cachedTgjuData;
  if (cachedTgjuData.length > 0 && Date.now() - lastHistoryFetchTimestamp < CACHE_LIFETIME_MS) {
    return cachedTgjuData;
  }
  try {
    const res = await fetch('https://api.tgju.org/v1/market/indicator/summary-table-data/geram18', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'application/json, text/javascript, */*; q=0.01',
        'X-Requested-With': 'XMLHttpRequest',
      },
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const json = await res.json();
      if (json && Array.isArray(json.data) && json.data.length > 0) {
        cachedTgjuData = json.data;
        lastHistoryFetchTimestamp = Date.now();
        return cachedTgjuData;
      }
    }
  } catch (err) {
    console.warn('Could not fetch TGJU historical table data:', err);
  }
  return cachedTgjuData;
}

function recordHourlyGoldPoint(): void {
  if (!Number.isFinite(currentGoldState.pricePerGram) || currentGoldState.pricePerGram <= 0) return;
  const now = Date.now();
  const hourKey = Math.floor(now / CACHE_LIFETIME_MS);
  // Reading an unchanged price must not rewrite the shared history timestamp.
  // Keep the existing point until its price changes or the next hour begins.
  const existingPoint = hourlyGoldHistory.find((item) => Math.floor(item.timestamp / CACHE_LIFETIME_MS) === hourKey);
  if (existingPoint?.price === currentGoldState.pricePerGram && existingPoint.isEstimated === false) return;
  const point: HourlyGoldPoint = {
    timestamp: now,
    time: new Date(now).toLocaleTimeString('fa-IR', {
      timeZone: 'Asia/Tehran',
      hour: '2-digit',
      minute: '2-digit',
    }),
    date: new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      timeZone: 'Asia/Tehran',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(now)),
    price: currentGoldState.pricePerGram,
    isEstimated: false,
  };
  hourlyGoldHistory = hourlyGoldHistory
    .filter((item) => item.timestamp >= now - 25 * CACHE_LIFETIME_MS && Math.floor(item.timestamp / CACHE_LIFETIME_MS) !== hourKey)
    .concat(point)
    .sort((a, b) => a.timestamp - b.timestamp);
}

async function fetchOtherMarkets(): Promise<OtherMarketsData> {
  const other: OtherMarketsData = {};
  const indicators: Array<{ key: keyof OtherMarketsData; ind: string; isRial: boolean }> = [
    { key: 'gold24k', ind: 'geram24', isRial: true },
    { key: 'mesghal', ind: 'mesghal', isRial: true },
    { key: 'emamiCoin', ind: 'sekeb', isRial: true },
    { key: 'halfCoin', ind: 'nim', isRial: true },
    { key: 'quarterCoin', ind: 'rob', isRial: true },
    { key: 'globalOunceUsd', ind: 'ons', isRial: false },
  ];

  await Promise.allSettled(
    indicators.map(async ({ key, ind, isRial }) => {
      try {
        const res = await fetch(`https://api.tgju.org/v1/market/indicator/summary-table-data/${ind}`, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': 'application/json, text/javascript, */*; q=0.01',
            'X-Requested-With': 'XMLHttpRequest',
          },
          signal: AbortSignal.timeout(3500),
        });
        if (res.ok) {
          const json = await res.json();
          if (json && json.data && json.data[0]) {
            const raw = json.data[0][3];
            if (isRial) {
              other[key] = parseRialToToman(raw);
            } else {
              const clean = String(raw).replace(/,/g, '').trim();
              other[key] = parseFloat(clean) || 0;
            }
          }
        }
      } catch {
        // Silently continue for secondary items
      }
    })
  );

  return other;
}

// Main function to fetch or refresh live gold price from official APIs
async function getOrUpdateGoldPrice(force: boolean = false): Promise<GoldPriceData> {
  if (automaticServix) {
    // The server scheduler owns upstream calls. Page reads, checkouts and admin sync never spend API quota.
    const fresh = currentGoldState.source?.startsWith('Servix') && Date.now() - Date.parse(currentGoldState.timestamp) <= GOLD_POLL_INTERVAL_MS;
    currentGoldState = { ...currentGoldState, isManualOverride: false, status: fresh && currentGoldState.status === 'live' ? 'live' : 'cached' };
    return currentGoldState;
  }
  // If manual override is enabled and not forced by admin sync, respect manual
  if (currentGoldState.isManualOverride && !force) {
    recordHourlyGoldPoint();
    return currentGoldState;
  }

  // Return cached if fresh
  const now = Date.now();
  if (!force && (!env.BRS_API_KEY || store.get('market', 'provider') === 'brs') && now - lastFetchTimestamp < CACHE_LIFETIME_MS && currentGoldState.pricePerGram > 0) {
    if (currentGoldState.status === 'live' && !isCurrentJalaliDate(currentGoldState.jalaliTimestamp)) {
      currentGoldState = {
        ...currentGoldState,
        status: 'cached',
        source: 'آخرین نرخ دریافتی؛ منبع هنوز نرخ امروز را اعلام نکرده است',
      };
    }
    recordHourlyGoldPoint();
    return currentGoldState;
  }

  // BRS is the configured primary provider. Persist attempts to avoid retry storms.
  const brsKey = env.BRS_API_KEY?.trim();
  if (brsKey) {
    lastFetchTimestamp = now;
    store.set('market', 'provider', 'brs');
    try {
      const response = await fetch('https://Api.BrsApi.ir/Market/Gold_Currency.php?key=' + encodeURIComponent(brsKey), {
        headers: { 'User-Agent': BRS_USER_AGENT, 'Accept': 'application/json' },
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      currentGoldState = parseBrsGold(await response.json(), currentGoldState);
    } catch {
      currentGoldState = { ...currentGoldState, status: 'cached' };
      logger.warn('GOLD_PRICE', 'دریافت نرخ BRS ناموفق بود؛ آخرین نرخ حفظ شد و تلاش بعدی یک ساعت دیگر است.');
    }
    recordHourlyGoldPoint();
    return currentGoldState;
  }

  // 2. Fallback Source: TGJU (اتحادیه طلا و جواهر تهران) Live Indicator API
  try {
    const tgjuResponse = await fetch('https://api.tgju.org/v1/market/indicator/summary-table-data/geram18', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'application/json, text/javascript, */*; q=0.01',
        'X-Requested-With': 'XMLHttpRequest',
      },
      signal: AbortSignal.timeout(4500),
    });

    if (tgjuResponse.ok) {
      const json = await tgjuResponse.json();
      if (json && Array.isArray(json.data) && json.data.length > 0) {
        cachedTgjuData = json.data;
        const latest = json.data[0];
        // TGJU columns:
        // [0: Open, 1: Low, 2: High, 3: Close, 4: ChangeRial, 5: Change%, 6: GregorianDate, 7: JalaliDate]
        const openToman = parseRialToToman(latest[0]);
        const lowToman = parseRialToToman(latest[1]);
        const highToman = parseRialToToman(latest[2]);
        const closeToman = parseRialToToman(latest[3]);
        const changePercent = parsePercent(latest[5]);
        const jalaliDate = latest[7] || '';

        // Secondary other markets (24K, Mesghal, Coins)
        const otherMarkets = await fetchOtherMarkets();

        const providerIsCurrent = isCurrentJalaliDate(jalaliDate);
        currentGoldState = {
          pricePerGram: closeToman > 0 ? closeToman : currentGoldState.pricePerGram,
          currency: 'تومان',
          purity: '18 عیار (750)',
          timestamp: new Date().toISOString(),
          jalaliTimestamp: jalaliDate ? `${jalaliDate} - ${new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })}` : formatJalaliDateTime(new Date()),
          source: providerIsCurrent
            ? 'سامانه آنلاین اتحادیه طلا و جواهر (TGJU Live API)'
            : 'آخرین نرخ دریافتی از سامانه اتحادیه طلا و جواهر',
          changePercent: changePercent,
          dailyHigh: highToman > 0 ? highToman : closeToman,
          dailyLow: lowToman > 0 ? lowToman : closeToman,
          previousPrice: openToman > 0 ? openToman : currentGoldState.pricePerGram,
          isManualOverride: false,
          status: providerIsCurrent ? 'live' : 'cached',
          otherMarkets: {
            ...currentGoldState.otherMarkets,
            ...otherMarkets,
          },
        };

        lastFetchTimestamp = now;
        lastHistoryFetchTimestamp = now;
        recordHourlyGoldPoint();
        return currentGoldState;
      }
    }
  } catch (err) {
    console.warn('TGJU live indicator API temporarily unreachable, checking fallback mirror...', err);
  }

  // 3. Fallback Source: GitHub pricedb TGJU real-time mirror
  try {
    const fallbackRes = await fetch('https://raw.githubusercontent.com/margani/pricedb/main/tgju/current/geram18/latest.json', {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(3500),
    });

    if (fallbackRes.ok) {
      const data = await fallbackRes.json();
      const priceToman = parseRialToToman(data.p);
      const highToman = parseRialToToman(data.h);
      const lowToman = parseRialToToman(data.l);

      if (priceToman > 0) {
        currentGoldState = {
          ...currentGoldState,
          pricePerGram: priceToman,
          dailyHigh: highToman || priceToman,
          dailyLow: lowToman || priceToman,
          timestamp: new Date().toISOString(),
          jalaliTimestamp: formatJalaliDateTime(new Date()),
          source: 'پایگاه داده استعلام نرخ رسمی اتحادیه طلا و جواهر (Mirror)',
          status: 'live',
        };
        lastFetchTimestamp = now;
        recordHourlyGoldPoint();
        return currentGoldState;
      }
    }
  } catch (err) {
    console.warn('Fallback mirror error:', err);
  }

  // If all live calls fail, preserve state but flag as cached
  currentGoldState.status = 'cached';
  recordHourlyGoldPoint();
  return currentGoldState;
}

// ----------------------------------------------------
// API ROUTES
// ----------------------------------------------------

// 1. Gold Price Endpoint
app.get('/api/gold-price', async (req: Request, res: Response) => {
  try {
    const goldPrice = await getOrUpdateGoldPrice(false);
    res.json(goldPrice);
  } catch (error) {
    // Graceful fallback to prevent client crash
    res.json(currentGoldState);
  }
});

app.post('/api/gold-price/refresh', requireAdminAuth, async (_req: Request, res: Response) => {
  if (!checkRateLimit('admin_gold_sync', 1, 60 * 60 * 1000).allowed) {
    res.status(429).json({ error: 'بروزرسانی اجباری قیمت هر ساعت یک بار مجاز است.' }); return;
  }
  try {
    const goldPrice = await getOrUpdateGoldPrice(true);
    res.json(goldPrice);
  } catch (error) {
    res.json(currentGoldState);
  }
});

// Manual rate writes are retired; only the authenticated server scheduler supplies the gold rate.
app.post('/api/admin/gold-price', requireAdminAuth, (_req: AuthenticatedRequest, res: Response) => {
  res.status(410).json({ error: 'قیمت طلا فقط از سرویس خودکار دریافت می‌شود؛ ثبت نرخ دستی غیرفعال است.' });
});

// Admin force sync with official API
app.post('/api/admin/gold-price/sync', requireAdminAuth, async (_req: AuthenticatedRequest, res: Response) => {
  if (!checkRateLimit('admin_gold_sync', 1, 60 * 60 * 1000).allowed) {
    res.status(429).json({ error: 'بروزرسانی اجباری قیمت هر ساعت یک بار مجاز است.' }); return;
  }
  try {
    const updated = await getOrUpdateGoldPrice(false);
    res.json({ success: true, goldPrice: updated });
  } catch (error) {
    res.status(500).json({ error: 'خطا در همگام‌سازی با API', current: currentGoldState });
  }
});

// 2. Gold Historical Price Chart Data
app.get('/api/gold-history', async (req: Request, res: Response) => {
  const range = (req.query.range as string) || '7d';

  // Keep the current chart point in sync with the live price endpoint.
  await getOrUpdateGoldPrice(false);

  // Ensure TGJU history table is loaded for historical ranges
  await ensureTgjuHistory();

  const base = currentGoldState.pricePerGram;
  let points: GoldHistoryPoint[] = [];

  if (range === '24h' || range === '1d') {
    if (hourlyGoldHistory.length >= 2) {
      points = hourlyGoldHistory.map(({ timestamp: _timestamp, ...point }) => point);
    } else {
    const hours = ['۰۹:۰۰', '۱۱:۰۰', '۱۳:۰۰', '۱۵:۰۰', '۱۷:۰۰', '۱۹:۰۰', 'اکنون'];
    const low = currentGoldState.dailyLow || Math.round(base * 0.985);
    const high = currentGoldState.dailyHigh || Math.round(base * 1.015);
    const open = currentGoldState.previousPrice || Math.round(base * 0.99);
    const close = base;

    const prices = [
      open,
      Math.round(open + (low - open) * 0.5),
      low,
      Math.round(low + (high - low) * 0.6),
      high,
      Math.round(high - (high - close) * 0.3),
      close,
    ];

    points = hours.map((hour, idx) => ({
      time: hour,
      date: 'امروز',
      price: prices[idx],
      isEstimated: idx < hours.length - 1,
    }));
    }
  } else if (range === '7d') {
    if (cachedTgjuData && cachedTgjuData.length >= 6) {
      const currentDate = String(currentGoldState.jalaliTimestamp || '').split(' - ')[0];
      const slice = cachedTgjuData
        .filter((row) => String(row[7] || row[6] || '') !== currentDate)
        .slice(0, 6)
        .reverse();
      points = slice.map((row) => {
        const rawDate = String(row[7] || row[6] || '');
        const dateShort = rawDate.split('/').slice(1).join('/'); // e.g. 06/07
        return {
          time: dateShort || rawDate,
          date: rawDate || 'روزهای گذشته',
          price: parseRialToToman(row[3]) || Math.round(base * 0.98),
          isEstimated: false,
        };
      });
      // Append today's live price as the 7th point
      points.push({
        time: 'امروز',
        date: currentGoldState.jalaliTimestamp?.split(' - ')[0] || '۱۴۰۵/۰۶/۱۲',
        price: base,
        isEstimated: false,
      });
    } else {
      // Fallback 7 days (synthetic estimation)
      const days = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'امروز'];
      const offsets = [-0.024, -0.018, -0.015, -0.008, 0.003, -0.002, 0];
      points = days.map((day, idx) => ({
        time: day,
        date: `روز ${idx + 1}`,
        price: Math.round(base * (1 + offsets[idx])),
        isEstimated: idx < days.length - 1,
      }));
    }
  } else if (range === '1m') {
    if (cachedTgjuData && cachedTgjuData.length >= 10) {
      const slice = cachedTgjuData.slice(0, 30).reverse();
      const sampled = slice.filter((_, idx) => idx % 4 === 0);
      points = sampled.map((row) => ({
        time: row[7] ? row[7].split('/').slice(1).join('/') : row[6],
        date: row[7] || row[6] || 'ماه گذشته',
        price: parseRialToToman(row[3]) || base,
        isEstimated: false,
      }));
      points.push({
        time: 'امروز',
        date: 'امروز',
        price: base,
        isEstimated: false,
      });
    } else {
      const weeks = ['۴ هفته پیش', '۳ هفته پیش', '۲ هفته پیش', 'هفته گذشته', 'امروز'];
      const offsets = [-0.05, -0.035, -0.02, -0.01, 0];
      points = weeks.map((w, idx) => ({
        time: w,
        date: w,
        price: Math.round(base * (1 + offsets[idx])),
        isEstimated: idx < weeks.length - 1,
      }));
    }
  } else if (range === '3m') {
    if (cachedTgjuData && cachedTgjuData.length >= 20) {
      const slice = cachedTgjuData.slice(0, 90).reverse();
      const sampled = slice.filter((_, idx) => idx % 10 === 0);
      points = sampled.map((row) => ({
        time: row[7] ? row[7].split('/').slice(1).join('/') : row[6],
        date: row[7] || row[6] || '۳ ماه گذشته',
        price: parseRialToToman(row[3]) || base,
        isEstimated: false,
      }));
      points.push({
        time: 'امروز',
        date: 'امروز',
        price: base,
        isEstimated: false,
      });
    } else {
      const months = ['۳ ماه پیش', '۲ ماه پیش', '۱ ماه پیش', 'امروز'];
      const offsets = [-0.09, -0.06, -0.03, 0];
      points = months.map((m, idx) => ({
        time: m,
        date: m,
        price: Math.round(base * (1 + offsets[idx])),
        isEstimated: idx < months.length - 1,
      }));
    }
  } else if (range === '1y') {
    if (cachedTgjuData && cachedTgjuData.length >= 30) {
      const slice = cachedTgjuData.slice(0, 365).reverse();
      const sampled = slice.filter((_, idx) => idx % 35 === 0);
      points = sampled.map((row) => ({
        time: row[7] ? row[7].split('/').slice(1).join('/') : row[6],
        date: row[7] || row[6] || 'یک سال گذشته',
        price: parseRialToToman(row[3]) || base,
        isEstimated: false,
      }));
      points.push({
        time: 'امروز',
        date: 'امروز',
        price: base,
        isEstimated: false,
      });
    } else {
      const periods = ['۱۲ ماه پیش', '۹ ماه پیش', '۶ ماه پیش', '۳ ماه پیش', 'امروز'];
      const offsets = [-0.22, -0.15, -0.08, -0.03, 0];
      points = periods.map((p, idx) => ({
        time: p,
        date: p,
        price: Math.round(base * (1 + offsets[idx])),
        isEstimated: idx < periods.length - 1,
      }));
    }
  }

  if (!points || points.length === 0) {
    const days = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'امروز'];
    const offsets = [-0.024, -0.018, -0.015, -0.008, 0.003, -0.002, 0];
    points = days.map((day, idx) => ({
      time: day,
      date: `روز ${idx + 1}`,
      price: Math.round(base * (1 + offsets[idx])),
      isEstimated: idx < days.length - 1,
    }));
  }


  res.json({ range, points, currentPrice: base });
});

// 3. Products Endpoints
const tokenikoSnapshot = () => getTokenikoSnapshot(env.tokenikoFetch || globalThis.fetch, tokenikoRelayUrl(env.TOKENIKO_RELAY_URL));
const usesTokeniko = (product: Product) => product.pricingMode === 'tokeniko' || collections.priceSourceFor(product.collection) === 'tokeniko';

// A product may sell one of Tokeniko's bars or its silver granules (ساچمه).
const tokenikoItem = (snapshot: Awaited<ReturnType<typeof tokenikoSnapshot>> | undefined, id: unknown) => {
  const key = String(id).toLowerCase();
  return snapshot?.bars.get(key) ?? snapshot?.granules.get(key);
};

function pricedProduct(product: Product, snapshot?: Awaited<ReturnType<typeof tokenikoSnapshot>>): Product {
  if (!usesTokeniko(product)) return product;
  const belongs = collections.priceSourceFor(product.collection) === 'tokeniko';
  const bar = belongs && product.pricingMode === 'tokeniko' && product.tokenikoId
    ? tokenikoItem(snapshot, product.tokenikoId) : undefined;
  return {
    ...product,
    pricingMode: 'tokeniko',
    tokenikoQuote: bar && snapshot ? { priceRial: bar.priceRial, expiresAt: snapshot.expiresAt } : null,
  };
}

function presentProduct(product: Product, snapshot?: Awaited<ReturnType<typeof tokenikoSnapshot>>) {
  const publicProduct = pricedProduct(product, snapshot);
  const calc = calculateProductPrice(publicProduct, currentGoldState.pricePerGram, pricingSettings);
  return { ...publicProduct, availableStock: getAvailableStock(product), calculatedPrice: calc.finalPrice, priceBreakdown: calc };
}

app.get('/api/products', async (_req: Request, res: Response) => {
  const [, snapshot] = await Promise.all([
    getOrUpdateGoldPrice(),
    productsList.some(usesTokeniko) ? tokenikoSnapshot() : undefined,
  ]);
  res.json(productsList.map(product => presentProduct(product, snapshot)));
});

app.get('/api/products/:id', async (req: Request, res: Response) => {
  await getOrUpdateGoldPrice();
  const product = productsList.find((p) => p.id === req.params.id || p.slug === req.params.id);
  if (!product) {
    res.status(404).json({ error: 'محصول یافت نشد' });
    return;
  }
  res.json(presentProduct(product, usesTokeniko(product) ? await tokenikoSnapshot() : undefined));
});

app.get('/api/user/favorites', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const favorites = store.get<string[]>('favorites', req.user!.uid) || [];
  res.json({ favorites });
});

app.patch('/api/user/favorites', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const { productId, action } = req.body;
  if (typeof productId !== 'string' || productId.length > 120 || !['add', 'remove'].includes(action) || (action === 'add' && !productsList.some(p => p.id === productId))) {
    res.status(400).json({ error: 'محصول یا عملیات علاقه‌مندی نامعتبر است.' }); return;
  }
  const favorites = new Set<string>(store.get('favorites', req.user!.uid) || []);
  if (action === 'add') favorites.add(productId); else favorites.delete(productId);
  if (favorites.size > 200) { res.status(400).json({ error: 'حداکثر ۲۰۰ محصول قابل ذخیره است.' }); return; }
  store.set('favorites', req.user!.uid, [...favorites]);
  res.json({ success: true, favorites: [...favorites] });
});

app.put('/api/user/favorites', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const favorites: string[] | null = Array.isArray(req.body?.favorites)
    ? [...new Set<string>(req.body.favorites.filter((id: unknown): id is string => typeof id === 'string' && id.length <= 120))].slice(0, 200)
    : null;
  if (!favorites) {
    res.status(400).json({ error: 'فهرست علاقه‌مندی‌ها نامعتبر است.' });
    return;
  }
  const validProductIds = new Set(productsList.map((product) => product.id));
  const validated = favorites.filter((id) => validProductIds.has(id));
  store.set('favorites', req.user!.uid, validated);
  res.json({ favorites: validated });
});

// Compatibility endpoints only validate drafts. Inventory is held at payment quote creation.
function reserveDraft(req: AuthenticatedRequest, res: Response, items: unknown) {
  if (!checkRateLimit(`reserve_cart_${req.user!.uid}`, 15, 60000).allowed) {
    res.status(429).json({ error: 'درخواست رزرو بیش از حد مجاز است.' }); return;
  }
  try {
    for (const [id, quantity] of cartQuantities(items)) {
      const product = productsList.find(p => p.id === id);
      const own = (stockReservations.get(id) || []).filter(r => r.userId === `usr_${req.user!.uid}`).map(r => r.reservationId || `cart_${r.userId}`);
      if (!product || getAvailableStock(product, own) < quantity) throw new Error('موجودی یکی از محصولات سبد کافی نیست. لطفاً سبد را بررسی کنید.');
    }
    res.json({ success: true, reserved: false });
  } catch (error: any) { res.status(error.statusCode || 409).json({ error: error.message }); }
}
app.post('/api/cart/reserve-batch', requireAuth, (req: AuthenticatedRequest, res: Response) => reserveDraft(req, res, req.body.items));
app.post('/api/cart/reserve', requireAuth, (req: AuthenticatedRequest, res: Response) => reserveDraft(req, res, [{ productId: req.body.productId, quantity: req.body.quantity }]));
app.post('/api/cart/release-reservation', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  // Public release can release only the authenticated user's draft, never a paid quote.
  const draftId = `cart_usr_${req.user!.uid}`;
  for (const [id, list] of stockReservations) {
    const remaining = list.filter(r => (r.reservationId || `cart_${r.userId}`) !== draftId);
    if (remaining.length) stockReservations.set(id, remaining); else stockReservations.delete(id);
  }
  res.json({ success: true });
});

// Product photos are uploaded one at a time as soon as they are picked, so a product can have
// many photos without one big request. The photo is moved to object storage before the reply,
// and the reply carries its permanent /media/products/ address.
const MAX_PRODUCT_PHOTOS = 100;
app.post('/api/admin/uploads', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  const image = req.body?.image;
  if (typeof image !== 'string' || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(image) || image.length > 4_000_000) {
    res.status(400).json({ error: 'عکس معتبر نیست. یک عکس JPG، PNG یا WebP انتخاب کنید.' });
    return;
  }
  // Uploaded photos already moved to storage only keep a short address; drop those older than a day.
  const dayAgo = Date.now() - 86_400_000;
  for (const [id, record] of store.map<{ image: string; createdAt: number }>('uploads')) {
    if (record.createdAt < dayAgo && !record.image.startsWith('data:')) store.map('uploads').delete(id);
  }
  store.set('uploads', `upload-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`, { image, createdAt: Date.now() });
  res.json({ url: image });
});

function tokenikoBindingError(mode: unknown, collectionName: unknown, sourceId: unknown): string | undefined {
  const source = collections.priceSourceFor(collectionName);
  if ((mode === 'tokeniko') !== (source === 'tokeniko')) return 'محصول توکنیکو فقط در کالکشن با منبع قیمت توکنیکو ثبت می‌شود.';
  if (mode === 'tokeniko' && (typeof sourceId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sourceId))) {
    return 'شمش را از فهرست توکنیکو انتخاب کنید.';
  }
}

function tokenikoProductFields(bar: TokenikoBar): Partial<Product> {
  return {
    tokenikoId: bar.id, weight: bar.grams, purity: `${bar.fineness} از ۱۰۰۰`,
    category: bar.metal === 'gold' ? 'شمش طلا' : 'شمش نقره',
    customMakingChargePercent: 0, customProfitPercent: null,
    pearlPrice: 0, additionalCost: 0, stoneCost: 0, discountPercent: 0,
  };
}

app.get('/api/admin/tokeniko/bars', requireAdminAuth, async (_req: AuthenticatedRequest, res: Response) => {
  const snapshot = await tokenikoSnapshot();
  if (!snapshot.expiresAt) {
    res.status(503).json({ error: `فهرست قیمت توکنیکو در دسترس نیست. ${snapshot.error || ''} چند ثانیه دیگر دوباره تلاش کنید.`.replace(/\s+/g, ' ') });
    return;
  }
  res.json([...snapshot.bars.values(), ...snapshot.granules.values()].map(bar => {
    const tokenikoQuote = { priceRial: bar.priceRial, expiresAt: snapshot.expiresAt };
    return {
      id: bar.id, title: bar.title, metal: bar.metal, grams: bar.grams, fineness: bar.fineness, tokenikoQuote,
      finalPrice: calculateProductPrice({ pricingMode: 'tokeniko', tokenikoQuote }, 0).finalPrice,
    };
  }));
});

app.post('/api/admin/products', requireAdminAuth, async (req: AuthenticatedRequest, res: Response) => {
  const titleVal = validateString(req.body.title || 'محصول جدید اینانا', 'عنوان محصول', 2, 150);
  if (!titleVal.isValid) {
    res.status(400).json({ error: titleVal.error });
    return;
  }

  if (req.body.pricingMode !== undefined && !['gold', 'fixed', 'tokeniko'].includes(req.body.pricingMode)) {
    res.status(400).json({ error: 'نوع قیمت‌گذاری معتبر نیست.' });
    return;
  }
  const mode = req.body.pricingMode ?? 'gold';
  const collectionName = req.body.collection ? String(req.body.collection).trim().slice(0, 80) : 'INANA SIGNATURE';
  const bindingError = tokenikoBindingError(mode, collectionName, req.body.tokenikoId);
  if (bindingError) { res.status(400).json({ error: bindingError }); return; }
  const tokenikoMarkupPercent = req.body.tokenikoMarkupPercent;
  if (mode === 'tokeniko' && tokenikoMarkupPercent !== undefined && !isTokenikoMarkupPercent(tokenikoMarkupPercent)) {
    res.status(400).json({ error: 'درصد روی قیمت توکنیکو باید عددی بین ۰ تا ۱۰۰ باشد.' });
    return;
  }
  const snapshot = mode === 'tokeniko' ? await tokenikoSnapshot() : undefined;
  const bar = tokenikoItem(snapshot, req.body.tokenikoId);
  if (mode === 'tokeniko' && !bar) { res.status(400).json({ error: 'شناسهٔ شمش در فهرست قیمت توکنیکو پیدا نشد. فهرست را تازه کنید.' }); return; }
  const isFixedPrice = mode === 'fixed';
  const pearlPriceVal = validateInteger(req.body.pearlPrice ?? 0, 'قیمت ثابت مروارید', 0, 1_000_000_000);
  if (!pearlPriceVal.isValid) {
    res.status(400).json({ error: pearlPriceVal.error }); return;
  }
  const fixedPriceVal = isFixedPrice
    ? validatePositiveNumber(req.body.fixedPrice, 'قیمت ثابت', 1, 1_000_000_000)
    : null;
  if (fixedPriceVal && !fixedPriceVal.isValid) {
    res.status(400).json({ error: fixedPriceVal.error });
    return;
  }
  const weightVal = isFixedPrice
    ? null
    : validatePositiveNumber(req.body.weight || 1.0, 'وزن طلا', 0.01, 5000);
  if (weightVal && !weightVal.isValid) {
    res.status(400).json({ error: weightVal.error });
    return;
  }

  const stockVal = validateInteger(req.body.stock !== undefined ? req.body.stock : 3, 'موجودی انبار', 0, 100000);
  if (!stockVal.isValid) {
    res.status(400).json({ error: stockVal.error });
    return;
  }

  const makingChargeVal = validatePercentOrNull(req.body.customMakingChargePercent, 'اجرت ساخت', 0, 100);
  if (!makingChargeVal.isValid) {
    res.status(400).json({ error: makingChargeVal.error });
    return;
  }

  const profitVal = validatePercentOrNull(req.body.customProfitPercent, 'درصد سود', 0, 50);
  if (!profitVal.isValid) {
    res.status(400).json({ error: profitVal.error });
    return;
  }

  const discountVal = validatePercentOrNull(req.body.discountPercent || 0, 'درصد تخفیف', 0, 90);
  if (!discountVal.isValid) {
    res.status(400).json({ error: discountVal.error });
    return;
  }

  if (String(req.body.description ?? '').length > MAX_DESCRIPTION_LENGTH) {
    res.status(400).json({ error: 'توضیحات محصول خیلی بلند است؛ حداکثر ۱۰٬۰۰۰ نویسه.' }); return;
  }

  const newProduct: Product = {
    id: `ina-prod-${Date.now()}`,
    title: titleVal.value,
    slug: req.body.slug ? String(req.body.slug).trim().slice(0, 100) : `product-${Date.now()}`,
    category: req.body.category ? String(req.body.category).trim().slice(0, 50) : 'پلاک طلا',
    collection: collectionName,
    pricingMode: mode,
    fixedPrice: isFixedPrice ? Math.round(fixedPriceVal!.value) : undefined,
    pearlPrice: isFixedPrice ? 0 : pearlPriceVal.value,
    weight: isFixedPrice ? 0 : Number(weightVal!.value.toFixed(3)),
    purity: req.body.purity ? String(req.body.purity).trim().slice(0, 30) : isFixedPrice ? 'مروارید' : '18 عیار',
    customMakingChargePercent: isFixedPrice ? 0 : makingChargeVal.value,
    customProfitPercent: isFixedPrice ? 0 : profitVal.value,
    additionalCost: Math.max(0, Number(req.body.additionalCost) || 0),
    stoneCost: Math.max(0, Number(req.body.stoneCost) || 0),
    discountPercent: discountVal.value ?? 0,
    images: Array.isArray(req.body.images) && req.body.images.length > 0 ? req.body.images.slice(0, MAX_PRODUCT_PHOTOS) : [
      'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?auto=format&fit=crop&w=800&q=85',
    ],
    description: req.body.description ? String(req.body.description) : isFixedPrice ? 'توضیحات محصول مرواریدی' : 'توضیحات محصول طلای لوکس اینانا',
    features: cleanFeatures(req.body.features),
    dimensions: req.body.dimensions ? String(req.body.dimensions).slice(0, 100) : 'استاندارد',
    sku: req.body.sku ? String(req.body.sku).trim().slice(0, 50) : `INA-${Math.floor(1000 + Math.random() * 9000)}`,
    stock: stockVal.value,
    isNewArrival: Boolean(req.body.isNewArrival),
    isBestSeller: Boolean(req.body.isBestSeller),
    isFeatured: Boolean(req.body.isFeatured),
    letter: req.body.letter ? String(req.body.letter).slice(0, 10) : undefined,
    createdAt: new Date().toISOString(),
    ...(bar ? { ...tokenikoProductFields(bar), tokenikoMarkupPercent } : {}),
  };

  productsList.unshift(newProduct);
  saveProductsToDb(productsList);
  logger.security('ADMIN', `ثبت محصول جدید توسط مدیر: ${newProduct.title} (${newProduct.sku})`, {
    admin: req.user?.email,
    productId: newProduct.id,
    sku: newProduct.sku,
  });
  res.status(201).json(bar ? presentProduct(newProduct, snapshot) : newProduct);
});

app.put('/api/admin/products/:id', requireAdminAuth, async (req: AuthenticatedRequest, res: Response) => {
  const index = productsList.findIndex((p) => p.id === req.params.id);
  if (index === -1) {
    res.status(404).json({ error: 'محصول یافت نشد' });
    return;
  }

  if (req.body.title !== undefined) {
    const tVal = validateString(req.body.title, 'عنوان محصول', 2, 150);
    if (!tVal.isValid) {
      res.status(400).json({ error: tVal.error });
      return;
    }
  }

  const nextPricingMode = req.body.pricingMode ?? productsList[index].pricingMode ?? 'gold';
  if (!['gold', 'fixed', 'tokeniko'].includes(nextPricingMode)) {
    res.status(400).json({ error: 'نوع قیمت‌گذاری معتبر نیست.' });
    return;
  }
  const nextCollection = req.body.collection ?? productsList[index].collection;
  const nextSourceId = req.body.tokenikoId ?? productsList[index].tokenikoId;
  const bindingError = tokenikoBindingError(nextPricingMode, nextCollection, nextSourceId);
  if (bindingError) { res.status(400).json({ error: bindingError }); return; }
  const tokenikoMarkupPercent = req.body.tokenikoMarkupPercent;
  if (nextPricingMode === 'tokeniko' && tokenikoMarkupPercent !== undefined && !isTokenikoMarkupPercent(tokenikoMarkupPercent)) {
    res.status(400).json({ error: 'درصد روی قیمت توکنیکو باید عددی بین ۰ تا ۱۰۰ باشد.' });
    return;
  }
  const snapshot = nextPricingMode === 'tokeniko' ? await tokenikoSnapshot() : undefined;
  const bar = tokenikoItem(snapshot, nextSourceId);
  if (nextPricingMode === 'tokeniko' && !bar && (productsList[index].pricingMode !== 'tokeniko' || nextSourceId !== productsList[index].tokenikoId)) {
    res.status(400).json({ error: 'شناسهٔ شمش در فهرست قیمت توکنیکو پیدا نشد. فهرست را تازه کنید.' }); return;
  }
  const nextFixedPrice = req.body.fixedPrice ?? productsList[index].fixedPrice;
  const pearlPriceVal = validateInteger(req.body.pearlPrice !== undefined ? req.body.pearlPrice : productsList[index].pearlPrice ?? 0, 'قیمت ثابت مروارید', 0, 1_000_000_000);
  if (!pearlPriceVal.isValid) {
    res.status(400).json({ error: pearlPriceVal.error }); return;
  }
  if (nextPricingMode === 'fixed') {
    const priceVal = validatePositiveNumber(nextFixedPrice, 'قیمت ثابت', 1, 1_000_000_000);
    if (!priceVal.isValid) {
      res.status(400).json({ error: priceVal.error });
      return;
    }
  }
  if (req.body.weight !== undefined && nextPricingMode !== 'fixed') {
    const wVal = validatePositiveNumber(req.body.weight, 'وزن طلا', 0.01, 5000);
    if (!wVal.isValid) {
      res.status(400).json({ error: wVal.error });
      return;
    }
  }
  if (nextPricingMode === 'gold' && Number(req.body.weight ?? productsList[index].weight) <= 0) {
    res.status(400).json({ error: 'برای محصول طلا وزن معتبر لازم است.' });
    return;
  }

  if (req.body.stock !== undefined) {
    if (!Number.isInteger(req.body.expectedStock) || req.body.expectedStock !== productsList[index].stock) {
      res.status(409).json({ error: 'موجودی این محصول تغییر کرده است. موجودی تازه را بررسی کنید و فرم ویرایش را دوباره باز کنید.', currentStock: productsList[index].stock });
      return;
    }
    const sVal = validateInteger(req.body.stock, 'موجودی انبار', 0, 100000);
    if (!sVal.isValid) {
      res.status(400).json({ error: sVal.error });
      return;
    }
  }

  if (String(req.body.description ?? '').length > MAX_DESCRIPTION_LENGTH) {
    res.status(400).json({ error: 'توضیحات محصول خیلی بلند است؛ حداکثر ۱۰٬۰۰۰ نویسه.' }); return;
  }

  const { expectedStock: _expectedStock, tokenikoQuote: _tokenikoQuote, tokenikoId: _tokenikoId, ...updates } = req.body;
  productsList[index] = {
    ...productsList[index],
    ...updates,
    title: req.body.title ? String(req.body.title).trim() : productsList[index].title,
    pricingMode: nextPricingMode,
    tokenikoId: nextPricingMode === 'tokeniko' ? nextSourceId : undefined,
    tokenikoMarkupPercent: nextPricingMode === 'tokeniko' ? tokenikoMarkupPercent ?? productsList[index].tokenikoMarkupPercent : undefined,
    fixedPrice: nextPricingMode === 'fixed' ? Math.round(Number(nextFixedPrice)) : undefined,
    pearlPrice: nextPricingMode === 'fixed' ? 0 : pearlPriceVal.value,
    weight: nextPricingMode === 'fixed' ? 0 : req.body.weight !== undefined ? Number(Number(req.body.weight).toFixed(3)) : productsList[index].weight,
    customMakingChargePercent:
      nextPricingMode === 'fixed' ? 0 : req.body.customMakingChargePercent !== undefined
        ? req.body.customMakingChargePercent === '' || req.body.customMakingChargePercent === null
          ? null
          : Math.min(100, Math.max(0, Number(req.body.customMakingChargePercent)))
        : nextPricingMode === 'fixed' ? 0 : productsList[index].customMakingChargePercent,
    customProfitPercent:
      nextPricingMode === 'fixed' ? 0 : req.body.customProfitPercent !== undefined
        ? req.body.customProfitPercent === '' || req.body.customProfitPercent === null
          ? null
          : Math.min(50, Math.max(0, Number(req.body.customProfitPercent)))
        : nextPricingMode === 'fixed' ? 0 : productsList[index].customProfitPercent,
    discountPercent:
      req.body.discountPercent !== undefined
        ? Math.min(90, Math.max(0, Number(req.body.discountPercent)))
        : productsList[index].discountPercent,
    stock: req.body.stock !== undefined ? Math.max(0, Number(req.body.stock)) : productsList[index].stock,
    description: req.body.description !== undefined ? String(req.body.description ?? '') : productsList[index].description,
    features: req.body.features !== undefined ? cleanFeatures(req.body.features) : productsList[index].features,
    ...(bar ? tokenikoProductFields(bar) : {}),
  };

  // Availability and pricing are calculated by the server, never persisted from an admin form.
  delete productsList[index].availableStock;
  delete productsList[index].tokenikoQuote;
  delete (productsList[index] as any).calculatedPrice;
  delete (productsList[index] as any).priceBreakdown;
  saveProductsToDb(productsList);
  logger.security('ADMIN', `ویرایش محصول توسط مدیر: ${productsList[index].title}`, {
    admin: req.user?.email,
    productId: productsList[index].id,
  });
  const updatedProduct = productsList[index];
  res.json(nextPricingMode === 'tokeniko' ? presentProduct(updatedProduct, snapshot) : { ...updatedProduct, availableStock: getAvailableStock(updatedProduct) });
});

// Dedicated fast endpoint to directly update making charge & profit on a specific gold product
app.patch('/api/admin/products/:id/pricing', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  const index = productsList.findIndex((p) => p.id === req.params.id);
  if (index === -1) {
    res.status(404).json({ error: 'محصول یافت نشد' });
    return;
  }

  const { customMakingChargePercent, customProfitPercent, discountPercent } = req.body;

  if (usesTokeniko(productsList[index])) {
    res.status(400).json({ error: 'درصد روی قیمت توکنیکو را از فرم ویرایش محصول تغییر دهید.' });
    return;
  }

  if (customMakingChargePercent !== undefined) {
    productsList[index].customMakingChargePercent =
      customMakingChargePercent === null || customMakingChargePercent === ''
        ? null
        : Math.min(100, Math.max(0, Number(customMakingChargePercent)));
  }

  if (customProfitPercent !== undefined) {
    productsList[index].customProfitPercent =
      customProfitPercent === null || customProfitPercent === ''
        ? null
        : Math.min(50, Math.max(0, Number(customProfitPercent)));
  }

  if (discountPercent !== undefined) {
    productsList[index].discountPercent = Math.min(90, Math.max(0, Number(discountPercent) || 0));
  }

  saveProductsToDb(productsList);
  const calc = calculateProductPrice(productsList[index], currentGoldState.pricePerGram, pricingSettings);
  res.json({
    success: true,
    product: productsList[index],
    calculatedPrice: calc.finalPrice,
    priceBreakdown: calc,
  });
});

// Purchase cost typed in the product form. Kept only in the books, never on the public product.
app.get('/api/admin/products/:id/purchase-cost', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  const product = store.get<Product>('products', req.params.id);
  if (!product) { res.status(404).json({ error: 'محصول یافت نشد' }); return; }
  res.json(accounting.productPurchaseCost(product));
});
app.put('/api/admin/products/:id/purchase-cost', requireAdminAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await runDbTransaction(() => {
      const product = store.get<Product>('products', req.params.id);
      if (!product) throw Object.assign(new Error('محصول یافت نشد'), { statusCode: 404 });
      return accounting.setProductPurchaseCost(product, req.body, req.user!.uid);
    });
    res.json({ success: true, result });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'ثبت قیمت خرید در حسابداری انجام نشد.' });
  }
});

app.delete('/api/admin/products/:id', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  const index = productsList.findIndex((p) => p.id === req.params.id);
  if (index === -1) {
    res.status(404).json({ error: 'محصول یافت نشد' });
    return;
  }
  const deleted = productsList.splice(index, 1);
  deleteProductFromDb(deleted[0].id);
  saveProductsToDb(productsList);
  logger.security('ADMIN', `حذف محصول توسط مدیر: ${deleted[0].title} (${deleted[0].id})`, {
    admin: req.user?.email,
    productId: deleted[0].id,
  });
  res.json({ success: true, deleted: deleted[0] });
});

// Non-admin customers cannot modify, create or delete products (Protected)
app.post('/api/products', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  res.status(403).json({ error: 'دسترسی غیرمجاز: ایجاد محصول صرفاً مختص مدیر است.' });
});
app.put('/api/products/:id', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  res.status(403).json({ error: 'دسترسی غیرمجاز: ویرایش محصول صرفاً مختص مدیر است.' });
});
app.delete('/api/products/:id', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  res.status(403).json({ error: 'دسترسی غیرمجاز: حذف محصول صرفاً مختص مدیر است.' });
});

// 4. Collections & Categories
const collections = createCollections(store, INITIAL_COLLECTIONS);
// Add the owner's new bars once, when the bullion collection exists and no product sells the same bar yet.
if (collections.priceSourceFor(BULLION_COLLECTION) === 'tokeniko') {
  for (const bar of BULLION_PRODUCTS) {
    seedProductsOnce(`bullionV1-${bar.id}`, productsList.some(product => product.tokenikoId === bar.tokenikoId) ? [] : [bar]);
  }
  productsList = getAllProductsFromDb();
}
app.get('/api/collections', (_req: Request, res: Response) => {
  res.json(collections.list());
});
const collectionAction = (action: (req: AuthenticatedRequest) => unknown, log: string) => (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = action(req);
    logger.security('ADMIN', log, { admin: req.user?.email, collectionId: req.params.id });
    res.json(result);
  } catch (error: any) {
    if (error instanceof CollectionError) { res.status(error.status).json({ error: error.message }); return; }
    throw error;
  }
};
app.post('/api/admin/collections', requireAdminAuth, collectionAction(req => {
  if (req.body?.priceSource === 'tokeniko' && productsList.some(product => product.collection === String(req.body.name || '').trim().slice(0, 40).toUpperCase())) {
    throw new CollectionError('برای کالکشن توکنیکو نامی انتخاب کنید که محصولی به آن وابسته نیست.', 409);
  }
  return collections.add(req.body || {});
}, 'افزودن کالکشن توسط مدیر'));
app.put('/api/admin/collections/order', requireAdminAuth, collectionAction(req => collections.reorder(req.body?.ids), 'تغییر ترتیب کالکشن‌ها توسط مدیر'));
app.put('/api/admin/collections/:id', requireAdminAuth, collectionAction(req => {
  const result = collections.update(String(req.params.id), req.body || {}, productsList);
  return result;
}, 'ویرایش کالکشن توسط مدیر'));
app.delete('/api/admin/collections/:id', requireAdminAuth, collectionAction(req => { collections.remove(String(req.params.id), productsList); return { success: true }; }, 'حذف کالکشن توسط مدیر'));

// Blog: visitors read published articles; drafts are only in the admin's own list.
const blog = createBlog(store);
app.get('/api/blog', (req: Request, res: Response) => {
  const posts = blog.published();
  // The server reads whole articles once to write them into pages and the sitemap.
  res.json(req.query.full === '1' ? posts : posts.map(blogCard));
});
app.get('/api/blog/:slug', (req: Request, res: Response) => {
  const posts = blog.published();
  const post = postAt(posts, String(req.params.slug));
  if (!post) { res.status(404).json({ error: 'مقاله پیدا نشد.' }); return; }
  res.json({ post, more: posts.filter(other => other.id !== post.id).slice(0, 3).map(blogCard) });
});
const blogAction = (action: (req: AuthenticatedRequest) => unknown, log: string) => (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = action(req);
    logger.security('ADMIN', log, { admin: req.user?.email, postId: req.params.id });
    res.json(result);
  } catch (error: any) {
    if (error instanceof BlogError) { res.status(error.status).json({ error: error.message }); return; }
    throw error;
  }
};
app.get('/api/admin/blog', requireAdminAuth, (_req: Request, res: Response) => { res.json(blog.all()); });
app.post('/api/admin/blog', requireAdminAuth, blogAction(req => blog.add(req.body || {}), 'افزودن مقاله توسط مدیر'));
app.put('/api/admin/blog/:id', requireAdminAuth, blogAction(req => blog.update(String(req.params.id), req.body || {}), 'ویرایش مقاله توسط مدیر'));
app.delete('/api/admin/blog/:id', requireAdminAuth, blogAction(req => blog.remove(String(req.params.id)), 'حذف مقاله توسط مدیر'));

// 5. Settings
app.get('/api/settings', (_req: Request, res: Response) => {
  res.json(pricingSettings);
});

app.put('/api/admin/settings', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  const makingVal = validatePositiveNumber(req.body.globalMakingChargePercent ?? pricingSettings.globalMakingChargePercent, 'اجرت ساخت پایه', 0, 100);
  const profitVal = validatePositiveNumber(req.body.profitPercent ?? pricingSettings.profitPercent, 'درصد سود پایه', 0, 50);
  const fixedVal = validatePositiveNumber(req.body.fixedCost ?? pricingSettings.fixedCost, 'هزینه بسته‌بندی و ارسال', 0, 100_000_000);

  if (!makingVal.isValid || !profitVal.isValid || !fixedVal.isValid) {
    res.status(400).json({ error: makingVal.error || profitVal.error || fixedVal.error });
    return;
  }

  pricingSettings = {
    ...pricingSettings,
    ...req.body,
    globalMakingChargePercent: Number(makingVal.value),
    profitPercent: Number(profitVal.value),
    taxPercent: 0,
    fixedCost: Math.round(Number(fixedVal.value)),
    bankCardNumber: req.body.bankCardNumber !== undefined ? String(req.body.bankCardNumber).trim().slice(0, 30) : pricingSettings.bankCardNumber,
    bankCardHolder: req.body.bankCardHolder !== undefined ? String(req.body.bankCardHolder).trim().slice(0, 100) : pricingSettings.bankCardHolder,
    bankName: req.body.bankName !== undefined ? String(req.body.bankName).trim().slice(0, 50) : pricingSettings.bankName,
    bankSheba: req.body.bankSheba !== undefined ? String(req.body.bankSheba).trim().slice(0, 40) : pricingSettings.bankSheba,
    seasonalTheme: req.body.seasonalTheme !== undefined ? ((SEASONAL_THEMES as readonly string[]).includes(req.body.seasonalTheme) ? req.body.seasonalTheme : null) : pricingSettings.seasonalTheme ?? null,
  };
  saveSettingsToDb(pricingSettings);
  logger.security('ADMIN', `ویرایش تنظیمات مالی و فرمول طلا توسط مدیر`, {
    admin: req.user?.email,
    settings: {
      globalMakingChargePercent: pricingSettings.globalMakingChargePercent,
      profitPercent: pricingSettings.profitPercent,
    },
  });
  res.json({ success: true, settings: pricingSettings });
});

// 6. Orders (Server-Side Recalculation & Persistent DB Storage)

app.get('/api/notifications', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(notifications.feed(req.user!.uid));
});

app.get('/api/admin/sms/status', requireAdminAuth, (_req: AuthenticatedRequest, res: Response) => {
  const jobs = [...store.map<import('./server/smsOutbox').OrderSms>('smsOutbox').values()];
  const counts: Record<string, number> = {};
  for (const job of jobs) counts[job.state] = (counts[job.state] || 0) + 1;
  res.json({
    provider: env.SMS_PROVIDER || 'legacy',
    otpConfigured: Boolean(env.SMS_IR_API_KEY && Number(env.SMS_IR_OTP_TEMPLATE_ID) > 0),
    notificationsEnabled: env.SMS_IR_NOTIFICATIONS_ENABLED === 'true', counts,
    recent: jobs.sort((a, b) => b.createdAt - a.createdAt).slice(0, 20).map(j => ({
      id: j.id, state: j.state, attempts: j.attempts, error: j.error,
      createdAt: j.createdAt, messageId: j.messageId, mobile: '*******' + j.mobile.slice(-4),
    })),
  });
});

app.post('/api/notifications/read', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const { ids, all } = req.body || {};
  if (!(all === true && ids === undefined) && !(all === undefined && Array.isArray(ids) && ids.length > 0 && ids.length <= 100
    && ids.every((id: unknown) => typeof id === 'string' && id.length > 0 && id.length <= 500))) {
    res.status(400).json({ error: 'درخواست خواندن اعلان‌ها نامعتبر است.' });
    return;
  }
  if (!notifications.markRead(req.user!.uid, all === true ? 'all' : ids)) {
    res.status(404).json({ error: 'اعلان یافت نشد؛ فهرست را تازه کنید.' });
    return;
  }
  res.json(notifications.feed(req.user!.uid));
});

// Tracking code generator with high cryptographic entropy and collision prevention
function generateUniqueTrackingCode(): string {
  for (let attempt = 0; attempt < 100; attempt++) {
    const randomHex = crypto.randomBytes(3).toString('hex').toUpperCase();
    const code = `INA-${randomHex}`;
    const exists = ordersList.some((o) => o.trackingCode.toUpperCase() === code);
    if (!exists) {
      return code;
    }
  }
  return `INA-${Date.now().toString().slice(-6)}`;
}

// In-memory idempotency cache for orders (prevents double-billing / duplicate orders)
const idempotencyOrdersMap: Map<string, Order> = new Map();

// Quotes lock gold/product prices and inventory for ten minutes at the payment step.
interface ServerPriceQuote {
  quoteId: string;
  items: Array<{
    productId: string;
    productTitle: string;
    productImage: string;
    weight: number;
    unitPrice: number;
    quantity: number;
    totalPrice: number;
    goldPriceAtOrder: number;
    goldSale?: import('./src/types/accounting').GoldSaleTerms;
    makingChargePercent: number;
  }>;
  totalWeight: number;
  totalPrice: number;
  goldPriceAtQuote: number;
  expiresAt: number;
  createdAt: number;
  retainUntil?: number;
  reservationId?: string;
  userId?: string;
}

const quotesMap: Map<string, ServerPriceQuote> = store.map('quotes');

app.get('/api/orders', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  // If user is admin, allow viewing all orders or querying specific customer
  if (req.user?.role === 'admin') {
    const { userId } = req.query;
    if (userId && typeof userId === 'string') {
      const userOrders = ordersList.filter((o) => o.userId === userId);
      res.json(userOrders);
      return;
    }
    res.json(ordersList);
    return;
  }

  // Non-admin customers can strictly ONLY see their own personal orders by verified userId (PII Protected)
  const currentUid = req.user?.uid;
  const customerOrders = ordersList.filter((o) => currentUid && o.userId === currentUid);
  res.json(customerOrders);
});

// Single order detail view: Owner or Admin only (Prevents IDOR and unauthorized receipt/PII leakage)
app.get('/api/orders/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const orderId = req.params.id;
  const order = ordersList.find((o) => o.id === orderId || o.trackingCode === orderId);
  if (!order) {
    res.status(404).json({ error: 'سفارش یافت نشد.' });
    return;
  }
  if (req.user?.role !== 'admin' && order.userId !== req.user?.uid) {
    res.status(403).json({ error: 'دسترسی غیرمجاز: شما اجازه مشاهده اطلاعات یا فیش این سفارش را ندارید.' });
    return;
  }
  res.json({ success: true, order });
});

// Safe public order status tracking by tracking code (No sensitive customer PII leaked)
app.get('/api/orders/track/:trackingCode', (req: Request, res: Response) => {
  const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
  const rl = checkRateLimit(`track_order_${clientIp}`, 30, 60 * 1000);
  if (!rl.allowed) {
    res.status(429).json({ error: 'تعداد استعلام کد رهگیری بیش از حد مجاز است. لطفاً کمی بعد تلاش فرمایید.' });
    return;
  }

  const code = String(req.params.trackingCode || '').trim().toUpperCase();
  if (!code || code.length < 5 || code.length > 30) {
    res.status(400).json({ error: 'کد رهگیری نامعتبر است.' });
    return;
  }
  const order = ordersList.find((o) => o.trackingCode.toUpperCase() === code || o.id === code);
  if (!order) {
    res.status(404).json({ error: 'سفارشی با این کد رهگیری یافت نشد.' });
    return;
  }
  res.json({
    success: true,
    trackingCode: order.trackingCode,
    status: order.status,
    totalPrice: order.totalPrice,
    totalWeight: order.totalWeight,
    itemsCount: order.items?.length || 0,
    createdAt: order.createdAt,
    reviewedAt: order.reviewedAt,
    rejectionReason: order.status === 'رد شده' ? order.rejectionReason : undefined,
  });
});

// Server-Side Price Quote generation with a ten-minute payment reservation.
app.post('/api/orders/quote', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const { items } = req.body;
  const nowForQuote = Date.now();
  store.get('quoteOwners', req.user!.uid);
  const ownerQuotes = [...quotesMap.values()].filter(q => q.userId === req.user!.uid && (q.retainUntil ?? q.expiresAt + 86400000) > nowForQuote);
  if (!checkRateLimit(`quote_user_${req.user!.uid}`, 10, 60000).allowed || !checkRateLimit(`quote_ip_${req.ip}`, 30, 60000).allowed ) {
    res.status(429).json({ error: 'سقف پیش‌فاکتورهای شما پر شده است. از پیش‌فاکتور فعلی استفاده کنید یا کمی بعد تلاش کنید.' }); return;
  }
  try { cartQuantities(items); } catch (error: any) { res.status(400).json({ error: error.message }); return; }
  if (!items || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'اقلام پیش‌فاکتور نامعتبر است.' });
    return;
  }

  // Going back a step, changing the payment method or reopening the page continues the same reservation;
  // the customer's own hold must never make their cart look sold out.
  const earlier = ownerQuotes.filter(quote => quote.expiresAt > nowForQuote && !quote.items.every(item => isPartnerItem(item.productId)));
  const wanted = cartQuantities(items);
  const same = earlier.find(quote => quote.expiresAt - nowForQuote >= 5 * 60000 && quote.items.length === wanted.size
    && quote.items.every(item => wanted.get(item.productId) === item.quantity));
  if (same) {
    res.json({ success: true, quoteId: same.quoteId, totalPrice: same.totalPrice, totalWeight: same.totalWeight,
      goldPriceAtQuote: same.goldPriceAtQuote, expiresAt: same.expiresAt,
      expiresInSeconds: Math.floor((same.expiresAt - nowForQuote) / 1000), items: same.items });
    return;
  }
  if (ownerQuotes.length >= 20) {
    res.status(429).json({ error: 'سقف پیش‌فاکتورهای شما پر شده است. کمی بعد تلاش کنید.' }); return;
  }

  const currentGoldPrice = currentGoldState.pricePerGram;
  let computedTotalWeight = 0;
  let computedTotalPrice = 0;
  const quoteItems: ServerPriceQuote['items'] = [];
  const snapshot = items.some(item => productsList.some(product => product.id === item?.productId && usesTokeniko(product)))
    ? await tokenikoSnapshot() : undefined;

  for (const itm of items) {
    if (!itm || !itm.productId) {
      res.status(400).json({ error: 'اطلاعات ردیف کالا ناقص است.' });
      return;
    }
    const product = productsList.find((p) => p.id === String(itm.productId));
    if (!product) {
      res.status(404).json({ error: `محصول با شناسه ${itm.productId} یافت نشد.` });
      return;
    }
    const qty = Number(itm.quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 20) {
      res.status(400).json({ error: 'تعداد هر قلم باید یک عدد صحیح بین ۱ تا ۲۰ باشد.' });
      return;
    }

    const priced = pricedProduct(product, snapshot);
    const external = priced.pricingMode === 'tokeniko';
    const priceBreakdown = calculateProductPrice(priced, currentGoldPrice, pricingSettings);
    if (external && priceBreakdown.finalPrice <= 0) {
      res.status(503).json({ error: 'قیمت شمش از توکنیکو در دسترس نیست. کمی بعد دوباره تلاش کنید.' });
      return;
    }
    const unitPrice = priceBreakdown.finalPrice;
    const itemTotal = unitPrice * qty;

    if (product.pricingMode !== 'fixed' && !external) computedTotalWeight += product.weight * qty;
    computedTotalPrice += itemTotal;

    quoteItems.push({
      productId: product.id,
      productTitle: product.title,
      productImage: product.images[0] || '',
      weight: product.weight,
      unitPrice,
      quantity: qty,
      totalPrice: itemTotal,
      goldPriceAtOrder: product.pricingMode === 'fixed' || external ? 0 : currentGoldPrice,
      goldSale: external ? undefined : productGoldSale(product, pricingSettings),
      ...(external ? { priceSource: 'tokeniko' as const } : {}),
      makingChargePercent: priceBreakdown.effectiveMakingChargePercent,
    });
  }

  const quoteId = `quote_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
  const quoteTtlMs = 10 * 60 * 1000;
  const expiresAt = Date.now() + quoteTtlMs;

  try {
    // A changed cart replaces the earlier one. The earlier quote stays on file, so money already sent for it can still be registered.
    const replaced = earlier.map(quote => quote.quoteId);
    inventoryPolicy.assertOrderLimit(req.user!.uid, true, replaced);
    const window = inventoryPolicy.holdWindow(req.user!.uid, expiresAt);
    reserveCart(items, `usr_${req.user!.uid}`, expiresAt, quoteId, [`cart_usr_${req.user!.uid}`, ...replaced]);
    inventoryPolicy.touchOwner(req.user!.uid, window);
    for (const quote of earlier) quotesMap.set(quote.quoteId, { ...quote, expiresAt: nowForQuote });
  }
  catch (error: any) { res.status(error.statusCode || 409).json({ error: error.message }); return; }
  const quoteRecord: ServerPriceQuote = {
    quoteId,
    reservationId: quoteId,
    items: quoteItems,
    totalWeight: Number(computedTotalWeight.toFixed(3)),
    totalPrice: computedTotalPrice,
    goldPriceAtQuote: currentGoldPrice,
    expiresAt,
    createdAt: Date.now(),
    retainUntil: expiresAt + 86400000,
    userId: req.user!.uid,
  };

  // Per-user guard prevents concurrent quote creation from bypassing the cap.
  store.set('quoteOwners', req.user!.uid, quoteId);
  quotesMap.set(quoteId, quoteRecord);

  // Expired quotes housekeeping
  const now = Date.now();
  for (const [k, q] of quotesMap.entries()) {
    if (now > (q.retainUntil ?? q.expiresAt + 86400000)) {
      quotesMap.delete(k);
    }
  }

  res.json({
    success: true,
    quoteId,
    totalPrice: computedTotalPrice,
    totalWeight: Number(computedTotalWeight.toFixed(3)),
    goldPriceAtQuote: currentGoldPrice,
    expiresAt,
    expiresInSeconds: Math.floor(quoteTtlMs / 1000),
    items: quoteItems,
  });
});

app.post('/api/orders', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
  const rl = checkRateLimit(`submit_order_${clientIp}`, 15, 60 * 1000);
  if (!rl.allowed) {
    res.status(429).json({ error: 'درخواست ثبت سفارش بیش از حد مجاز است. لطفاً کمی بعد تلاش فرمایید.' });
    return;
  }

  const idempotencyKey = String(req.headers['x-idempotency-key'] || req.body.idempotencyKey || '').trim();

  const {
    customerName,
    customerPhone,
    customerAddress,
    contactMethod,
    notes,
    items,
    paymentMethod,
    paymentTrackingNumber,
    paymentReceiptImage,
    quoteId,
  } = req.body;

  const nameVal = validateString(customerName, 'نام و نام‌خانوادگی خریدار', 2, 80);
  if (!nameVal.isValid) {
    res.status(400).json({ error: nameVal.error });
    return;
  }

  const phoneVal = validatePhoneNumber(customerPhone);
  if (!phoneVal.isValid) {
    res.status(400).json({ error: phoneVal.error });
    return;
  }

  const addressVal = validateString(customerAddress, 'آدرس تحویل', 10, 500);
  if (!addressVal.isValid) {
    res.status(400).json({ error: addressVal.error });
    return;
  }

  const allowedContactMethods = new Set(['telegram', 'phone', 'sms']);
  const safeContactMethod = allowedContactMethods.has(String(contactMethod))
    ? String(contactMethod) as 'telegram' | 'phone' | 'sms'
    : 'phone';

  const receiptError = await validateReceipt(paymentReceiptImage);
  if (receiptError) {
    res.status(400).json({
      error: receiptError,
      message: receiptError,
    });
    return;
  }

  // 2. User identity: strictly verified from authenticated session
  const orderUserId = req.user!.uid;
  const orderUserEmail = req.user!.email;
  const uId = `usr_${orderUserId}`;

  // 3. Complete Transactional Execution (Issues #2, #3, #4 Fix)
  // Everything (Idempotency, Quote validation, Stock verification, Stock deduction, Order insertion)
  // runs strictly inside a single SQLite ACID transaction under a sequential mutex lock.
  try {
    const result = await runDbTransaction(async () => {
      // A. Persistent Idempotency Check INSIDE transaction (Issue #4 Fix)
      if (idempotencyKey) {
        const existing = getIdempotentOrderFromDb(orderUserId, idempotencyKey);
        if (existing) {
          return { isExisting: true, order: existing };
        }
      }

      inventoryPolicy.assertOrderLimit(orderUserId);
      // B. Authoritative Quote & Items Matching INSIDE transaction (Issue #2 Fix)
      let effectiveReservationId = `cart_${uId}`;
      let paymentReviewRequired = false;
      let inventoryUnavailable = false;
      let effectiveGoldPrice = currentGoldState.pricePerGram;
      let validatedItems: Order['items'] = [];
      let computedTotalWeight = 0;
      let computedTotalPrice = 0;
      let itemsToProcess: { productId: string; quantity: number }[] = [];

      if (quoteId && typeof quoteId === 'string') {
        const activeQuote = quotesMap.get(quoteId.trim());
        if (!activeQuote || Date.now() > (activeQuote.retainUntil ?? activeQuote.expiresAt + 86400000)) {
          const err: any = new Error('پیش‌فاکتور قیمت طلا منقضی گردیده است. لطفاً مجدداً پیش‌فاکتور دریافت نمایید.');
          err.statusCode = 400;
          err.quoteExpired = true;
          throw err;
        }

        effectiveReservationId = activeQuote.reservationId || `cart_${uId}`;
        paymentReviewRequired = Date.now() >= activeQuote.expiresAt || !activeQuote.reservationId;

        // Strict ownership verification: A user cannot submit or steal another user's quote
        if (activeQuote.userId && activeQuote.userId !== orderUserId) {
          const err: any = new Error('دسترسی غیرمجاز: این پیش‌فاکتور متعلق به حساب کاربری شما نمی‌باشد.');
          err.statusCode = 403;
          throw err;
        }

        // Verify consistency if client sent items
        if (items && Array.isArray(items)) {
          const quoteMap = new Map<string, number>();
          for (const qi of activeQuote.items) {
            quoteMap.set(qi.productId, (quoteMap.get(qi.productId) || 0) + qi.quantity);
          }
          const reqMap = new Map<string, number>();
          for (const ri of items) {
            if (ri && ri.productId) {
              reqMap.set(String(ri.productId), (reqMap.get(String(ri.productId)) || 0) + Number(ri.quantity));
            }
          }
          if (quoteMap.size !== reqMap.size) {
            const err: any = new Error('اقلام ارسالی با اقلام پیش‌فاکتور معتبر مطابقت ندارند.');
            err.statusCode = 400;
            throw err;
          }
          for (const [pId, qQty] of quoteMap.entries()) {
            if (reqMap.get(pId) !== qQty) {
              const err: any = new Error(`تعداد یا قلم کالای ${pId} با پیش‌فاکتور همخوانی ندارد.`);
              err.statusCode = 400;
              throw err;
            }
          }
        }

        effectiveGoldPrice = activeQuote.goldPriceAtQuote;
        computedTotalWeight = activeQuote.totalWeight;
        computedTotalPrice = activeQuote.totalPrice;
        validatedItems = activeQuote.items;
        // Partner bars have no stock row, so there is nothing to check or deduct for them.
        itemsToProcess = activeQuote.items.filter((qi) => !isPartnerItem(qi.productId)).map((qi) => ({
          productId: qi.productId,
          quantity: qi.quantity,
        }));
      } else {
        // Dynamic recalculation when no quote is used
        if (!items || !Array.isArray(items) || items.length === 0 || items.length > 50) {
          const err: any = new Error('لیست اقلام سفارش نامعتبر است (حداقل ۱ و حداکثر ۵۰ قلم کالا).');
          err.statusCode = 400;
          throw err;
        }

        for (const item of items) {
          if (!item || !item.productId) {
            const err: any = new Error('اطلاعات ردیف‌های سفارش ناقص است.');
            err.statusCode = 400;
            throw err;
          }
          const qty = Number(item.quantity);
          if (!Number.isInteger(qty) || qty < 1 || qty > 20) {
            const err: any = new Error('تعداد هر قلم در سفارش باید یک عدد صحیح بین ۱ تا ۲۰ باشد.');
            err.statusCode = 400;
            throw err;
          }
          itemsToProcess.push({ productId: String(item.productId), quantity: qty });
        }

        for (const itm of itemsToProcess) {
          const product = productsList.find((p) => p.id === itm.productId);
          if (!product) {
            const err: any = new Error(`محصول با شناسه ${itm.productId} یافت نشد.`);
            err.statusCode = 404;
            throw err;
          }
          if (usesTokeniko(product)) throw Object.assign(new Error('برای ثبت سفارش شمش، ابتدا پیش‌فاکتور دریافت کنید.'), { statusCode: 400 });
          const priceBreakdown = calculateProductPrice(product, effectiveGoldPrice, pricingSettings);
          const unitPrice = priceBreakdown.finalPrice;
          const itemTotal = unitPrice * itm.quantity;

          if (product.pricingMode !== 'fixed') computedTotalWeight += product.weight * itm.quantity;
          computedTotalPrice += itemTotal;

          validatedItems.push({
            productId: product.id,
            productTitle: product.title,
            productImage: product.images[0] || '',
            weight: product.weight,
            unitPrice,
            quantity: itm.quantity,
            totalPrice: itemTotal,
            goldPriceAtOrder: product.pricingMode === 'fixed' ? 0 : effectiveGoldPrice,
            goldSale: productGoldSale(product, pricingSettings),
            makingChargePercent: priceBreakdown.effectiveMakingChargePercent,
          });
        }
      }

      // The clasp colour does not change the price, so it is taken from the request for both
      // quoted and unquoted orders, and only for products whose clasp colour can be chosen.
      validatedItems = validatedItems.map((orderItem) => {
        const requested = Array.isArray(items) ? items.find((item: any) => item && String(item.productId) === orderItem.productId) : undefined;
        const product = productsList.find((p) => p.id === orderItem.productId);
        if (!product || !offersLockColor(product)) return orderItem;
        return { ...orderItem, lockColor: isLockColor(requested?.lockColor) ? requested.lockColor : defaultLockColor(product) };
      });

      // C. Aggregate quantities strictly from authoritative items
      const aggregatedQuantities = new Map<string, number>();
      for (const item of itemsToProcess) {
        const pId = String(item.productId);
        aggregatedQuantities.set(pId, (aggregatedQuantities.get(pId) || 0) + item.quantity);
      }

      // D. Verify stock availability INSIDE transaction (Issue #2 Fix)
      try { inventoryPolicy.assertCapacity(orderUserId, aggregatedQuantities, [effectiveReservationId]); }
      catch (error) {
        if (!paymentReviewRequired) throw error;
        inventoryUnavailable = true; // Retain an already-paid expired quote without monopolizing stock.
      }
      for (const [pId, totalRequestedQty] of aggregatedQuantities.entries()) {
        const product = productsList.find((p) => p.id === pId);
        if (!product && paymentReviewRequired) { inventoryUnavailable = true; continue; }
        if (!product) {
          const err: any = new Error(`محصول با شناسه ${pId} یافت نشد.`);
          err.statusCode = 404;
          throw err;
        }
        const available = getAvailableStock(product, [effectiveReservationId]);
        if (product.stock !== undefined && available < totalRequestedQty) {
          if (paymentReviewRequired) { inventoryUnavailable = true; continue; }
          const err: any = new Error(`متأسفانه مجموع تعداد درخواستی قطعه «${product.title}» (${totalRequestedQty} عدد) بیش از موجودی قابل سفارش (${available} عدد) است.`);
          err.statusCode = 409;
          err.productId = product.id;
          err.availableStock = available;
          err.requestedQuantity = totalRequestedQty;
          throw err;
        }
      }

      // E. Deduct stock atomically in SQLite DB & in-memory cache (Issue #2 & #3 Fix)
      for (const [pId, totalQty] of aggregatedQuantities.entries()) {
        const product = productsList.find((p) => p.id === pId);
        if (!inventoryUnavailable && product && product.stock !== undefined) {
          product.stock = Math.max(0, product.stock - totalQty);
          saveProductToDb(product); // Atomic write to SQLite products table
        }
        if (product && stockReservations.has(product.id)) {
          const remaining = (stockReservations.get(product.id) || []).filter((r) => (r.reservationId || `cart_${r.userId}`) !== effectiveReservationId);
          if (remaining.length > 0) stockReservations.set(product.id, remaining);
          else stockReservations.delete(product.id);
        }
      }

      // F. Create Order and save in SQLite DB & in-memory cache
      const newOrder: Order = {
        id: `ord-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        trackingCode: generateUniqueTrackingCode(),
        userId: orderUserId,
        userEmail: orderUserEmail,
        customerName: nameVal.value,
        customerPhone: phoneVal.phone,
        customerAddress: addressVal.value,
        contactMethod: safeContactMethod,
        notes: paymentReviewRequired ? `${String(notes || '').slice(0, 500)}\nپرداخت پس از پایان مهلت: بررسی فیش با مبلغ اصلی پیش‌فاکتور الزامی است.${inventoryUnavailable ? ' موجودی تخصیص نیافته؛ تامین کالا یا بازگشت وجه باید بررسی شود.' : ''}` : notes,
        paymentReviewRequired,
        items: validatedItems,
        totalWeight: Number(computedTotalWeight.toFixed(3)),
        totalPrice: computedTotalPrice,
        goldPriceAtCheckout: effectiveGoldPrice,
        status: 'در انتظار بررسی',
        paymentMethod: paymentMethod || 'card_to_card',
        paymentTrackingNumber: paymentTrackingNumber ? String(paymentTrackingNumber).trim() : '',
        paymentReceiptImage: paymentReceiptImage || '',
        paymentDate: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        inventoryReleased: inventoryUnavailable,
        inventoryHoldExpiresAt: new Date(Date.now() + holdHours * 3600000).toISOString(),
        idempotencyKey: idempotencyKey || undefined,
        quoteId: quoteId || undefined,
      };

      ordersList.unshift(newOrder);
      saveOrderToDb(newOrder); // Atomic write to SQLite orders table
      notifications.recordOrder(newOrder);
      inventoryPolicy.touchOwner(orderUserId);

      // G. Store idempotency key with unique constraint in SQLite (Issue #4 Fix)
      if (idempotencyKey) {
        saveIdempotencyKeyToDb(orderUserId, idempotencyKey, newOrder.id, newOrder);
        idempotencyOrdersMap.set(idempotencyKey, newOrder);
      }

      // H. Invalidate used quote
      if (quoteId && typeof quoteId === 'string') {
        quotesMap.delete(quoteId.trim());
      }

      return { isExisting: false, order: newOrder };
    });

    if (result.isExisting) {
      res.status(200).json({
        success: true,
        order: result.order,
        isIdempotentReplay: true,
        message: 'این سفارش قبلاً با موفقیت ثبت شده است.',
      });
      return;
    }

    logger.order('ORDERS', `ثبت سفارش جدید کد ${result.order.trackingCode} با مبلغ ${result.order.totalPrice.toLocaleString('fa-IR')} تومان`, {
      orderId: result.order.id,
      trackingCode: result.order.trackingCode,
      customerName: result.order.customerName,
      customerPhone: result.order.customerPhone,
      totalPrice: result.order.totalPrice,
      totalWeight: result.order.totalWeight,
      itemsCount: result.order.items.length,
      hasReceiptImage: Boolean(result.order.paymentReceiptImage),
    });

    res.status(201).json({
      success: true,
      message: 'سفارش شما با موفقیت در پایگاه داده ثبت شد و در حال بررسی کارشناس است.',
      order: result.order,
    });
  } catch (err: any) {
    // If transaction failed or aborted, re-sync memory from SQLite authoritative state
    productsList = getAllProductsFromDb();
    ordersList = getAllOrdersFromDb();

    const status = err.statusCode || 500;
    res.status(status).json({
      error: err.message || 'خطای سیستمی در پردازش و ذخیره‌سازی تراکنش سفارش. لطفاً مجدداً تلاش فرمایید.',
      quoteExpired: err.quoteExpired,
      productId: err.productId,
      availableStock: err.availableStock,
      requestedQuantity: err.requestedQuantity,
    });
  }
});

async function handleOrderStatusUpdate(
  orderId: string,
  body: any,
  adminUser: any,
  res: Response
): Promise<void> {
  const { rejectionReason, paymentTrackingNumber } = body;
  const status = typeof body.status === 'string' ? normalizeOrderStatus(body.status) : body.status;

  if (status !== undefined) {
    if (!ORDER_STATUSES.includes(status)) {
      res.status(400).json({ error: `وضعیت ارسالی نامعتبر است: «${status}».` });
      return;
    }
  }

  const isRejecting = status === 'رد شده' || status === 'لغو شده';

  try {
    const updatedOrder = await runDbTransaction(async () => {
      const order = ordersList.find((o) => o.id === orderId || o.trackingCode === orderId);
      if (!order) {
        const err: any = new Error('سفارش یافت نشد.');
        err.statusCode = 404;
        throw err;
      }

      if (order.archivedAt) {
        const err: any = new Error('ابتدا سفارش را از آرشیو برگردانید، سپس آن را ویرایش کنید.');
        err.statusCode = 409;
        throw err;
      }
      if (status !== undefined && !canTransitionOrderStatus(order.status, status)) {
        const err: any = new Error('برای سفارش تکمیل‌شده فقط لغو صریح سفارش مجاز است.');
        err.statusCode = 409;
        throw err;
      }
      if (status !== undefined) {
        accounting.assertStatusChange(order, status);
        accounting.settleStatusChange(order, status, adminUser?.uid || 'admin');
      }
      const previousStatus = normalizeOrderStatus(order.status);
      const wasRejected = order.status === 'رد شده' || order.status === 'لغو شده';
      const quantities = new Map<string, number>();
      for (const item of order.items) if (!isPartnerItem(item.productId)) quantities.set(item.productId, (quantities.get(item.productId) || 0) + item.quantity);

      // 1. Transition to Rejected/Cancelled: Restore inventory only once
      if (isRejecting && !order.inventoryReleased) {
        for (const [productId, quantity] of quantities) {
          const prod = productsList.find((p) => p.id === productId);
          if (prod && prod.stock !== undefined) {
            prod.stock += quantity;
            saveProductToDb(prod); // Persisted to SQLite inside transaction
          }
        }
        order.inventoryReleased = true;
      }
      // 2. Transition from Rejected/Cancelled to Active status: Deduct inventory again if available
      else if (status !== undefined && !isRejecting && (wasRejected || (order.paymentReviewRequired && status !== 'در انتظار بررسی')) && order.inventoryReleased) {
        for (const [productId, quantity] of quantities) {
          const prod = productsList.find((p) => p.id === productId);
          if (!prod || getAvailableStock(prod) < quantity) {
            const err: any = new Error('موجودی قابل خرید برای فعال‌سازی مجدد این سفارش کافی نیست.');
            err.statusCode = 409;
            throw err;
          }
        }
        for (const [productId, quantity] of quantities) {
          const prod = productsList.find((p) => p.id === productId);
          if (prod && prod.stock !== undefined) {
            prod.stock -= quantity;
            saveProductToDb(prod); // Persisted to SQLite inside transaction
          }
        }
        order.inventoryReleased = false;
      }

      if (status && !isRejecting && status !== 'در انتظار بررسی') order.paymentReviewRequired = false;
      if (status) {
        order.status = status;
        order.reviewedAt = new Date().toISOString();
        if (status === 'در انتظار بررسی' && !order.inventoryReleased) {
          order.inventoryHoldExpiresAt = new Date(Date.now() + holdHours * 3600000).toISOString();
          delete order.inventoryHoldExpiredAt;
        }
      }
      if (rejectionReason !== undefined) {
        order.rejectionReason = String(rejectionReason).slice(0, 500);
      }
      if (paymentTrackingNumber !== undefined) {
        order.paymentTrackingNumber = String(paymentTrackingNumber).slice(0, 100);
      }
      order.updatedAt = new Date().toISOString();

      saveOrderToDb(order); // Persisted to SQLite inside transaction
      if (status !== undefined && status !== previousStatus) notifications.recordOrder(order);
      return order;
    });

    logger.order('ORDERS', `بروزرسانی وضعیت سفارش ${updatedOrder.trackingCode} به «${updatedOrder.status}» توسط مدیر`, {
      admin: adminUser?.email,
      orderId: updatedOrder.id,
      trackingCode: updatedOrder.trackingCode,
      status: updatedOrder.status,
      inventoryReleased: updatedOrder.inventoryReleased,
    });

    res.json({ success: true, order: updatedOrder });
  } catch (err: any) {
    productsList = getAllProductsFromDb();
    ordersList = getAllOrdersFromDb();
    const code = err.statusCode || 500;
    res.status(code).json({ error: err.message || 'خطای سرور در ذخیره‌سازی تغییرات وضعیت سفارش.' });
  }
}

// Archiving changes only the admin queue; sales, receipts and inventory stay intact.
async function archiveOrders(ids: string[], archived: boolean, expectedStatus?: string): Promise<Order[]> {
  return runDbTransaction(async () => {
    const targets = ids.map(id => ordersList.find(order => order.id === id));
    if (targets.some(order => !order)) {
      const error: any = new Error('سفارش یافت نشد؛ فهرست را تازه کنید.');
      error.statusCode = 404;
      throw error;
    }
    const found = targets as Order[];
    if (archived && found.some(order => !canArchiveOrder(order.status)
      || (expectedStatus !== undefined && normalizeOrderStatus(order.status) !== expectedStatus))) {
      const error: any = new Error('فقط سفارش‌های تکمیل‌شده، ردشده یا لغوشده قابل آرشیو هستند؛ وضعیت سفارش‌ها را دوباره بررسی کنید.');
      error.statusCode = 409;
      throw error;
    }
    const now = new Date().toISOString();
    for (const order of found) {
      if (Boolean(order.archivedAt) === archived) continue;
      if (archived) order.archivedAt = now;
      else delete order.archivedAt;
      order.updatedAt = now;
      saveOrderToDb(order);
    }
    return found;
  });
}

async function handleArchiveOrders(req: AuthenticatedRequest, res: Response, single: boolean): Promise<void> {
  const { archived, ids, expectedStatus } = req.body || {};
  const selected = single ? [req.params.id] : ids;
  if (typeof archived !== 'boolean' || !Array.isArray(selected) || selected.length < 1 || selected.length > 100
    || selected.some(id => typeof id !== 'string' || !id.trim() || id.length > 100)
    || (expectedStatus !== undefined && !canArchiveOrder(expectedStatus))) {
    res.status(400).json({error: 'درخواست آرشیو نامعتبر است؛ هر بار بین ۱ تا ۱۰۰ سفارش انتخاب کنید.'});
    return;
  }
  try {
    const updated = await archiveOrders([...new Set<string>(selected)], archived, expectedStatus);
    logger.order('ORDERS', archived ? 'آرشیو سفارش‌ها توسط مدیر' : 'بازگرداندن سفارش‌ها از آرشیو توسط مدیر', {
      orderIds: updated.map(order => order.id), admin: req.user?.uid,
    });
    res.json(single ? {success: true, order: updated[0]} : {success: true, orders: updated});
  } catch (error: any) {
    ordersList = getAllOrdersFromDb();
    res.status(error.statusCode || 500).json({error: error.message || 'ذخیره آرشیو انجام نشد.'});
  }
}

app.patch('/api/admin/orders/:id/archive', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  return handleArchiveOrders(req, res, true);
});
app.post('/api/admin/orders/archive', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  return handleArchiveOrders(req, res, false);
});

app.patch('/api/admin/orders/:id', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  return handleOrderStatusUpdate(req.params.id, req.body, req.user, res);
});

app.patch('/api/orders/:id/status', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  return handleOrderStatusUpdate(req.params.id, req.body, req.user, res);
});

app.put('/api/orders/:id/status', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  return handleOrderStatusUpdate(req.params.id, req.body, req.user, res);
});

async function handleDeleteOrder(orderId: string, adminUser: any, res: Response): Promise<void> {
  try {
    const deletedOrder = await runDbTransaction(async () => {
      const index = ordersList.findIndex((o) => o.id === orderId || o.trackingCode === orderId);
      if (index === -1) {
        const err: any = new Error('سفارش مورد نظر در پایگاه داده یافت نشد.');
        err.statusCode = 404;
        throw err;
      }

      const orderToDelete = ordersList[index];
      accounting.syncOrder(orderToDelete, adminUser?.uid);

      // Deleting sales history never changes inventory. Cancel/reject first to restock.

      ordersList.splice(index, 1);
      deleteOrderFromDb(orderToDelete.id); // Persisted to SQLite inside transaction

      return orderToDelete;
    });

    logger.security('ADMIN', `حذف سفارش توسط مدیر: کد ${deletedOrder.trackingCode}`, {
      admin: adminUser?.email,
      orderId: deletedOrder.id,
    });

    res.json({
      success: true,
      message: `سفارش کد ${deletedOrder.trackingCode} با موفقیت حذف شد.`,
      deletedId: deletedOrder.id,
      remainingCount: ordersList.length,
    });
  } catch (err: any) {
    productsList = getAllProductsFromDb();
    ordersList = getAllOrdersFromDb();
    const code = err.statusCode || 500;
    res.status(code).json({ error: err.message || 'خطای سرور در حذف سفارش.' });
  }
}

app.delete('/api/orders/:id', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  return handleDeleteOrder(req.params.id, req.user, res);
});

app.delete('/api/admin/orders/:id', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  return handleDeleteOrder(req.params.id, req.user, res);
});

// Bulk delete or clear orders from database and memory
app.delete('/api/orders', requireAdminAuth, async (req: AuthenticatedRequest, res: Response) => {
  const { ids, clearAll, expectedStatus, expectedArchived } = req.body || {};
  try {
    const result = await runDbTransaction(async () => {
      if (clearAll === true) {
        const prevCount = ordersList.length;
        const allIds = ordersList.map((o) => o.id);
        for (const order of ordersList) accounting.syncOrder(order, req.user?.uid);

        // Clearing history has no stock effect, including completed sales.

        ordersList = [];
        deleteOrdersBulkFromDb(allIds);
        saveOrdersToDb([]);
        return { clearAll: true, prevCount };
      }
      if (Array.isArray(ids) && ids.length > 0) {
        const idSet = new Set(ids.map(String));
        const targets = ordersList.filter(order => idSet.has(order.id) || idSet.has(order.trackingCode));
        if (expectedArchived !== undefined && (expectedArchived !== true || targets.some(order => !order.archivedAt))) {
          const err: any = new Error('برخی سفارش‌ها از آرشیو برگردانده شده‌اند؛ پیش از حذف، فهرست را تازه کنید.');
          err.statusCode = 409;
          throw err;
        }
        if (expectedStatus !== undefined && (expectedStatus !== 'رد شده' || targets.some(order => order.status !== expectedStatus))) {
          const err: any = new Error('وضعیت برخی سفارش‌ها تغییر کرده است؛ فهرست را تازه کنید و پاکسازی را دوباره بررسی کنید.');
          err.statusCode = 409;
          throw err;
        }
        const prevCount = ordersList.length;
        const toDeleteIds: string[] = [];
        const keptOrders: Order[] = [];

        for (const o of ordersList) {
          if (idSet.has(o.id) || idSet.has(o.trackingCode)) {
            accounting.syncOrder(o, req.user?.uid);
            toDeleteIds.push(o.id);
            // Only the status-update path may release inventory.
          } else {
            keptOrders.push(o);
          }
        }

        ordersList = keptOrders;
        deleteOrdersBulkFromDb(toDeleteIds);
        return { clearAll: false, deletedIds: toDeleteIds, deletedCount: prevCount - ordersList.length, remainingCount: ordersList.length };
      }
      const err: any = new Error('پارامترهای حذف مشخص نشده است.');
      err.statusCode = 400;
      throw err;
    });

    if (result.clearAll) {
      logger.security('ADMIN', `پاکسازی تمام سفارشات توسط مدیر (تعداد: ${result.prevCount})`, {
        admin: req.user?.email,
        prevCount: result.prevCount,
      });
      res.json({ success: true, message: 'تمام سفارش‌ها از پایگاه داده و حافظه حذف شدند.', deletedCount: result.prevCount });
      return;
    }

    logger.security('ADMIN', `حذف دسته‌ای سفارشات توسط مدیر (تعداد: ${result.deletedCount})`, {
      admin: req.user?.email,
      deletedCount: result.deletedCount,
    });
    res.json({
      success: true,
      message: 'سفارش‌های انتخابی با موفقیت حذف شدند.',
      deletedIds: result.deletedIds,
      deletedCount: result.deletedCount,
      remainingCount: result.remainingCount,
    });
  } catch (err: any) {
    productsList = getAllProductsFromDb();
    ordersList = getAllOrdersFromDb();
    const code = err.statusCode || 500;
    res.status(code).json({ error: err.message || 'خطای سرور در حذف سفارشات.' });
  }
});

// 7. Authentication endpoint
app.post('/api/auth/logout', (req: Request, res: Response) => {
  clearAuthCookie(res);
  const token = extractToken(req);
  const validSession = token ? verifySessionToken(token) : null;
  // A shared IP's anonymous quota must not prevent a real session from logging out.
  if (!checkRateLimit(`logout_${req.ip}`, 30, 60000).allowed && !validSession) {
    res.status(429).json({ error: 'تعداد درخواست خروج بیش از حد مجاز است.' }); return;
  }
  if (token) {
    revokeSessionToken(token);
  }
  res.json({ success: true, message: 'خروج موفقیت‌آمیز بود.' });
});

// 7.1 SMS OTP Endpoints (سرویس ارسال و تایید کد پیامکی یکبارمصرف)
app.post('/api/auth/otp/send', async (req: Request, res: Response) => {
  const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
  const rl = checkRateLimit(`auth_otp_send_${clientIp}`, 5, 60 * 1000);
  if (!rl.allowed) {
    res.status(429).json({ success: false, error: 'درخواست ارسال کد پیامکی بیش از حد مجاز است. لطفاً ۱ دقیقه صبر فرمایید.' });
    return;
  }

  try {
    const { mobile } = req.body;
    const phoneVal = validatePhoneNumber(mobile);
    if (!phoneVal.isValid) {
      res.status(400).json({ success: false, error: phoneVal.error });
      return;
    }

    const result = await sendSmsOtpCode(phoneVal.phone, clientIp);
    logger.security('AUTH', `درخواست ارسال کد پیامکی OTP به شماره: ${phoneVal.phone}`, {
      mobile: phoneVal.phone,
      isRegistered: result.isRegistered,
    });

    res.json({
      success: true,
      message: 'کد تایید پیامکی با موفقیت ارسال شد.',
      ...result,
    });
  } catch (err: any) {
    logger.warn('AUTH', `خطا در ارسال پیامک OTP به ${req.body?.mobile}: ${err.message}`);
    res.status(400).json({
      success: false,
      error: err.message || 'خطا در ارسال پیامک کد تایید.',
    });
  }
});

app.post('/api/auth/otp/verify', (req: Request, res: Response) => {
  const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
  const rl = checkRateLimit(`auth_otp_verify_${clientIp}`, 10, 60 * 1000);
  if (!rl.allowed) {
    res.status(429).json({ success: false, error: 'تعداد دفعات ورود کد بیش از حد مجاز است. لطفاً بعداً تلاش کنید.' });
    return;
  }

  try {
    const { mobile, code, displayName } = req.body;
    const phoneVal = validatePhoneNumber(mobile);
    if (!phoneVal.isValid || !code) {
      res.status(400).json({ success: false, error: 'شماره موبایل و کد تایید ۵ رقمی الزامی هستند.' });
      return;
    }

    const result = verifySmsOtpAndAuthenticate(phoneVal.phone, String(code).trim(), displayName, { requireFullName: true });
    setAuthCookie(res, result.token);
    logger.security(
      'AUTH',
      `ورود/ثبت‌نام موفق پیامکی کاربر با شماره ${phoneVal.phone} (${result.isNewUser ? 'عضو جدید' : 'ورود مجدد'})`,
      {
        mobile: phoneVal.phone,
        isNewUser: result.isNewUser,
        role: result.user.role,
        uid: result.user.uid,
      }
    );

    res.json({
      success: true,
      message: result.isNewUser
        ? 'حساب کاربری شما با موفقیت ایجاد و فعال گردید.'
        : 'با موفقیت وارد حساب کاربری خود شدید.',
      user: result.user, isNewUser: result.isNewUser,
    });
  } catch (err: any) {
    logger.warn('AUTH', `تلاش ناموفق برای تایید OTP شماره ${req.body?.mobile}: ${err.message}`);
    res.status(400).json({
      success: false,
      error: err.message || 'کد تایید نامعتبر است.',
    });
  }
});

// Secure Phone Number Change with SMS Verification (Prevents Unauthorized Phone Hijacking)
app.post('/api/auth/phone/change-request', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
  const rl = checkRateLimit(`phone_change_req_${clientIp}`, 5, 60 * 1000);
  if (!rl.allowed) {
    res.status(429).json({ success: false, error: 'درخواست بیش از حد مجاز است. لطفاً کمی بعد تلاش کنید.' });
    return;
  }

  try {
    const { newMobile } = req.body;
    const phoneVal = validatePhoneNumber(newMobile);
    if (!phoneVal.isValid) {
      res.status(400).json({ success: false, error: phoneVal.error });
      return;
    }

    const result = await requestPhoneChangeOtp(req.user!.uid, phoneVal.phone);
    res.json({
      success: true,
      message: 'کد تایید به شماره موبایل جدید ارسال گردید.',
      ...result,
    });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message || 'خطا در ارسال کد تایید شماره موبایل جدید.' });
  }
});

app.post('/api/auth/phone/change-verify', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    const { code } = req.body;
    if (!code) {
      res.status(400).json({ success: false, error: 'کد تایید ۵ رقمی الزامی است.' });
      return;
    }

    const updatedUser = verifyPhoneChangeOtp(req.user!.uid, String(code).trim());
    res.json({
      success: true,
      message: 'شماره موبایل حساب شما با موفقیت تغییر یافت.',
      user: updatedUser,
    });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message || 'کد تایید نامعتبر یا منقضی است.' });
  }
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json({ success: true, user: req.user });
});

app.put('/api/auth/profile', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    const { displayName, address, phoneNumber } = req.body;

    // Issue #6 Fix: Prevent bypassing SMS OTP for phone number change
    if (phoneNumber !== undefined && phoneNumber.trim() !== (req.user!.phoneNumber || '')) {
      res.status(400).json({
        error: 'تغییر شماره همراه صرفاً از طریق تایید پیامکی (OTP) در بخش تغییر شماره موبایل امکان‌پذیر است.',
      });
      return;
    }

    if (displayName !== undefined) {
      const nameProblem = fullNameError(displayName);
      if (nameProblem) {
        res.status(400).json({ error: nameProblem });
        return;
      }
    }

    const updated = updateUser(req.user!.uid, { displayName: displayName === undefined ? undefined : tidyNamePart(displayName), address });
    res.json({ success: true, user: updated });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'خطا در بروزرسانی اطلاعات' });
  }
});

// ----------------------------------------------------
// SYSTEM LOGGING & AUDIT TRAIL API ENDPOINTS
// ----------------------------------------------------

// Get paginated and filtered logs (Strictly Admin Protected)
app.get('/api/admin/logs', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  const level = req.query.level as string | undefined;
  const moduleName = req.query.module as string | undefined;
  const search = req.query.search as string | undefined;
  const limit = req.query.limit ? Math.min(200, Math.max(1, parseInt(req.query.limit as string, 10))) : 50;
  const offset = req.query.offset ? Math.max(0, parseInt(req.query.offset as string, 10)) : 0;
  const since = req.query.since as string | undefined;

  const result = logger.getLogs({ level, module: moduleName, search, limit, offset, since });
  res.json(result);
});

// Customer list for the admin panel: profile fields only, never credentials.
app.get('/api/admin/users', requireAdminAuth, (_req: AuthenticatedRequest, res: Response) => {
  const users = [...store.map<any>('users').values()].map(stored => {
    const profile = sanitizeUser(stored);
    const orders = ordersList.filter(order => order.userId === profile.uid);
    const paid = orders.filter(order => !['رد شده', 'لغو شده', 'در انتظار بررسی'].includes(order.status));
    return {
      ...profile,
      phoneVerified: stored.phoneVerified === true,
      ordersCount: orders.length,
      paidOrdersCount: paid.length,
      paidTotal: paid.reduce((sum, order) => sum + (order.totalPrice || 0), 0),
      lastOrderAt: orders.map(order => order.createdAt).sort().at(-1) || null,
    };
  }).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  res.json({ users, total: users.length });
});

// Only the owner's master account can give or remove admin access; it applies on the user's next request.
app.put('/api/admin/users/:uid/role', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    const updated = setUserRole(req.user!.uid, String(req.params.uid), req.body?.role);
    const roleName = { admin: 'مدیر', partner: 'همکار', customer: 'مشتری' }[updated.role] || updated.role;
    logger.security('ADMIN', `تغییر دسترسی کاربر به «${roleName}»: ${updated.displayName || updated.phoneNumber}`, { admin: req.user?.email, userId: updated.uid });
    res.json({ user: updated });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'تغییر دسترسی انجام نشد.' });
  }
});

// Bulk-buyer calculator: only partners (and administrators) may open it. The master admin grants the partner role.
const requirePartnerAuth = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const verified = extractAndVerifyUser(req);
  if (!verified) {
    res.status(401).json({ error: 'برای دیدن ماشین حساب همکاران وارد حساب کاربری خود شوید.' });
    return;
  }
  if (verified.role !== 'partner' && verified.role !== 'admin') {
    res.status(403).json({ error: 'این بخش فقط برای همکاران اینانا است. برای دسترسی با مدیریت تماس بگیرید.' });
    return;
  }
  req.user = verified;
  next();
};

const partnerPriceSources = {
  fetchPrices: (env.partnerPriceFetch || globalThis.fetch) as typeof fetch,
  relayUrl: tokenikoRelayUrl(env.TOKENIKO_RELAY_URL),
  tokeniko: () => tokenikoSnapshot(),
};

app.get('/api/partner/bars', requirePartnerAuth, (_req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.json({ groups: PARTNER_GROUPS, rates: RATE_INFO });
});

// The price is computed on the server; partners receive only their own price, never Inana's or the contact's share.
// Rate and site price are today's live figures. What the partner types counts only for a figure that is not available.
app.get('/api/partner/quote', requirePartnerAuth, async (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const { group, bar } = barFromRequest(req.query);
    const live = await partnerLivePrices(partnerPriceSources, group, bar);
    const rate = live.rate ?? Number(req.query.rate || 0);
    const typedPrice = live.sitePrice ?? Number(req.query.sitePrice || 0);
    const answer = { live: { rate: live.rate ?? null, sitePrice: live.sitePrice ?? null }, at: Date.now() };
    if (!rate || !typedPrice) { res.json({ ...answer, quote: null }); return; }
    const { quote } = quoteFromRequest({ ...req.query, rate, sitePrice: typedPrice });
    const { sitePrice, customerPrice, saving, discount, partnerPrice, gap, share } = quote;
    const own = { rate: Math.round(rate), sitePrice, customerPrice, saving, discount };
    res.json({ ...answer, quote: req.user?.role === 'admin' ? { ...own, internal: { partnerPrice, gap, share } } : own });
  } catch (error: any) {
    res.status(error instanceof PartnerQuoteError ? 400 : 500).json({ error: error instanceof PartnerQuoteError ? error.message : 'محاسبه انجام نشد.' });
  }
});

// The partner's list becomes a ten-minute price guarantee; the payment itself is an ordinary order (POST /api/orders).
app.post('/api/partner/order-quote', requirePartnerAuth, async (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const uid = req.user!.uid;
  if (!checkRateLimit(`quote_user_${uid}`, 10, 60000).allowed || !checkRateLimit(`quote_ip_${req.ip}`, 30, 60000).allowed) {
    res.status(429).json({ error: 'تعداد درخواست‌ها زیاد است. یک دقیقه بعد دوباره تلاش کنید.' }); return;
  }
  try {
    const items = await pricePartnerOrder(req.body?.items, (group, bar) => partnerLivePrices(partnerPriceSources, group, bar));
    const now = Date.now();
    store.get('quoteOwners', uid);
    // A changed list replaces the earlier one. The earlier quote stays on file, so money already sent for it can still be registered.
    for (const [id, quote] of quotesMap.entries()) {
      if (now > (quote.retainUntil ?? quote.expiresAt + 86400000)) quotesMap.delete(id);
      else if (quote.userId === uid && quote.expiresAt > now && quote.items.every(item => isPartnerItem(item.productId))) quotesMap.set(id, { ...quote, expiresAt: now });
    }
    inventoryPolicy.assertOrderLimit(uid, true);
    const quoteId = `quote_${now}_${crypto.randomBytes(6).toString('hex')}`;
    const expiresAt = now + 10 * 60 * 1000;
    const totalPrice = items.reduce((sum, item) => sum + item.totalPrice, 0);
    store.set('quoteOwners', uid, quoteId);
    quotesMap.set(quoteId, { quoteId, reservationId: quoteId, items, totalWeight: 0, totalPrice,
      goldPriceAtQuote: currentGoldState.pricePerGram, expiresAt, createdAt: now, retainUntil: expiresAt + 86400000, userId: uid });
    res.json({ success: true, quoteId, totalPrice, expiresAt,
      items: items.map(({ productTitle, unitPrice, quantity, totalPrice: total }) => ({ productTitle, unitPrice, quantity, totalPrice: total })) });
  } catch (error: any) {
    const known = error instanceof PartnerOrderError || error instanceof PartnerQuoteError || error?.statusCode === 429;
    res.status(known ? error.statusCode : 500).json({ error: known ? error.message : 'آماده کردن پرداخت انجام نشد. دوباره تلاش کنید.' });
  }
});

// Get logging statistics and counters (Strictly Admin Protected)
app.get('/api/admin/logs/stats', requireAdminAuth, (_req: AuthenticatedRequest, res: Response) => {
  res.json(logger.getStats());
});

// Client-side event / exception reporter endpoint (Rate Limited & Sanitized)
app.post('/api/logs', (req: Request, res: Response) => {
  const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
  const rl = checkRateLimit(`client_log_${clientIp}`, 30, 60 * 1000);
  if (!rl.allowed) {
    res.status(429).json({ error: 'محدودیت تعداد ثبت لاگ فعال است.' });
    return;
  }

  const { level = 'info', module = 'CLIENT', message, details } = req.body;
  const msgVal = validateString(message, 'پیام لاگ', 1, 500);
  if (!msgVal.isValid) {
    res.status(400).json({ error: msgVal.error });
    return;
  }

  // Browser reports can never impersonate trusted server audit events.
  const safeLevel = (['info', 'warn', 'error'] as const).includes(level) ? level : 'info';
  const safeDetails = boundedLogDetails(details);

  const log = logger.addLog({
    level: safeLevel,
    module: 'CLIENT',
    message: msgVal.value,
    details: { clientReported: true, reportedData: safeDetails },
    ip: clientIp,
  });
  res.status(201).json({ success: true, log });
});

// Purge or clear logs (Strictly Admin Protected)
app.delete('/api/admin/logs', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  const retainCount = req.body?.retainCount !== undefined ? Math.max(0, parseInt(req.body.retainCount, 10)) : 0;
  logger.clearLogs(retainCount);
  logger.security('SYSTEM', `پاکسازی تاریخچه لاگ‌های سیستم توسط مدیر (تعداد حفظ شده: ${retainCount})`, {
    admin: req.user?.email,
    retainCount,
  });
  res.json({ success: true, message: 'لاگ‌های سیستم با موفقیت پاکسازی شدند' });
});

// Export logs as CSV or JSON file (Strictly Admin Protected)
app.get('/api/admin/logs/export', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
  const format = (req.query.format as string) || 'json';
  logger.security('SYSTEM', `خروجی لاگ‌های سیستم توسط مدیر با فرمت [${format}]`, {
    admin: req.user?.email,
    format,
  });

  if (format === 'csv') {
    const csv = logger.exportCsv();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="inana_system_logs.csv"');
    res.send('\uFEFF' + csv);
  } else {
    const data = logger.getLogs({ limit: 5000 });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="inana_system_logs.json"');
    res.send(JSON.stringify(data.logs, null, 2));
  }
});

// ----------------------------------------------------
// Persist market cache with the same atomic request commit as the business data.
return { async fetch(request: globalThis.Request, context: { clientIp?: string } = {}) {
  const pathname = new URL(request.url).pathname;
  if (request.method === 'POST' && (pathname === '/api/orders/quote' || pathname === '/api/orders')) {
    await getOrUpdateGoldPrice();
  }
  const response = await app.fetch(request, context);
  store.set('market', 'gold', currentGoldState);
  store.set('market', 'fetchedAt', lastFetchTimestamp);
  store.set('market', 'history', cachedTgjuData);
  store.set('market', 'historyFetchedAt', lastHistoryFetchTimestamp);
  store.set('market', 'hourlyHistory', hourlyGoldHistory);
  return response;
}, authenticate: verifySessionToken };
}

