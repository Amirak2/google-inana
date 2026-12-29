// Bulk-buyer calculator for partners ("همکار"). Prices follow the partner price list:
// the partner price is built from the day's rate and the partner percentage, exactly as in
// the shop's Excel sheet, and the gap to the site price is split in three equal shares
// (buyer, Inana, Zioto contact). Only the buyer's share is ever sent to a partner.

export type RateKind = 'z24' | 'z18' | 'zs' | 't24' | 'ts';

export interface PartnerBar { name: string; weight: number; percent: number }
export interface PartnerGroup { id: string; title: string; rate: RateKind; metal: 'gold' | 'silver'; items: PartnerBar[] }

export const RATE_INFO: Record<RateKind, { label: string; short: string; help: string; min: number; max: number }> = {
  z24: { label: 'نرخ لحظه‌ای طلای ۹۹۵ در سایت زیوتو (تومان/گرم)', short: 'طلای ۹۹۵ زیوتو', help: 'بالای صفحه‌ی اول سایت زیوتو نوشته شده است.', min: 5e6, max: 3e8 },
  z18: { label: 'نرخ لحظه‌ای طلای ۱۸ عیار در سایت زیوتو (تومان/گرم)', short: 'طلای ۱۸ عیار زیوتو', help: 'بالای صفحه‌ی اول سایت زیوتو نوشته شده است.', min: 4e6, max: 2.5e8 },
  zs: { label: 'نرخ لحظه‌ای نقره ۹۹۹۹ در سایت زیوتو (تومان/گرم)', short: 'نقره زیوتو', help: 'بالای صفحه‌ی اول سایت زیوتو نوشته شده است.', min: 5e4, max: 5e6 },
  t24: { label: 'قیمت فروش طلای ۲۴ عیار خلوص ۹۹۵ در توکنیکو (تومان/گرم)', short: 'طلای ۹۹۵ توکنیکو', help: 'در توکنیکو، «قیمت لحظه‌ای» ← «قیمت فروش». عدد به ریال است؛ یک صفر آخرش را بردارید.', min: 5e6, max: 3e8 },
  ts: { label: 'قیمت فروش نقره خلوص ۹۹۹.۹ در توکنیکو (تومان/گرم)', short: 'نقره توکنیکو', help: 'در توکنیکو، «قیمت لحظه‌ای» ← «قیمت فروش». عدد به ریال است؛ یک صفر آخرش را بردارید.', min: 5e4, max: 5e6 },
};

export const PARTNER_GROUPS: PartnerGroup[] = [
  {
    id: 'zioto-gold', title: "شمش طلای ۲۴ عیار زیوتو", rate: 'z24', metal: 'gold',
    items: [
      { name: "طلا 995 مینتینگ کیدز", weight: 0.1, percent: 5.29 },
      { name: "طلا 995 مینتینگ", weight: 0.5, percent: 3.9 },
      { name: "طلا 995 مینتینگ", weight: 1, percent: 2.54 },
      { name: "طلا 995 مینتینگ", weight: 2.5, percent: 2.3 },
      { name: "طلا 995 مینتینگ", weight: 5, percent: 2.11 },
      { name: "طلا 995 مینتینگ", weight: 10, percent: 1.34 },
      { name: "طلا 995 مینتینگ", weight: 20, percent: 0.88 },
      { name: "طلا 995 مینتینگ", weight: 31.1, percent: 0.8 },
      { name: "طلا 995 کستینگ", weight: 50, percent: 0.7 },
      { name: "طلا 995 کستینگ", weight: 100, percent: 0.67 },
      { name: "طلا 995 کستینگ", weight: 250, percent: 0.65 },
      { name: "طلا 995 کستینگ", weight: 500, percent: 0.62 },
      { name: "طلا 995 کستینگ", weight: 1000, percent: 0.58 },
      { name: "طلا 999.9 مینتینگ (زیوتو پلاس)", weight: 1, percent: 3.91 },
      { name: "طلا 999.9 مینتینگ (زیوتو پلاس)", weight: 5, percent: 2.77 },
      { name: "طلا 999.9 مینتینگ (زیوتو پلاس)", weight: 10, percent: 1.67 },
    ],
  },
  {
    id: 'tokeniko-gold', title: "شمش طلای ۲۴ عیار توکنیکو", rate: 't24', metal: 'gold',
    items: [
      { name: "طلا 995 مینتینگ الیپس", weight: 0.5, percent: 2.9 },
      { name: "طلا 995 مینتینگ الیپس", weight: 1, percent: 2.1 },
      { name: "طلا 995 مینتینگ", weight: 0.5, percent: 4.8 },
      { name: "طلا 995 مینتینگ", weight: 1, percent: 3.21 },
      { name: "طلا 995 مینتینگ", weight: 2.5, percent: 2.9 },
      { name: "طلا 995 مینتینگ", weight: 5, percent: 2.27 },
      { name: "طلا 995 سیم‌کارتی", weight: 5, percent: 3 },
      { name: "طلا 995 مینتینگ", weight: 10, percent: 1.43 },
      { name: "طلا 995 سیم‌کارتی", weight: 10, percent: 1.8 },
      { name: "طلا 995 مینتینگ", weight: 20, percent: 0.97 },
      { name: "طلا 995 مینتینگ", weight: 31.1, percent: 0.9 },
      { name: "طلا 995 مینتینگ", weight: 50, percent: 0.78 },
      { name: "طلا 995 مینتینگ", weight: 100, percent: 0.74 },
      { name: "طلا 995 کستینگ", weight: 250, percent: 0.68 },
      { name: "طلا 995 کستینگ", weight: 500, percent: 0.63 },
      { name: "طلا 995 کستینگ", weight: 1000, percent: 0.6 },
    ],
  },
  {
    id: 'zioto-silver', title: "شمش نقره زیوتو و زیبوکو", rate: 'zs', metal: 'silver',
    items: [
      { name: "نقره مینتینگ", weight: 0.5, percent: 54 },
      { name: "نقره مینتینگ", weight: 1, percent: 43.2 },
      { name: "نقره کیدز", weight: 2.5, percent: 22 },
      { name: "نقره مینتینگ", weight: 2.5, percent: 21.6 },
      { name: "نقره مینتینگ", weight: 5, percent: 13.4 },
      { name: "نقره مینتینگ", weight: 10, percent: 10.5 },
      { name: "نقره مینتینگ", weight: 15, percent: 9.4 },
      { name: "نقره مینتینگ", weight: 31.1, percent: 5.1 },
      { name: "نقره کستینگ", weight: 50, percent: 3.2 },
      { name: "نقره کستینگ", weight: 100, percent: 2.6 },
      { name: "نقره کستینگ", weight: 250, percent: 1.4 },
      { name: "نقره کستینگ", weight: 500, percent: 1.3 },
      { name: "نقره کستینگ", weight: 1000, percent: 0.8 },
      { name: "نقره کستینگ", weight: 3110, percent: 0.6 },
      { name: "نقره ساچمه", weight: 25, percent: 2.3 },
      { name: "نقره ساچمه", weight: 50, percent: 2 },
      { name: "نقره ساچمه", weight: 100, percent: 1.7 },
      { name: "نقره کستینگ زیبوکو", weight: 31.1, percent: 3.8 },
    ],
  },
  {
    id: 'tokeniko-silver', title: "شمش نقره توکنیکو", rate: 'ts', metal: 'silver',
    items: [
      { name: "نقره مینتینگ", weight: 10, percent: 12.2 },
      { name: "نقره مینتینگ", weight: 20, percent: 8.4 },
      { name: "نقره مینتینگ", weight: 31.1, percent: 5.8 },
      { name: "نقره مینتینگ", weight: 50, percent: 5.3 },
      { name: "نقره مینتینگ", weight: 100, percent: 4.2 },
      { name: "نقره کستینگ", weight: 250, percent: 1.4 },
      { name: "نقره کستینگ", weight: 500, percent: 1.3 },
      { name: "نقره کستینگ", weight: 1000, percent: 0.7 },
      { name: "نقره کستینگ", weight: 3110, percent: 0.6 },
      { name: "نقره ساچمه", weight: 31.1, percent: 2.6 },
      { name: "نقره ساچمه", weight: 62.2, percent: 2.4 },
      { name: "نقره ساچمه", weight: 93.3, percent: 2.1 },
      { name: "نقره ساچمه", weight: 124.4, percent: 1.8 },
      { name: "نقره ساچمه", weight: 155.5, percent: 1.5 },
    ],
  },
  {
    id: 'pelako', title: "پلاک طلای ۱۸ عیار پلاکو", rate: 'z18', metal: 'gold',
    items: [
      { name: "طلا 750 مینتینگ", weight: 0.1, percent: 8 },
      { name: "طلا 750 مینتینگ", weight: 0.2, percent: 5.6 },
      { name: "طلا 750 مینتینگ", weight: 0.3, percent: 4.5 },
      { name: "طلا 750 مینتینگ", weight: 0.4, percent: 3.7 },
      { name: "طلا 750 مینتینگ", weight: 0.5, percent: 3.3 },
    ],
  },
];

const ceilTo = (value: number, step: number) => Math.ceil(Math.round(value * 100) / 100 / step) * step;

export interface PartnerQuote {
  sitePrice: number; customerPrice: number; saving: number; discount: number;
  // Internal figures, only for administrators.
  partnerPrice: number; gap: number; share: number;
}

/** Gold tax is 10% of the fee, silver tax is 10% of the whole price. The partner price is exact, to one toman; only the buyer's price is rounded up. */
export function quotePartnerBar(bar: PartnerBar, metal: 'gold' | 'silver', rate: number, sitePrice: number): PartnerQuote {
  const raw = bar.weight * rate;
  const fee = raw * bar.percent / 100;
  const partnerPrice = Math.round(metal === 'gold' ? raw + fee * 1.1 : (raw + fee) * 1.1);
  const gap = sitePrice - partnerPrice;
  const customerPrice = gap > 0 ? ceilTo(sitePrice - gap / 3, 1000) : sitePrice;
  return {
    sitePrice, customerPrice, saving: sitePrice - customerPrice, discount: (sitePrice - customerPrice) / sitePrice,
    partnerPrice, gap, share: gap > 0 ? (customerPrice - partnerPrice) / 2 : 0,
  };
}

export class PartnerQuoteError extends Error { statusCode = 400; }

/** The chosen bar, or a PartnerQuoteError. */
export function barFromRequest(body: any): { group: PartnerGroup; bar: PartnerBar } {
  const group = PARTNER_GROUPS.find(item => item.id === body?.group);
  const index = Number(body?.item);
  const bar = group && Number.isInteger(index) ? group.items[index] : undefined;
  if (!group || !bar) throw new PartnerQuoteError('شمش انتخاب‌شده معتبر نیست.');
  return { group, bar };
}

/** Validates a request body and returns the quote, or throws a PartnerQuoteError with a Persian message. */
export function quoteFromRequest(body: any): { group: PartnerGroup; bar: PartnerBar; quote: PartnerQuote } {
  const { group, bar } = barFromRequest(body);
  const rate = Number(body?.rate), sitePrice = Number(body?.sitePrice);
  const info = RATE_INFO[group.rate];
  if (!Number.isFinite(rate) || rate < info.min || rate > info.max) throw new PartnerQuoteError('نرخ روز درست به نظر نمی‌رسد؛ واحد (تومان) را دوباره چک کنید.');
  if (!Number.isFinite(sitePrice) || sitePrice <= 0 || sitePrice > 1e12) throw new PartnerQuoteError('قیمت سایت معتبر نیست.');
  return { group, bar, quote: quotePartnerBar(bar, group.metal, Math.round(rate), Math.round(sitePrice)) };
}
