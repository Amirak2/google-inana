// Orders placed from the partner calculator. These bars are not shop products: they have no stock row,
// so they are never reserved, deducted or restocked. Their ids start with "partner:".
import { barFromRequest, quotePartnerBar, type PartnerBar, type PartnerGroup } from './partnerCalculator.ts';

const PREFIX = 'partner:';
export const MAX_PARTNER_QUANTITY = 100;
export const isPartnerItem = (productId: unknown): boolean => typeof productId === 'string' && productId.startsWith(PREFIX);

export class PartnerOrderError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) { super(message); this.statusCode = statusCode; }
}

/** Checks the list and adds up repeated bars. */
export function partnerOrderLines(items: unknown): { id: string; group: PartnerGroup; bar: PartnerBar; quantity: number }[] {
  if (!Array.isArray(items) || items.length < 1 || items.length > 50) throw new PartnerOrderError('فهرست خرید باید بین ۱ تا ۵۰ ردیف داشته باشد.');
  const lines = new Map<string, { id: string; group: PartnerGroup; bar: PartnerBar; quantity: number }>();
  for (const item of items) {
    const { group, bar } = barFromRequest(item);
    const quantity = item.quantity;
    const id = `${PREFIX}${group.id}:${Number(item.item)}`;
    const total = (lines.get(id)?.quantity || 0) + quantity;
    if (!Number.isInteger(quantity) || quantity < 1 || total > MAX_PARTNER_QUANTITY) throw new PartnerOrderError('تعداد هر شمش باید بین ۱ تا ۱۰۰ باشد.');
    lines.set(id, { id, group, bar, quantity: total });
  }
  return [...lines.values()];
}

/** Prices the list with live figures only; a price typed by the buyer is never accepted for payment. */
export async function pricePartnerOrder(items: unknown, live: (group: PartnerGroup, bar: PartnerBar) => Promise<{ rate?: number; sitePrice?: number }>) {
  const lines = partnerOrderLines(items);
  return Promise.all(lines.map(async ({ id, group, bar, quantity }) => {
    const title = `${bar.name} — ${bar.weight.toLocaleString('fa-IR', { useGrouping: false })} گرم (${group.title})`;
    const { rate, sitePrice } = await live(group, bar);
    if (!rate || !sitePrice) throw new PartnerOrderError(`قیمت لحظه‌ای «${title}» الان در دسترس نیست. کمی بعد دوباره تلاش کنید.`, 503);
    const unitPrice = quotePartnerBar(bar, group.metal, rate, sitePrice).customerPrice;
    return {
      productId: id, productTitle: title, productImage: '', weight: bar.weight, unitPrice, quantity, totalPrice: unitPrice * quantity,
      goldPriceAtOrder: 0, makingChargePercent: 0,
      // Bullion in the books: money only, no gram-based gold sale.
      priceSource: 'tokeniko' as const,
    };
  }));
}
