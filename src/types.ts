export const SEASONAL_THEMES = ['yalda', 'christmas'] as const;
export type SeasonalTheme = typeof SEASONAL_THEMES[number];

export interface OtherMarketsData {
  gold24k?: number;      // Toman per gram of 24K gold
  mesghal?: number;      // Toman per mesghal (4.608g)
  emamiCoin?: number;    // Toman per Bahar Azadi Emami coin
  halfCoin?: number;     // Toman per Half coin
  quarterCoin?: number;  // Toman per Quarter coin
  globalOunceUsd?: number; // USD per Troy Ounce
}

export interface GoldPriceData {
  pricePerGram: number; // in Toman for 18K gold (e.g. 22,835,100)
  currency: string; // 'تومان'
  purity: string; // '18 عیار (750)'
  timestamp: string; // ISO string
  jalaliTimestamp: string; // e.g. "۱۴۰۵/۰۶/۱۱ - ۱۹:۴۲"
  source: string; // e.g. 'سامانه نرخ لحظه‌ای اتحادیه طلا و جواهر'
  changePercent: number; // e.g. 2.88 (positive or negative)
  dailyHigh: number;
  dailyLow: number;
  previousPrice: number;
  isManualOverride: boolean;
  status: 'live' | 'cached' | 'manual';
  otherMarkets?: OtherMarketsData;
}

export interface PricingSettings {
  globalMakingChargePercent: number; // e.g. 20%
  profitPercent: number; // e.g. 7%
  taxPercent: number; // Legacy compatibility; always zero.
  fixedCost: number; // e.g. 0
  autoSyncIntervalMinutes: number; // e.g. 60
  goldApiUrl?: string;
  storePhone?: string;
  storeTelegram?: string;
  storeInstagram?: string;
  storeAddress?: string;
  bankCardNumber?: string; // e.g. "6037-9918-4210-8876"
  bankCardHolder?: string; // e.g. "امیر بی‌اشد (گالری طلا و جواهر اینانا)"
  bankName?: string;       // e.g. "بانک ملی ایران"
  bankSheba?: string;      // e.g. "IR-120170000000108876543210"
  /** A seasonal look the admin can switch on and off (Shab-e Yalda, Christmas); null or absent means none. Only one at a time. */
  seasonalTheme?: SeasonalTheme | null;
}

export interface Product {
  id: string;
  title: string;
  titleEn?: string;
  slug: string;
  category: string;
  collection: string;
  pricingMode?: 'gold' | 'fixed' | 'tokeniko';
  tokenikoId?: string;
  tokenikoMarkupPercent?: number;
  tokenikoQuote?: { priceRial: number; expiresAt: number } | null;
  fixedPrice?: number; // Toman; independent of the gold rate, making charge and gold profit.
  pearlPrice?: number; // Fixed pearl component in Toman; excluded from gold fees.
  weight: number; // in grams (e.g. 0.450 or 2.300)
  purity: string; // '18 عیار'
  customMakingChargePercent?: number | null; // if specified, overrides global
  customProfitPercent?: number | null;
  additionalCost: number; // fixed cost in Toman (e.g. for stones or chains)
  stoneCost: number; // in Toman
  discountPercent: number;
  images: string[];
  description: string;
  features: string[];
  dimensions?: string;
  sku: string;
  stock: number;
  availableStock?: number;
  isNewArrival: boolean;
  isBestSeller: boolean;
  isFeatured: boolean;
  letter?: string; // e.g. 'F', 'M', 'A', 'S'
  variantGroupId?: string; // Separate stock records offered as weight options on one catalog card.
  createdAt: string;
}

export interface CalculatedPriceBreakdown {
  baseGoldValue: number;
  effectiveMakingChargePercent: number;
  makingChargeAmount: number;
  profitPercent: number;
  profitAmount: number;
  taxPercent: number;
  taxAmount: number;
  additionalCosts: number;
  stoneCost: number;
  pearlCost: number;
  discountPercent: number;
  discountAmount: number;
  finalPrice: number;
  rawFinalPrice: number;
}

export interface CartItem {
  product: Product;
  quantity: number;
  lockColor?: import('./utils/lockColor').LockColor; // Clasp colour chosen by the customer.
}

export type OrderStatus = import('./utils/orderWorkflow').CanonicalOrderStatus | 'تایید شده' | 'تأیید شد و در حال ساخت';

export interface OrderItem {
  productId: string;
  priceSource?: 'tokeniko';
  productTitle: string;
  productImage: string;
  weight: number;
  unitPrice: number;
  quantity: number;
  totalPrice: number;
  goldPriceAtOrder: number;
  goldRevenueGrams?: number; // Explicit legacy proceeds per piece after wholesale charge; excludes fixed components.
  goldSale?: import('./types/accounting').GoldSaleTerms;
  tax?: import('./types/accounting').InvoiceTax;
  makingChargePercent: number;
  lockColor?: import('./utils/lockColor').LockColor; // Clasp colour chosen by the customer.
}

export interface Order {
  id: string;
  trackingCode: string;
  userId?: string;
  userEmail?: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  contactMethod: 'telegram' | 'phone' | 'sms' | 'whatsapp';
  notes?: string;
  items: OrderItem[];
  totalWeight: number;
  totalPrice: number;
  goldPriceAtCheckout: number;
  status: OrderStatus;
  archivedAt?: string;
  inventoryReleased?: boolean;
  paymentReviewRequired?: boolean;
  inventoryHoldExpiresAt?: string;
  inventoryHoldExpiredAt?: string;
  idempotencyKey?: string;
  quoteId?: string;
  paymentMethod?: 'card_to_card' | 'online' | 'cash' | 'digipay';
  paymentTrackingNumber?: string; // اختیاری - شماره پیگیری یا ارجاع تراکنش
  paymentReceiptImage?: string; // تصویر فیش واریز کارت به کارت
  paymentDate?: string;
  rejectionReason?: string; // در صورت رد توسط ادمین
  reviewedAt?: string; // زمان تایید یا رد سفارش
  updatedAt?: string;
  createdAt: string;
}

export interface CollectionInfo {
  id: string;
  priceSource?: 'store' | 'tokeniko';
  name: string;
  titleFa: string;
  subtitleFa: string;
  description: string;
  coverImage: string;
  accentQuote: string;
  tag: string;
  /** Position in the collections list (smaller first). */
  sortOrder?: number;
}

export interface UserNotification {
  id: string;
  userId: string;
  type: 'order' | 'announcement';
  title: string;
  message: string;
  createdAt: string;
  readAt?: string;
  orderId?: string;
  trackingCode?: string;
  status?: string;
}

export type UserOrderSummary = Pick<Order, 'id' | 'trackingCode' | 'status' | 'totalPrice' | 'createdAt'> & { updatedAt?: string };
export interface NotificationFeed {
  notifications: UserNotification[];
  unreadCount: number;
  total: number;
  orders: UserOrderSummary[];
}

export interface GoldHistoryPoint {
  time: string;
  price: number;
  date: string;
  isEstimated?: boolean;
}

export type UserRole = 'admin' | 'customer' | 'partner';

export interface UserProfile {
  uid: string;
  email: string;
  username?: string;
  displayName: string;
  phoneNumber?: string;
  role: UserRole;
  address?: string;
  createdAt: string;
  updatedAt?: string;
}

export type SystemLogLevel =
  | 'info'
  | 'warn'
  | 'error'
  | 'security'
  | 'order'
  | 'price'
  | 'debug';

export type SystemLogModule =
  | 'API'
  | 'AUTH'
  | 'ADMIN'
  | 'ORDERS'
  | 'GOLD_PRICE'
  | 'INVENTORY'
  | 'CLIENT'
  | 'SYSTEM';

export interface SystemLogEntry {
  id: string;
  timestamp: string;
  jalaliTimestamp: string;
  level: SystemLogLevel;
  module: SystemLogModule;
  message: string;
  details?: Record<string, any>;
  ip?: string;
  userId?: string;
  userEmail?: string;
}

export interface SystemLogStats {
  total: number;
  byLevel: Record<SystemLogLevel, number>;
  byModule: Record<SystemLogModule, number>;
  errorsCount: number;
  warningsCount: number;
  securityCount: number;
  ordersCount: number;
  priceCount: number;
  lastErrorAt?: string;
}

