import crypto from 'node:crypto';
import type { Store } from './storage';
import type { Order, Product } from '../src/types';
import { isApprovedOrderStatus, normalizeOrderStatus } from '../src/utils/orderWorkflow';
import type { AccountingSale, AccountingLine, AccountingSettings, AccountingData, PurchaseLot, MoneyEntry, ReturnEntry, CostParts, AccountingAudit, GoldPurchase, GoldSaleTerms, InvoiceTax, ProductPurchaseCost, ProductPurchaseCostState, ProductPurchaseCostResult } from '../src/types/accounting';
import { emptyCosts, costSum, lineCost, saleTotals, returnedQuantity, returnedCostLayers, accountingDate, accountingDay, normalizeAccountingDay, roundGrams, goldPurchaseCost, lineGoldCost, saleGoldTotals, goldReturnMovement, returnedGoldLayers, productGoldSale, invoiceTaxAmount, returnTaxAmount, returnMoneyLines } from '../src/utils/accounting';

import { DEFAULT_SETTINGS } from '../src/utils/pricingEngine';

export const ACCOUNTING_BUCKETS = ['accountingMeta', 'accountingPurchases', 'accountingSales', 'accountingMoney', 'accountingReturns', 'accountingAudit', 'accountingActions'];
export const RESET_CONFIRMATION = 'شروع از صفر';
const ORDER_REJECTION_VOID ='رد سفارش در مدیریت سایت؛ پرداخت تأییدشده نامعتبر اعلام شد.';
function fail(message: string, statusCode = 400): never { throw Object.assign(new Error(message), { statusCode }); }
function money(value: unknown, label: string, optional = false): number {
  if (optional && value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 1_000_000_000_000) fail(`${label} باید مبلغ صحیح و غیرمنفی به تومان باشد.`);
  return value as number;
}
function quantity(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > 10000) fail('تعداد باید بین ۱ تا ۱۰٬۰۰۰ باشد.');
  return value as number;
}
function text(value: unknown, label: string, required = false): string {
  if (value !== undefined && typeof value !== 'string') fail(`${label} نامعتبر است.`);
  const result = String(value || '').trim();
  if (result.length > 500 || (required && !result)) fail(`${label} را وارد کنید (حداکثر ۵۰۰ حرف).`);
  return result;
}
function costs(value: any): CostParts {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('جزئیات هزینهٔ خرید را وارد کنید.');
  const result = emptyCosts();
  for (const key of Object.keys(result)) result[key] = money(value[key], 'هزینهٔ خرید');
  if (!Number.isSafeInteger(costSum(result)) || costSum(result) > 1_000_000_000_000) fail('جمع هزینهٔ خرید بیش از حد مجاز است.');
  return result;
}
function goldCashCosts(value: any): CostParts {
  // Gold and wholesale making remain in grams. Cash components are independent.
  if (value === undefined) return emptyCosts();
  const result = costs(value);
  return { ...result, gold: 0, making: 0 };
}
function date(value: unknown): string {
  try { return accountingDate(value === undefined ? undefined : text(value, 'تاریخ')); }
  catch (error) { return fail((error as Error).message); }
}
function gramNumber(value: unknown, label: string, max = 10000, positive = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max || (positive && value === 0)
    || Math.abs(value * 1_000_000 - Math.round(value * 1_000_000)) > 0.00001) fail(`${label} را با عدد معتبر و حداکثر شش رقم اعشار وارد کنید.`);
  return value as number;
}
function goldPurchase(value: any): GoldPurchase {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('وزن و درصد اجرت خرید طلا را وارد کنید.');
  const weight = gramNumber(value.weight, 'وزن طلا', 10000, true);
  const makingPercent = gramNumber(value.makingPercent, 'درصد اجرت بنکدار', 100);
  return { weight, makingPercent, costGrams: goldPurchaseCost(weight, makingPercent) };
}

function goldSale(value: any): GoldSaleTerms {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('درصدهای فروش طلا را وارد کنید.');
  return { makingPercent: gramNumber(value.makingPercent, 'اجرت فروش', 100),
    profitPercent: gramNumber(value.profitPercent, 'سود فروش', 100), discountPercent: gramNumber(value.discountPercent, 'تخفیف فروش', 100) };
}
function invoiceTax(value: any, unitPrice: number): InvoiceTax | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('جزئیات مالیات فاکتور نامعتبر است.');
  const taxableAmount = money(value.taxableAmount, 'اجرت و سود مشمول مالیات');
  const ratePercent = gramNumber(value.ratePercent, 'نرخ مالیات فاکتور', 100);
  const amount = Math.round(taxableAmount * ratePercent / 100);
  if (amount + taxableAmount > unitPrice) fail('مجموع مبلغ مشمول و مالیات از قیمت نهایی هر قطعه بیشتر است.');
  return { taxableAmount, ratePercent, amount };
}

export function createAccounting(store: Store) {
  const list = <T>(bucket: string): T[] => [...store.map<T>(bucket).values()];
  const revision = () => store.get<{ revision: number }>('accountingMeta', 'revision')?.revision || 0;
  const settings = (): AccountingSettings => store.get('accountingMeta', 'settings') || { packaging: 0, assembly: 0 };
  function touch() { store.set('accountingMeta', 'revision', { revision: revision() + 1 }); }
  function audit(action: string, actor: string, target: string, details: unknown) {
    const entry: AccountingAudit = { id: crypto.randomUUID(), action, actor, target, details: structuredClone(details), createdAt: new Date().toISOString() };
    store.set('accountingAudit', entry.id, entry);
  }
  function findSale(id: string): AccountingSale {
    return structuredClone(store.get<AccountingSale>('accountingSales', id) || fail('ثبت مالی سفارش یافت نشد.', 404));
  }
  function allocate(sale: AccountingSale) {
    if (!sale.recognizedAt) return;
    for (const line of sale.items) {
      if (line.overrideCosts || line.allocations.length) continue;
      const lots = list<PurchaseLot>('accountingPurchases').filter(lot => lot.productId === line.productId && lot.remaining > 0 && accountingDay(lot.occurredAt) <= accountingDay(sale.recognizedAt!))
        .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
      if (lots.reduce((sum, lot) => sum + lot.remaining, 0) < line.quantity) continue;
      let needed = line.quantity;
      for (const original of lots) {
        if (!needed) break;
        const lot = structuredClone(original);
        const count = Math.min(needed, lot.remaining);
        if (lot.costs.assembly && line.extraAssembly) fail('هزینهٔ ساخت در خرید محصول آماده ثبت شده است؛ ساخت بعد از سفارش را صفر کنید.', 409);
        line.allocations.push({ lotId: lot.id, quantity: count, unitCost: costSum(lot.costs), ...(lot.goldPurchase ? { unitGoldCost: lot.goldPurchase.costGrams, unitGoldWeight: lot.goldPurchase.weight, unitGoldMakingPercent: lot.goldPurchase.makingPercent } : {}) });
        lot.remaining -= count; needed -= count;
        store.set('accountingPurchases', lot.id, lot);
      }
    }
    sale.costsLocked = sale.items.every(line => lineCost(line) !== null || lineGoldCost(line) !== null && (line.overrideGoldPurchase || line.allocations.some(layer => layer.unitGoldCost !== undefined)));
  }
  function syncSiteReceipt(order: Order, sale: AccountingSale) {
    // DigiPay pays the shop later and less its fee, so the admin records that receipt by hand.
    if (sale.channel !== 'site' || order.id.startsWith('instagram-') || order.paymentReviewRequired
      || (!isApprovedOrderStatus(order.status) && normalizeOrderStatus(order.status) !== 'تکمیل شده')
      || !['card_to_card', 'online'].includes(order.paymentMethod || '')) return;
    const receipts = list<MoneyEntry>('accountingMoney').filter(entry => entry.saleId === sale.id && entry.kind === 'receipt');
    // An admin-voided receipt stays voided; synchronization never reverses that correction.
    // A receipt voided only by an earlier rejection is recorded again when the order is re-approved.
    if (receipts.some(entry => entry.voidedAt && entry.voidReason !== ORDER_REJECTION_VOID)) return;
    const automatic = receipts.filter(entry => entry.source === 'site');
    if (automatic.some(entry => !entry.voidedAt)) return;
    const id = automatic.length ? `site-payment:${order.id}:${automatic.length + 1}` : `site-payment:${order.id}`;
    const received = receipts.filter(entry => !entry.voidedAt)
      .reduce((sum, entry) => sum + entry.amount, 0);
    const amount = Math.max(0, sale.totalPrice - received);
    if (!Number.isSafeInteger(amount) || !amount) return;
    const entry: MoneyEntry = { id, saleId: sale.id, kind: 'receipt', amount, fee: 0,
      method: order.paymentMethod === 'online' ? 'pasargad' : 'card_to_card', category: '',
      reference: order.paymentTrackingNumber || `SITE-${order.trackingCode}`, source: 'site',
      note: 'دریافت خودکار بر اساس تأیید پرداخت سفارش در مدیریت سایت',
      occurredAt: order.paymentDate || order.reviewedAt || order.updatedAt || order.createdAt, actor: 'system' };
    store.set('accountingMoney', id, entry); touch();
    audit('دریافت خودکار سفارش سایت', 'system', sale.id, entry);
  }
  // Orders the admin removed from the books (one sale, or everything before a fresh
  // start) stay out: synchronization never brings them back.
  const excludedKey = (orderId: string) => `excluded:${orderId}`;
  function syncOrder(order: Order, actor = 'system', channel: 'site' | 'instagram' = order.id.startsWith('instagram-') ? 'instagram' : 'site'): AccountingSale | undefined {
    if (store.get('accountingMeta', excludedKey(order.id))) return undefined;
    const previous = store.get<AccountingSale>('accountingSales', order.id);
    const sale: AccountingSale = previous ? structuredClone(previous) : {
      id: order.id, orderId: order.id, trackingCode: order.trackingCode, channel,
      customerName: order.customerName, status: order.status, totalPrice: order.totalPrice || 0,
      createdAt: order.createdAt,
      items: order.items.map((item, index) => ({ key: String(index), productId: item.productId, title: item.productTitle,
        quantity: item.quantity, weight: item.priceSource === 'tokeniko' ? 0 : item.weight, unitPrice: item.unitPrice, totalPrice: item.totalPrice, goldRevenueGrams: item.goldRevenueGrams, goldSale: item.goldSale,
        ...(item.tax ? { tax: invoiceTax(item.tax, item.unitPrice) } : {}),
        allocations: [], extraAssembly: 0 })),
      packaging: settings().packaging, shippingReceived: 0, shippingPaid: 0, otherCosts: 0, revision: 0,
    };
    sale.status = order.status;
    if (!sale.recognizedAt && order.status === 'تکمیل شده') {
      assertStatusChange(order, 'تکمیل شده');
      sale.recognizedAt = order.reviewedAt || order.updatedAt || order.createdAt;
      sale.expensesAt ||= sale.recognizedAt;
      allocate(sale);
    }
    syncSiteReceipt(order, sale);
    if (JSON.stringify(sale) === JSON.stringify(previous)) return sale;
    sale.revision++;
    store.set('accountingSales', sale.id, sale);
    // Independent checkouts touch only their own snapshot; financial mutations
    // and cost allocation use the revision guard without serializing new orders.
    if (sale.recognizedAt) touch();
    audit(previous ? 'تغییر وضعیت فروش' : 'ثبت سفارش در حسابداری', actor, sale.id, { status: sale.status, channel: sale.channel });
    return sale;
  }
  function syncSiteOrders(actor = 'system') {
    const orders = list<Order>('orders').sort((a, b) => (a.reviewedAt || a.createdAt).localeCompare(b.reviewedAt || b.createdAt));
    for (const order of orders) syncOrder(order, actor);
    return { count: orders.filter(order => !order.id.startsWith('instagram-')).length };
  }
  function assertStatusChange(order: Order, next: string) {
    const sale = store.get<AccountingSale>('accountingSales', order.id);
    if (sale && !sale.recognizedAt && (next !== order.status || next === 'تکمیل شده')
      && !['لغو شده', 'رد شده'].includes(next)
      && list<ReturnEntry>('accountingReturns').some(entry => entry.saleId === sale.id)) {
      fail('وجه این سفارش پیش از تحویل بازپرداخت شده است؛ سفارش را لغو کنید و برای خرید مجدد یک سفارش جدید ثبت کنید.', 409);
    }
    if (sale?.recognizedAt && next !== order.status && list<ReturnEntry>('accountingReturns').some(entry => entry.saleId === sale.id)) fail('فروش مرجوع‌شده قابل فعال‌سازی مجدد نیست؛ برای تعویض یک فروش جدید ثبت کنید.', 409);
    if (sale?.recognizedAt && ['لغو شده', 'رد شده'].includes(next)) fail('برای فروش تکمیل‌شده، مرجوعی و بازپرداخت را از بخش حسابداری ثبت کنید.', 409);
  }
  // Rejection means the payment was never valid: its automatic receipt is voided
  // (kept in history). Money still held with no refund recorded at all must be
  // refunded before the order leaves the books; a partial refund (for example a
  // retained cancellation fee) is the admin's explicit decision.
  function settleStatusChange(order: Order, next: string, actor: string) {
    if (!['لغو شده', 'رد شده'].includes(next) || next === order.status) return;
    const sale = store.get<AccountingSale>('accountingSales', order.id);
    if (!sale || sale.recognizedAt) return;
    const entries = list<MoneyEntry>('accountingMoney').filter(entry => entry.saleId === sale.id && !entry.voidedAt);
    const settled = entries.some(entry => entry.kind === 'settlement');
    const voidable = next === 'رد شده' && !settled ? entries.filter(entry => entry.kind === 'receipt' && entry.source === 'site') : [];
    const remaining = list<MoneyEntry>('accountingMoney').filter(entry => !voidable.includes(entry));
    const totals = saleTotals(sale, remaining, list('accountingReturns'));
    if (totals.paid > 0 && totals.refunded === 0) fail(`برای این سفارش ${totals.paid.toLocaleString('fa-IR')} تومان دریافت ثبت شده است. ابتدا در حسابداری «مرجوعی / بازپرداخت» را ثبت کنید یا دریافت اشتباه را باطل کنید، سپس سفارش را ${next === 'رد شده' ? 'رد' : 'لغو'} کنید.`, 409);
    for (const entry of voidable) {
      const voided: MoneyEntry = { ...entry, voidedAt: new Date().toISOString(), voidReason: ORDER_REJECTION_VOID };
      store.set('accountingMoney', entry.id, voided);
      audit('ابطال خودکار دریافت با رد سفارش', actor, sale.id, { before: entry, after: voided });
    }
    if (voidable.length) touch();
  }
  function mutate(action: string, body: any, actor: string) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail('درخواست نامعتبر است.');
    const actionId = text(body.actionId, 'شناسهٔ ثبت', true);
    if (!/^[a-zA-Z0-9_-]{8,100}$/.test(actionId)) fail('شناسهٔ ثبت نامعتبر است.');
    const { expectedRevision: _expected, ...payload } = body;
    const hash = crypto.createHash('sha256').update(JSON.stringify({ action, payload })).digest('hex');
    const previous = store.get<{ hash: string; result: any }>('accountingActions', actionId);
    if (previous) {
      if (previous.hash !== hash) fail('این شناسه قبلاً برای ثبت دیگری استفاده شده است.', 409);
      return previous.result;
    }
    if (body.expectedRevision !== revision()) fail('اطلاعات حسابداری تغییر کرده است. فهرست را تازه کنید و دوباره ثبت کنید.', 409);
    let result: any;
    if (action === 'settings') {
      const next = { packaging: money(body.packaging, 'بسته‌بندی'), assembly: money(body.assembly, 'ساخت') };
      store.set('accountingMeta', 'settings', next); result = next;
    } else if (action === 'purchase-correction') {
      const id = text(body.purchaseId, 'خرید', true);
      const previous = store.get<PurchaseLot>('accountingPurchases', id);
      if (!previous) fail('خرید یافت نشد.', 404);
      if (previous.remaining !== previous.quantity || id.startsWith('return-')) fail('هزینهٔ خرید مصرف‌شده یا برگشتی قابل اصلاح نیست.', 409);
      const reason = text(body.reason, 'دلیل اصلاح', true);
      const next = previous.goldPurchase
        ? { ...previous, goldPurchase: goldPurchase(body.goldPurchase), costs: body.costs === undefined ? previous.costs : goldCashCosts(body.costs) }
        : { ...previous, costs: costs(body.costs) };
      store.set('accountingPurchases', id, next);
      audit('اصلاح قیمت خرید', actor, id, { before: previous, after: next, reason }); result = next;
    } else if (action === 'money-void') {
      const id = text(body.entryId, 'ثبت مالی', true);
      const previous = store.get<MoneyEntry>('accountingMoney', id);
      if (!previous) fail('ثبت مالی یافت نشد.', 404);
      if (previous.voidedAt) fail('ثبت قبلاً باطل شده است.', 409);
      const reason = text(body.reason, 'دلیل ابطال', true);
      if (previous.saleId && previous.kind === 'receipt') {
        const sale = findSale(previous.saleId);
        const remaining = list<MoneyEntry>('accountingMoney').filter(entry => entry.id !== id);
        const totals = saleTotals(sale, remaining, list('accountingReturns'));
        if (totals.paid < totals.refunded) fail('این دریافت پشتوانهٔ بازپرداخت است و قابل ابطال نیست.', 409);
        if (previous.method === 'pasargad') {
          const gateway = remaining.filter(entry => entry.saleId === sale.id && !entry.voidedAt && entry.kind === 'receipt' && entry.method === 'pasargad').reduce((sum, entry) => sum + entry.amount - entry.fee, 0);
          const settled = remaining.filter(entry => entry.saleId === sale.id && !entry.voidedAt && entry.kind === 'settlement').reduce((sum, entry) => sum + entry.amount + entry.fee, 0);
          if (gateway < settled) fail('ابتدا ثبت اشتباه تسویهٔ مرتبط را اصلاح کنید.', 409);
        }
      }
      result = { ...previous, voidedAt: new Date().toISOString(), voidReason: reason };
      store.set('accountingMoney', id, result);
    } else if (action === 'sync') {
      result = syncSiteOrders(actor);
    } else if (action === 'purchase') {
      const product = store.get<Product>('products', text(body.productId, 'محصول', true));
      if (!product) fail('محصول یافت نشد.', 404);
      if (!['opening', 'purchase'].includes(body.kind)) fail('نوع خرید نامعتبر است.');
      const count = quantity(body.quantity);
      const grams = body.goldPurchase === undefined ? undefined : goldPurchase(body.goldPurchase);
      if (grams && (!productGoldSale(product, DEFAULT_SETTINGS))) fail('ثبت طلایی فقط برای محصول با قیمت‌گذاری وزنی طلاست.');
      const componentCosts = grams ? goldCashCosts(body.costs) : costs(body.costs);
      if (body.kind === 'opening') {
        const available = (product.stock || 0) + heldQuantity(product.id);
        const known = list<PurchaseLot>('accountingPurchases').filter(lot => lot.productId === product.id).reduce((sum, lot) => sum + lot.remaining, 0);
        if (count + known > available) fail('تعداد موجودی اولیه بیش از موجودی ثبت‌شدهٔ کالا است. برای خرید جدید، نوع «خرید جدید» را انتخاب کنید.', 409);
      } else {
        if (product.stock === undefined) fail('ابتدا موجودی عددی محصول را مشخص کنید.');
        store.set('products', product.id, { ...product, stock: product.stock + count });
      }
      const lot: PurchaseLot = { id: crypto.randomUUID(), productId: product.id, title: product.title,
        quantity: count, remaining: count, costs: componentCosts, ...(grams ? { goldPurchase: grams } : {}), kind: body.kind,
        supplier: text(body.supplier, 'تأمین‌کننده'), reference: text(body.reference, 'شماره فاکتور'),
        occurredAt: date(body.date), createdAt: new Date().toISOString(), actor };
      store.set('accountingPurchases', lot.id, lot);
      result = lot;
    } else if (action === 'sale') {
      if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 100) fail('بین ۱ تا ۱۰۰ ردیف کالا انتخاب کنید.');
      const requested = new Map<string, number>();
      const items = body.items.map((item: any) => {
        const product = store.get<Product>('products', text(item.productId, 'محصول', true));
        if (!product) fail('محصول یافت نشد.', 404);
        const count = quantity(item.quantity); const unitPrice = money(item.unitPrice, 'قیمت فروش');
        requested.set(product.id, (requested.get(product.id) || 0) + count);
        const usesGoldPricing = !!productGoldSale(product, DEFAULT_SETTINGS);
        return { productId: product.id, productTitle: product.title, productImage: product.images?.[0] || '', weight: product.weight,
          ...(product.pricingMode === 'tokeniko' ? { priceSource: 'tokeniko' as const } : {}),
          unitPrice, quantity: count, totalPrice: unitPrice * count, goldPriceAtOrder: 0, makingChargePercent: 0,
          ...(item.tax !== undefined ? { tax: invoiceTax(item.tax, unitPrice) } : {}),
          ...(usesGoldPricing && item.goldSale !== undefined ? { goldSale: goldSale(item.goldSale) } : {}),
          ...(usesGoldPricing && item.goldSale === undefined && item.goldRevenueGrams !== undefined ? { goldRevenueGrams: gramNumber(item.goldRevenueGrams, 'معادل طلای فروش هر قطعه', 100000) } : {}) };
      });
      for (const [id, count] of requested) {
        const product = store.get<Product>('products', id)!;
        const reserved = (store.get<any[]>('reservations', id) || []).filter(entry => entry.expiresAt > Date.now()).reduce((sum, entry) => sum + entry.quantity, 0);
        if (product.stock === undefined || product.stock - reserved < count) fail('موجودی آزاد کالا برای این فروش کافی نیست.', 409);
      }
      const orderDate = date(body.date);
      const id = `instagram-${crypto.randomUUID()}`;
      const order: Order = { id, trackingCode: `IG-${crypto.randomUUID().slice(0, 12)}`, customerName: text(body.customerName, 'نام مشتری', true),
        customerPhone: text(body.customerPhone, 'شماره تماس'), customerAddress: text(body.customerAddress, 'نشانی'), contactMethod: 'phone',
        items, totalPrice: items.reduce((sum, item) => sum + item.totalPrice, 0), totalWeight: items.reduce((sum, item) => sum + item.weight * item.quantity, 0),
        goldPriceAtCheckout: 0, status: 'تأیید شده', paymentMethod: body.method === 'pasargad' ? 'online' : 'card_to_card',
        reviewedAt: orderDate, createdAt: orderDate, inventoryReleased: false };
      for (const [productId, count] of requested) {
        const product = store.get<Product>('products', productId)!;
        store.set('products', productId, { ...product, stock: product.stock! - count });
      }
      store.set('orders', order.id, order); store.set('trackingCodes', order.trackingCode, order.id);
      const sale = syncOrder(order, actor, 'instagram')!;
      if (body.exchangeForSaleId) {
        const exchanged = findSale(text(body.exchangeForSaleId, 'فروش مرجوعی', true));
        if (!list<ReturnEntry>('accountingReturns').some(entry => entry.saleId === exchanged.id)) fail('ابتدا مرجوعی فروش قبلی را ثبت کنید.');
        sale.exchangeForSaleId = exchanged.id; store.set('accountingSales', sale.id, sale);
      }
      result = sale;
    } else if (action === 'costs') {
      const sale = findSale(text(body.saleId, 'فروش', true));
      const before = structuredClone(sale);
      if (!Array.isArray(body.items) || body.items.length > sale.items.length) fail('جزئیات هزینه نامعتبر است.');
      const returns = list<ReturnEntry>('accountingReturns').filter(entry => entry.saleId === sale.id);
      if (returns.length) fail('هزینهٔ فروش مرجوع‌شده قابل تغییر نیست؛ هزینهٔ اصلاحی را جدا ثبت کنید.', 409);
      if (body.recognizedDate && sale.recognizedAt) sale.recognizedAt = date(body.recognizedDate);
      for (const update of body.items) {
        const line = sale.items.find(item => item.key === update.key);
        if (!line) fail('ردیف سفارش یافت نشد.');
        if (update.tax !== undefined) line.tax = invoiceTax(update.tax, line.unitPrice);
        if (update.goldPurchase !== undefined) {
          if (line.weight <= 0 || line.allocations.length || sale.costsLocked) fail('بهای طلای فروش قطعی یا کالای بدون طلا قابل جایگزینی نیست.', 409);
          line.overrideGoldPurchase = goldPurchase(update.goldPurchase); line.overrideCosts = goldCashCosts(line.overrideCosts);
        }
        if (update.goldRevenueGrams !== undefined) {
          if (line.weight <= 0 || line.goldSale || line.goldRevenueGrams !== undefined) fail('معادل طلای فروش قبلاً ثبت شده یا کالا بدون طلاست.', 409);
          line.goldRevenueGrams = gramNumber(update.goldRevenueGrams, 'معادل طلای فروش', 100000);
        }
        if (update.costs !== undefined) {
          if (line.allocations.length || sale.costsLocked) fail('قیمت خرید ثبت‌شدهٔ فروش قطعی قابل جایگزینی نیست.', 409);
          line.overrideCosts = line.overrideGoldPurchase ? goldCashCosts(update.costs) : costs(update.costs);
        }
        if (update.extraAssembly !== undefined) {
          const next = money(update.extraAssembly, 'ساخت بعد از سفارش');
          if (sale.costsLocked && next !== line.extraAssembly) fail('هزینهٔ ساخت فروش قطعی قابل جایگزینی نیست.', 409);
          const baseAssembly = line.overrideCosts?.assembly || line.allocations.reduce((sum, allocation) => sum + (store.get<PurchaseLot>('accountingPurchases', allocation.lotId)?.costs.assembly || 0) * allocation.quantity, 0);
          if (baseAssembly && next) fail('هزینهٔ ساخت قبلاً در خرید ثبت شده است؛ دوباره وارد نکنید.');
          line.extraAssembly = next;
        }
        if (update.extraAssemblyPaid !== undefined) {
          if (typeof update.extraAssemblyPaid !== 'boolean') fail('وضعیت پرداخت ساخت نامعتبر است.');
          if (update.extraAssemblyPaid && (!line.extraAssembly || !update.extraAssemblyDate)) fail('مبلغ و تاریخ واقعی پرداخت ساخت را وارد کنید.');
          line.extraAssemblyPaid = update.extraAssemblyPaid;
          line.extraAssemblyPaidAt = update.extraAssemblyPaid ? date(update.extraAssemblyDate) : undefined;
        } else if (update.extraAssemblyDate !== undefined) fail('وضعیت پرداخت ساخت را مشخص کنید.');
        if (!line.extraAssembly) { line.extraAssemblyPaid = false; line.extraAssemblyPaidAt = undefined; }
      }
      sale.packaging = money(body.packaging, 'بسته‌بندی'); sale.shippingReceived = money(body.shippingReceived, 'ارسال دریافتی');
      sale.shippingPaid = money(body.shippingPaid, 'ارسال پرداختی'); sale.otherCosts = money(body.otherCosts, 'سایر هزینه‌ها');
      if (body.expensesDate) sale.expensesAt = date(body.expensesDate);
      if (before.recognizedAt && before.costsLocked && !text(body.reason, 'دلیل اصلاح')) fail('دلیل اصلاح هزینه‌های فروش قطعی را وارد کنید.');
      allocate(sale); sale.revision++;
      store.set('accountingSales', sale.id, sale);
      audit('جزئیات اصلاح هزینه', actor, sale.id, { before, after: sale, reason: text(body.reason, 'دلیل اصلاح') });
      result = sale;
    } else if (action === 'complete') {
      const sale = findSale(text(body.saleId, 'فروش', true));
      const order = store.get<Order>('orders', sale.orderId);
      if (!order || order.inventoryReleased || ['رد شده', 'لغو شده'].includes(order.status)) fail('سفارش فعال با موجودی نگه‌داشته‌شده لازم است.', 409);
      if (sale.recognizedAt) fail('فروش قبلاً تکمیل شده است.', 409);
      assertStatusChange(order, 'تکمیل شده');
      const totals = saleTotals(sale, list('accountingMoney'), list('accountingReturns'));
      if (totals.paid - totals.refunded < sale.totalPrice + sale.shippingReceived) fail('ابتدا دریافت کامل وجه را ثبت کنید.', 409);
      const occurredAt = date(body.date);
      const completed = { ...order, status: 'تکمیل شده' as const, reviewedAt: occurredAt, updatedAt: new Date().toISOString() };
      store.set('orders', order.id, completed); result = syncOrder(completed, actor, sale.channel);
    } else if (action === 'money') {
      if (!['receipt', 'settlement', 'expense', 'tax_payment', 'capital', 'withdrawal', 'opening'].includes(body.kind)) fail('نوع دریافت یا پرداخت نامعتبر است.');
      if (!['pasargad', 'card_to_card'].includes(body.method)) fail('روش پرداخت نامعتبر است.');
      const amount = money(body.amount, 'مبلغ'); const fee = money(body.fee, 'کارمزد', true);
      if (!amount || fee > amount) fail('مبلغ باید مثبت باشد و کارمزد از مبلغ بیشتر نباشد.');
      const reference = text(body.reference, 'شماره پیگیری', ['receipt', 'settlement', 'tax_payment'].includes(body.kind));
      if (reference && list<MoneyEntry>('accountingMoney').some(entry => !entry.voidedAt && entry.kind === body.kind && entry.method === body.method && entry.reference === reference)) fail('این شماره پیگیری قبلاً ثبت شده است.', 409);
      const saleId = body.saleId ? text(body.saleId, 'فروش', true) : undefined;
      if (['receipt', 'settlement'].includes(body.kind)) {
        if (!saleId) fail('سفارش را انتخاب کنید.');
        const sale = findSale(saleId);
        const totals = saleTotals(sale, list('accountingMoney'), list('accountingReturns'));
        if (body.kind === 'receipt' && amount > Math.max(0, totals.balance)) fail('مبلغ دریافت بیش از ماندهٔ سفارش است.', 409);
        if (body.kind === 'receipt' && (['لغو شده', 'رد شده'].includes(sale.status) || totals.refunded)) fail('برای سفارش لغوشده یا مرجوع‌شده دریافت جدید ثبت نکنید.', 409);
        if (body.kind === 'settlement' && (body.method !== 'pasargad' || amount + fee > totals.pendingSettlement)) fail('مبلغ و کارمزد تسویه بیش از مبلغ منتظر تسویهٔ پاسارگاد است.', 409);
      } else if (saleId || fee || body.method !== 'card_to_card') fail('هزینه و سرمایه را بدون سفارش و کارمزد، در حساب بانکی ثبت کنید.');
      const entry: MoneyEntry = { id: crypto.randomUUID(), saleId, kind: body.kind, amount, fee, method: body.method,
        category: text(body.category, 'دسته'), reference, note: text(body.note, 'شرح', true), occurredAt: date(body.date), actor };
      store.set('accountingMoney', entry.id, entry); result = entry;
    } else if (action === 'return') {
      const sale = findSale(text(body.saleId, 'فروش', true));
      const previousReturns = list<ReturnEntry>('accountingReturns');
      const totals = saleTotals(sale, list('accountingMoney'), previousReturns);
      const amount = money(body.amount, 'بازپرداخت'); const shippingRefund = money(body.shippingRefund, 'بازپرداخت ارسال', true);
      if (amount > totals.paid - totals.refunded || amount < shippingRefund) fail('بازپرداخت باید در محدودهٔ وجه دریافت‌شده باشد.', 409);
      const previousShipping = previousReturns.filter(entry => entry.saleId === sale.id).reduce((sum, entry) => sum + entry.shippingRefund, 0);
      if (shippingRefund + previousShipping > sale.shippingReceived) fail('بازپرداخت ارسال بیش از هزینهٔ ارسال دریافتی است.');
      if (typeof body.restock !== 'boolean' || !Array.isArray(body.items) || body.items.length > sale.items.length) fail('جزئیات مرجوعی نامعتبر است.');
      if (sale.recognizedAt && !sale.items.every(item => lineCost(item) !== null || lineGoldCost(item) !== null && (item.overrideGoldPurchase || item.allocations.some(layer => layer.unitGoldCost !== undefined)))) fail('پیش از مرجوعی، هزینهٔ خرید فروش را تکمیل کنید.', 409);
      const selected = new Set<string>();
      const items = body.items.map((item: any) => {
        const line = sale.items.find(line => line.key === item.key);
        if (!line || selected.has(item.key)) fail('ردیف مرجوعی نامعتبر یا تکراری است.');
        selected.add(item.key); const count = quantity(item.quantity);
        if (count + returnedQuantity(previousReturns, sale.id, line.key) > line.quantity) fail('تعداد مرجوعی بیش از تعداد باقی‌مانده است.', 409);
        const layers = returnedCostLayers(line, returnedQuantity(previousReturns, sale.id, line.key), count);
        return { key: line.key, quantity: count, recoveredCost: body.restock ? layers.reduce((sum, layer) => sum + layer.quantity * layer.unitCost, 0) : 0 };
      });
      if (sale.recognizedAt && (!items.length || !amount)) fail('برای مرجوعی فروش، کالا و مبلغ بازپرداخت را وارد کنید.');
      if (!sale.recognizedAt && items.length) fail('برای سفارش تحویل‌نشده فقط بازپرداخت وجه ثبت کنید؛ لغو سفارش موجودی را آزاد می‌کند.');
      if (!amount) fail('مبلغ بازپرداخت باید مثبت باشد.');
      const entry: ReturnEntry = { id: crypto.randomUUID(), saleId: sale.id, amount, shippingRefund, items,
        restock: body.restock, reference: text(body.reference, 'پیگیری بازپرداخت', true), note: text(body.note, 'شرح مرجوعی', true), occurredAt: date(body.date), actor };
      if (previousReturns.some(previous => previous.reference === entry.reference)) fail('این پیگیری بازپرداخت قبلاً ثبت شده است.', 409);
      if (sale.recognizedAt && accountingDay(entry.occurredAt) < accountingDay(sale.recognizedAt)) fail('تاریخ مرجوعی نباید پیش از تکمیل فروش باشد.');
      for (const item of items) {
        if (!entry.restock) continue;
        const line = sale.items.find(line => line.key === item.key)!;
        const product = store.get<Product>('products', line.productId);
        if (!product || product.stock === undefined) fail('برای برگشت به موجودی، محصول با موجودی عددی لازم است.', 409);
        store.set('products', product.id, { ...product, stock: product.stock + item.quantity });
        // The returned piece becomes a new cost lot; fabrication remains in its cost.
        const layers = returnedCostLayers(line, returnedQuantity(previousReturns, sale.id, line.key), item.quantity,
          lotId => store.get<PurchaseLot>('accountingPurchases', lotId)?.costs);
        const goldLayers = returnedGoldLayers(line, returnedQuantity(previousReturns, sale.id, line.key), item.quantity);
        for (const [index, layer] of layers.entries()) {
          const goldLayer = goldLayers[index];
          const restoredGold = goldLayer?.unitGoldCost !== undefined && goldLayer.unitGoldWeight ? { weight: goldLayer.unitGoldWeight, costGrams: goldLayer.unitGoldCost, makingPercent: goldLayer.unitGoldMakingPercent ?? roundGrams((goldLayer.unitGoldCost / goldLayer.unitGoldWeight - 1) * 100) } : undefined;
          const lot: PurchaseLot = { id: `return-${entry.id}-${line.key}-${index}`, productId: product.id, title: line.title,
            quantity: layer.quantity, remaining: layer.quantity, costs: layer.costs, ...(restoredGold ? { goldPurchase: restoredGold } : {}), kind: 'opening',
            supplier: 'برگشت سالم از مشتری', reference: entry.reference, occurredAt: entry.occurredAt, createdAt: new Date().toISOString(), actor };
          store.set('accountingPurchases', lot.id, lot);
        }
      }
      store.set('accountingReturns', entry.id, entry);
      if (sale.recognizedAt && sale.items.every(line => returnedQuantity([...previousReturns, entry], sale.id, line.key) === line.quantity)) {
        const order = store.get<Order>('orders', sale.orderId);
        if (order) store.set('orders', order.id, { ...order, status: 'لغو شده', inventoryReleased: true, updatedAt: new Date().toISOString() });
        sale.status = 'لغو شده'; store.set('accountingSales', sale.id, sale);
      }
      result = entry;
    } else if (action === 'sale-delete') {
      // Removes one sale from the books only: the order, its status and the shop's stock are untouched.
      const sale = findSale(text(body.saleId, 'فروش', true));
      text(body.reason, 'دلیل حذف', true);
      const returnIds = list<ReturnEntry>('accountingReturns').filter(entry => entry.saleId === sale.id).map(entry => entry.id);
      const returnLots = list<PurchaseLot>('accountingPurchases').filter(lot => returnIds.some(id => lot.id.startsWith(`return-${id}-`)));
      if (returnLots.some(lot => lot.remaining !== lot.quantity)) fail('کالای مرجوعیِ این فروش دوباره فروخته شده است؛ ابتدا آن فروش را حذف کنید.', 409);
      // Pieces this sale took from purchases go back, so their cost is available again.
      for (const line of sale.items) for (const allocation of line.allocations) {
        const lot = store.get<PurchaseLot>('accountingPurchases', allocation.lotId);
        if (lot) store.set('accountingPurchases', lot.id, { ...lot, remaining: Math.min(lot.quantity, lot.remaining + allocation.quantity) });
      }
      for (const lot of returnLots) store.map('accountingPurchases').delete(lot.id);
      for (const id of returnIds) store.map('accountingReturns').delete(id);
      for (const entry of list<MoneyEntry>('accountingMoney')) if (entry.saleId === sale.id) store.map('accountingMoney').delete(entry.id);
      store.map('accountingSales').delete(sale.id);
      store.set('accountingMeta', excludedKey(sale.orderId), { at: new Date().toISOString(), actor });
      result = { id: sale.id, trackingCode: sale.trackingCode, customerName: sale.customerName, totalPrice: sale.totalPrice, deleted: true };
    } else if (action === 'reset') {
      // A fresh start: every accounting record goes. Products, stock, orders and the
      // default cost settings stay. Finished orders never return to the new books;
      // orders still in progress are entered again unless the admin excludes them too.
      if (body.confirm !== RESET_CONFIRMATION) fail(`برای تأیید، عبارت «${RESET_CONFIRMATION}» را بنویسید.`);
      if (typeof body.keepOpenOrders !== 'boolean') fail('وضعیت سفارش‌های در جریان را مشخص کنید.');
      const removed: Record<string, number> = {};
      for (const bucket of ['accountingPurchases', 'accountingSales', 'accountingMoney', 'accountingReturns', 'accountingAudit', 'accountingActions']) {
        removed[bucket] = store.map(bucket).size;
        for (const key of [...store.map(bucket).keys()]) store.map(bucket).delete(key);
      }
      const now = new Date().toISOString();
      let excluded = 0;
      for (const order of list<Order>('orders')) {
        const finished = ['تکمیل شده', 'رد شده', 'لغو شده'].includes(order.status);
        if (finished || !body.keepOpenOrders) { store.set('accountingMeta', excludedKey(order.id), { at: now, actor }); excluded++; }
      }
      store.set('accountingMeta', 'resetAt', { at: now, actor });
      result = { id: 'reset', at: now, removed, excludedOrders: excluded };
    } else fail('عملیات حسابداری یافت نشد.', 404);
    touch(); audit(action, actor, result?.id || body.saleId || '', body);
    store.set('accountingActions', actionId, { hash, result });
    return result;
  }

  /** Pieces of a product sitting in active (not completed, cancelled or released) orders. */
  function heldQuantity(productId: string): number {
    return list<Order>('orders').filter(order => order.status !== 'تکمیل شده' && !['لغو شده', 'رد شده'].includes(order.status) && !order.inventoryReleased)
      .reduce((sum, order) => sum + order.items.filter(item => item.productId === productId).reduce((n, item) => n + item.quantity, 0), 0);
  }

  function productPurchaseLots(productId: string) {
    return list<PurchaseLot>('accountingPurchases').filter(lot => lot.productId === productId);
  }

  /** What the product form shows: the price last typed there (or the newest purchase), and how much stock it covers. */
  function productPurchaseCost(product: Product): ProductPurchaseCostState {
    const gold = !!productGoldSale(product, DEFAULT_SETTINGS);
    const lots = productPurchaseLots(product.id);
    const covered = lots.reduce((sum, lot) => sum + lot.remaining, 0);
    const newest = [...lots].sort((a, b) => Number(b.source === 'product-form') - Number(a.source === 'product-form') || b.createdAt.localeCompare(a.createdAt))[0];
    const locked = lots.filter(lot => lot.source === 'product-form' && lot.remaining !== lot.quantity).length;
    return { gold, covered, available: (product.stock || 0) + heldQuantity(product.id), locked,
      ...(newest ? { makingPercent: newest.goldPurchase?.makingPercent, cashCost: costSum(newest.costs) } : {}) };
  }

  /**
   * Saves the purchase cost typed in the product form as opening stock in the books.
   * Unsold product-form lots are corrected to the new price; stock no lot covers yet gets a new opening lot.
   * Lots already used by a sale keep their price, so past profit never changes.
   */
  function setProductPurchaseCost(product: Product, input: ProductPurchaseCost, actor: string): ProductPurchaseCostResult {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('قیمت خرید نامعتبر است.');
    const gold = !!productGoldSale(product, DEFAULT_SETTINGS);
    let grams: GoldPurchase | undefined;
    if (gold) {
      if (input.makingPercent === undefined) fail('درصد اجرت خرید طلا را وارد کنید.');
      grams = goldPurchase({ weight: product.weight, makingPercent: input.makingPercent });
    } else if (input.makingPercent !== undefined) fail('اجرت خرید فقط برای محصول طلایی با قیمت وزنی است.');
    const cash = money(input.cashCost, gold ? 'هزینهٔ تومانی (مروارید و غیره)' : 'قیمت خرید', gold);
    if (!gold && cash <= 0) fail('قیمت خرید هر عدد را به تومان وارد کنید.');
    const part: keyof CostParts = product.pricingMode === 'tokeniko' || (gold && !product.pearlPrice) ? 'other' : 'pearl';
    const nextCosts = { ...emptyCosts(), [part]: cash };
    const now = new Date().toISOString();
    const result: ProductPurchaseCostResult = { status: 'unchanged', added: 0, updated: 0, locked: 0 };

    for (const lot of productPurchaseLots(product.id).filter(lot => lot.source === 'product-form')) {
      if (lot.remaining !== lot.quantity) { result.locked++; continue; }
      if (JSON.stringify(lot.costs) === JSON.stringify(nextCosts) && JSON.stringify(lot.goldPurchase) === JSON.stringify(grams)) continue;
      const next: PurchaseLot = { ...lot, costs: nextCosts, title: product.title };
      if (grams) next.goldPurchase = grams; else delete next.goldPurchase;
      store.set('accountingPurchases', lot.id, next);
      audit('اصلاح قیمت خرید از فرم محصول', actor, lot.id, { before: lot, after: next });
      result.updated++;
    }

    const covered = productPurchaseLots(product.id).reduce((sum, lot) => sum + lot.remaining, 0);
    const missing = (product.stock || 0) + heldQuantity(product.id) - covered;
    if (missing > 0) {
      const lot: PurchaseLot = { id: crypto.randomUUID(), productId: product.id, title: product.title,
        quantity: missing, remaining: missing, costs: nextCosts, ...(grams ? { goldPurchase: grams } : {}), kind: 'opening',
        supplier: 'ثبت از فرم محصول', reference: '', occurredAt: accountingDate(), createdAt: now, actor, source: 'product-form' };
      store.set('accountingPurchases', lot.id, lot);
      audit('ثبت موجودی اولیه از فرم محصول', actor, lot.id, lot);
      result.added = missing;
    }
    result.status = result.added ? 'created' : result.updated ? 'updated' : covered === 0 ? 'no-stock' : 'unchanged';
    if (result.added || result.updated) touch();
    return result;
  }

  function snapshot(from = '', to = '', channel = ''): AccountingData {
    try {
      if (from) { from = normalizeAccountingDay(from); accountingDate(from); }
      if (to) { to = normalizeAccountingDay(to); accountingDate(to); }
    } catch (error) { fail((error as Error).message); }
    if (from && to && from > to) fail('شروع بازه باید پیش از پایان باشد.');
    if (channel && !['site', 'instagram'].includes(channel)) fail('کانال فروش نامعتبر است.');
    const inRange = (iso: string) => { const day = accountingDay(iso); return (!from || day >= from) && (!to || day <= to); };
    const purchases = list<PurchaseLot>('accountingPurchases').sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    const sales = list<AccountingSale>('accountingSales').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const allEntries = list<MoneyEntry>('accountingMoney');
    const entries = allEntries.filter(entry => !entry.voidedAt); const returns = list<ReturnEntry>('accountingReturns');
    const selected = sales.filter(sale => !channel || sale.channel === channel);
    const totals = Object.fromEntries(sales.map(sale => [sale.id, saleTotals(sale, entries, returns)]));
    const goldTotals = Object.fromEntries(sales.map(sale => [sale.id, saleGoldTotals(sale, returns)]));
    const gold = { revenueGrams: 0, costGrams: 0, profitGrams: 0 as number | null, knownProfitGrams: 0, missingCosts: 0,
      purchasedWeightGrams: 0, purchaseCostGrams: 0, inventoryWeightGrams: 0, inventoryCostGrams: 0 };
    for (const lot of purchases) if (lot.goldPurchase) {
      gold.inventoryWeightGrams += lot.remaining * lot.goldPurchase.weight; gold.inventoryCostGrams += lot.remaining * lot.goldPurchase.costGrams;
      if (!lot.id.startsWith('return-') && inRange(lot.occurredAt)) { gold.purchasedWeightGrams += lot.quantity * lot.goldPurchase.weight; gold.purchaseCostGrams += lot.quantity * lot.goldPurchase.costGrams; }
    }
    const addGold = (r: number, c: number | null, known = true) => {
      gold.revenueGrams += r; gold.costGrams += c || 0;
      if (!known || c === null) gold.missingCosts++; else gold.knownProfitGrams += r - c;
    };
    for (const sale of selected) {
      if (!sale.recognizedAt) continue;
      if (inRange(sale.recognizedAt)) { const original = saleGoldTotals(sale, []); addGold(original.revenueGrams, original.costGrams); }
      const prior: ReturnEntry[] = [];
      for (const entry of returns.filter(entry => entry.saleId === sale.id)) {
        if (inRange(entry.occurredAt)) { const movement = goldReturnMovement(sale, entry, prior); addGold(-movement.revenueGrams, movement.costGrams === null ? null : -movement.costGrams, movement.known); }
        prior.push(entry);
      }
    }
    for (const key of Object.keys(gold)) if (key !== 'missingCosts' && key !== 'profitGrams') gold[key] = roundGrams(gold[key]);
    gold.profitGrams = gold.missingCosts ? null : gold.knownProfitGrams;
    const daily = new Map<string, { day: string; revenue: number; profit: number | null }>();
    const byProduct = new Map<string, { productId: string; title: string; revenue: number; quantity: number; profit: number | null }>();
    const channelSummary = ['site', 'instagram'].map(name => ({ channel: name, revenue: 0, profit: 0 as number | null, missingCosts: 0 }));
    let revenue = 0, cost = 0, expenses = 0, refunds = 0, missingCosts = 0, knownProfit = 0, taxAmount = 0;
    function add(iso: string, sale: AccountingSale | undefined, r: number, c: number | null, e: number) {
      const day = accountingDay(iso); const row = daily.get(day) || { day, revenue: 0, profit: 0 };
      row.revenue += r; row.profit = row.profit === null || c === null ? null : row.profit + r - c - e; daily.set(day, row);
      revenue += r; cost += c || 0; expenses += e;
      if (c !== null) knownProfit += r - c - e;
      if (sale) {
        const summary = channelSummary.find(summary => summary.channel === sale.channel)!;
        summary.revenue += r; summary.profit = summary.profit === null || c === null ? null : summary.profit + r - c - e;
      }
    }
    for (const sale of selected) {
      const lines = sale.items.map(lineCost);
      if (sale.recognizedAt && inRange(sale.recognizedAt)) {
        const known = lines.every(value => value !== null);
        if (!known) { missingCosts++; channelSummary.find(summary => summary.channel === sale.channel)!.missingCosts++; }
        const saleTax = invoiceTaxAmount(sale); taxAmount += saleTax;
        add(sale.recognizedAt, sale, sale.totalPrice - saleTax, known ? lines.reduce<number>((sum, value) => sum + (value || 0), 0) : null, 0);
        for (const line of sale.items) {
          const row = byProduct.get(line.productId) || { productId: line.productId, title: line.title, revenue: 0, quantity: 0, profit: 0 };
          const c = lineCost(line); const net = line.totalPrice - (line.tax?.amount || 0) * line.quantity;
          row.revenue += net; row.quantity += line.quantity;
          row.profit = row.profit === null || c === null ? null : row.profit + net - c;
          byProduct.set(line.productId, row);
        }
      }
      if (sale.expensesAt && inRange(sale.expensesAt)) add(sale.expensesAt, sale, 0, 0, sale.packaging + sale.shippingPaid + sale.otherCosts - sale.shippingReceived);
      for (const entry of entries.filter(entry => entry.saleId === sale.id && inRange(entry.occurredAt))) if (entry.fee) add(entry.occurredAt, sale, 0, 0, entry.fee);
      for (const entry of returns.filter(entry => entry.saleId === sale.id && inRange(entry.occurredAt))) {
        refunds += entry.amount;
        const recoveredCost = entry.items.reduce((sum, item) => sum + item.recoveredCost, 0);
        // An unknown Toman purchase basis stays unknown in a later return period.
        const returnKnown = !sale.recognizedAt || entry.items.every(item => lineCost(sale.items.find(line => line.key === item.key)!) !== null);
        if (!returnKnown) { missingCosts++; channelSummary.find(summary => summary.channel === sale.channel)!.missingCosts++; }
        const refundTax = sale.recognizedAt ? returnTaxAmount(sale, entry) : 0; taxAmount -= refundTax;
        add(entry.occurredAt, sale, sale.recognizedAt ? -(entry.amount - entry.shippingRefund - refundTax) : 0, returnKnown ? -recoveredCost : null, sale.expensesAt ? entry.shippingRefund : 0);
        const refundLines = returnMoneyLines(sale, entry);
        for (const [index, item] of entry.items.entries()) {
          const line = sale.items.find(line => line.key === item.key)!;
          const row = byProduct.get(line.productId) || { productId: line.productId, title: line.title, revenue: 0, quantity: 0, profit: 0 };
          const refund = refundLines[index].net;
          row.revenue -= refund; row.quantity -= item.quantity;
          row.profit = row.profit === null || lineCost(line) === null ? null : row.profit - refund + item.recoveredCost;
          byProduct.set(line.productId, row);
        }
      }
    }
    for (const entry of entries) if (entry.kind === 'expense' && inRange(entry.occurredAt) && !channel) add(entry.occurredAt, undefined, 0, 0, entry.amount);
    let cashMovement = 0;
    if (!channel) {
      for (const entry of entries.filter(entry => inRange(entry.occurredAt))) {
        if (['capital', 'opening', 'settlement'].includes(entry.kind)) cashMovement += entry.amount;
        if (entry.kind === 'receipt' && entry.method === 'card_to_card') cashMovement += entry.amount - entry.fee;
        if (['expense', 'withdrawal', 'tax_payment'].includes(entry.kind)) cashMovement -= entry.amount;
      }
      cashMovement -= purchases.filter(lot => lot.kind === 'purchase' && inRange(lot.occurredAt)).reduce((sum, lot) => sum + costSum(lot.costs) * lot.quantity, 0);
      cashMovement -= returns.filter(entry => inRange(entry.occurredAt)).reduce((sum, entry) => sum + entry.amount, 0);
      cashMovement -= sales.filter(sale => sale.expensesAt && inRange(sale.expensesAt)).reduce((sum, sale) => sum + sale.packaging + sale.shippingPaid + sale.otherCosts, 0);
      cashMovement -= sales.reduce((sum, sale) => sum + sale.items.reduce((n, line) => n +
        (line.extraAssemblyPaid && line.extraAssemblyPaidAt && inRange(line.extraAssemblyPaidAt) ? line.extraAssembly * line.quantity : 0), 0), 0);
    }
    const catalog = list<Product>('products').map(product => {
      const held = list<Order>('orders').filter(order => order.status !== 'تکمیل شده' && !['لغو شده', 'رد شده'].includes(order.status) && !order.inventoryReleased)
        .reduce((sum, order) => sum + order.items.filter(item => item.productId === product.id).reduce((n, item) => n + item.quantity, 0), 0);
      const known = purchases.filter(lot => lot.productId === product.id).reduce((sum, lot) => sum + lot.remaining, 0);
      const saleTerms = productGoldSale(product, store.get('settings', 'pricing') || DEFAULT_SETTINGS);
      return { id: product.id, title: product.title, weight: product.weight, isGold: !!saleTerms, goldSale: saleTerms, stock: product.stock ?? null, held,
        knownQuantity: known, unknownQuantity: Math.max(0, (product.stock || 0) + held - known),
        inventoryCost: purchases.filter(lot => lot.productId === product.id).reduce((sum, lot) => sum + lot.remaining * costSum(lot.costs), 0) };
    });
    const unknownStock = catalog.reduce((sum, product) => sum + product.unknownQuantity, 0);
    const periodPurchases = purchases.filter(lot => lot.kind === 'purchase' && inRange(lot.occurredAt));
    return { catalog, revision: revision(), settings: settings(), purchases, sales, money: allEntries, returns,
      audit: list<AccountingAudit>('accountingAudit').sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 200), totals, goldTotals,
      report: { gold, revenue, taxAmount, taxPayments: channel ? 0 : entries.filter(entry => entry.kind === 'tax_payment' && inRange(entry.occurredAt)).reduce((sum, entry) => sum + entry.amount, 0), cost, expenses, profit: missingCosts ? null : revenue - cost - expenses, knownProfit, missingCosts, refunds,
        inventoryCost: purchases.reduce((sum, lot) => sum + lot.remaining * costSum(lot.costs), 0), unknownStock,
        pendingSettlement: selected.reduce((sum, sale) => sum + totals[sale.id].pendingSettlement, 0),
        receivables: selected.filter(sale => !['لغو شده', 'رد شده'].includes(sale.status)).reduce((sum, sale) => sum + Math.max(0, totals[sale.id].balance), 0),
        purchaseAmount: periodPurchases.reduce((sum, lot) => sum + lot.quantity * costSum(lot.costs), 0),
        purchaseQuantity: periodPurchases.reduce((sum, lot) => sum + lot.quantity, 0),
        siteOrderCount: sales.filter(sale => sale.channel === 'site' && inRange(sale.createdAt)).length,
        siteSoldQuantity: sales.filter(sale => sale.channel === 'site' && sale.recognizedAt && inRange(sale.recognizedAt)).reduce((sum, sale) => sum + sale.items.reduce((n, line) => n + line.quantity, 0), 0)
          - returns.filter(entry => entry.items.length && inRange(entry.occurredAt) && sales.find(sale => sale.id === entry.saleId)?.channel === 'site').reduce((sum, entry) => sum + entry.items.reduce((n, item) => n + item.quantity, 0), 0),
        cashMovement, channels: channelSummary, daily: [...daily.values()].sort((a, b) => b.day.localeCompare(a.day)), products: [...byProduct.values()] } };
  }
  return { syncOrder, syncSiteOrders, assertStatusChange, settleStatusChange, mutate, snapshot, productPurchaseCost, setProductPurchaseCost };
}

