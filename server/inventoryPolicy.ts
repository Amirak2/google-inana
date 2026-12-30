import type { Store } from './storage';
import type { Order, Product } from '../src/types';
import { isPartnerItem } from './partnerOrder';

const MINUTE = 60000;
// One account may hold stock for 60 of every 90 minutes. Only minutes actually held count,
// so a customer who leaves and comes back is not refused.
const HOLD_BUDGET = 60 * MINUTE, HOLD_PERIOD = 90 * MINUTE;
type HoldWindow = { usedMs: number; heldUntil: number; resetAt: number; revision: number };
function deny(message: string): never { throw Object.assign(new Error(message), { statusCode: 429 }); }

export function createInventoryPolicy(store: Store) {
  function assertCapacity(uid: string, requested: Map<string, number>, replacing: string[] = []) {
    store.get('inventoryHolds', uid);
    const held = new Map(requested);
    const add = (id: string, quantity: number) => held.set(id, (held.get(id) || 0) + quantity);
    for (const [id, list] of store.map<any[]>('reservations')) {
      for (const r of list) if (r.userId === `usr_${uid}` && r.expiresAt > Date.now() && !replacing.includes(r.reservationId || `cart_${r.userId}`)) add(id, r.quantity);
    }
    for (const order of store.map<Order>('orders').values()) {
      if (order.userId === uid && order.status === 'در انتظار بررسی' && !order.inventoryReleased) for (const item of order.items) if (!isPartnerItem(item.productId)) add(item.productId, item.quantity);
    }
    if (held.size > 3 || [...held.values()].reduce((sum, quantity) => sum + quantity, 0) > 6) deny('تا تأیید پرداخت، حداکثر ۳ نوع محصول و مجموع ۶ عدد را می‌توانید نگه دارید. برای خرید بیشتر با پشتیبانی تماس بگیرید.');
  }
  function touchOwner(uid: string, window?: HoldWindow) {
    const current = window || store.get<HoldWindow>('inventoryHolds', uid);
    store.set('inventoryHolds', uid, { ...current, revision: (current?.revision || 0) + 1 });
  }
  function holdWindow(uid: string, requestedUntil: number): HoldWindow {
    const now = Date.now();
    const previous = store.get<HoldWindow>('inventoryHolds', uid);
    const current = previous?.resetAt > now ? previous : { usedMs: 0, heldUntil: 0, resetAt: now + HOLD_PERIOD };
    const usedMs = current.usedMs + Math.max(0, requestedUntil - Math.max(now, current.heldUntil));
    if (usedMs > HOLD_BUDGET) {
      const minutes = Math.max(1, Math.ceil((current.resetAt - now) / MINUTE)).toLocaleString('fa-IR');
      deny(`کالاها را چند بار پشت سر هم رزرو کرده‌اید. لطفاً حدود ${minutes} دقیقهٔ دیگر دوباره تلاش کنید؛ سبد خرید شما حفظ می‌شود.`);
    }
    return { usedMs, heldUntil: Math.max(requestedUntil, current.heldUntil), resetAt: current.resetAt, revision: previous?.revision || 0 };
  }
  function assertOrderLimit(uid: string, creatingQuote = false, replacing: string[] = []) {
    store.get('inventoryHolds', uid); // Validate per-owner absence/updates at commit.
    const pending = [...store.map<Order>('orders').values()].filter(order => order.userId === uid && order.status === 'در انتظار بررسی');
    const activeQuotes = creatingQuote ? [...store.map<any>('quotes').values()].filter(quote => quote.userId === uid && quote.expiresAt > Date.now() && !replacing.includes(quote.quoteId)).length : 0;
    if (pending.length + activeQuotes >= 2) deny('سقف دو سفارش یا پیش‌فاکتور پرداخت شما پر شده است. ابتدا موارد قبلی را تکمیل یا با پشتیبانی پیگیری کنید.');
  }
  return { assertCapacity, holdWindow, assertOrderLimit, touchOwner };
}

export function expireUnreviewedInventory(store: Store, products: Product[], orders: Order[], holdHours = 24) {
  const now = Date.now();
  for (const order of orders) {
    if (order.status !== 'در انتظار بررسی' || order.inventoryReleased) continue;
    const expiry = order.inventoryHoldExpiresAt ? Date.parse(order.inventoryHoldExpiresAt) : Date.parse(order.createdAt) + holdHours * 3600000;
    if (!Number.isFinite(expiry) || expiry > now) continue;
    store.get('orders', order.id);
    for (const item of order.items) {
      const product = products.find(p => p.id === item.productId);
      if (product?.stock !== undefined) { product.stock += item.quantity; store.set('products', product.id, product); }
    }
    order.inventoryReleased = true;
    order.paymentReviewRequired = true;
    order.inventoryHoldExpiredAt = new Date(now).toISOString();
    store.set('orders', order.id, order);
  }
}
