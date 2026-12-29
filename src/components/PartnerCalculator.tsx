import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Calculator, Printer, Trash2, X } from 'lucide-react';
import { getAuthHeaders } from '../utils/authHelper';
import { readApiResponse } from '../utils/apiResponse';
import { formatToman, toPersianDigits } from '../utils/persianFormatter';
import { useAuth } from '../context/AuthContext';
import { PartnerCheckout } from './PartnerCheckout';

type RateKind = 'z24' | 'z18' | 'zs' | 't24' | 'ts';
interface Bar { name: string; weight: number; percent: number }
interface Group { id: string; title: string; rate: RateKind; items: Bar[] }
interface RateInfo { label: string; short: string; help: string; min: number; max: number }
interface Quote {
  rate: number; sitePrice: number; customerPrice: number; saving: number; discount: number;
  internal?: { partnerPrice: number; gap: number; share: number };
}
/** The server's answer for one bar: today's live figures (null when not available) and the price. */
interface Answer { bar: string; live: { rate: number | null; sitePrice: number | null }; at: number; quote: Quote | null }
interface Line { groupId: string; item: number; group: string; name: string; weight: number; rate: number; rateName: string; quote: Quote; qty: number }

// Persian and Arabic digits and separators are accepted; the value is kept as a whole number of toman.
const latin = (text: string) => text.replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
const toNumber = (text: string) => Number(latin(text).replace(/[^0-9]/g, '')) || 0;
const grouped = (text: string) => { const n = toNumber(text); return n ? toPersianDigits(n.toLocaleString('en-US')) : ''; };
const percent = (value: number) => `${toPersianDigits((value * 100).toFixed(2))}٪`;
const weightText = (w: number) => toPersianDigits(String(w));
const toman = (n: number) => formatToman(n, false);

const REFRESH_MS = 60_000;
const timeText = (at: number) => new Intl.DateTimeFormat('fa-IR', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' }).format(at);

const inputClass = 'w-full min-h-12 bg-[#060B14] border border-slate-700 focus:border-[#D4AF37] rounded-xl px-3 text-base text-white outline-none';

/** Bulk-buyer calculator for partners. The server computes every price; this page only shows the result. */
export const PartnerCalculator: React.FC = () => {
  const { isAdmin } = useAuth();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [rates, setRates] = useState<Record<RateKind, RateInfo> | null>(null);
  const [loadError, setLoadError] = useState('');
  const [groupIndex, setGroupIndex] = useState(0);
  const [itemIndex, setItemIndex] = useState(0);
  const [rateText, setRateText] = useState<Partial<Record<RateKind, string>>>({});
  const [priceText, setPriceText] = useState('');
  const [qtyText, setQtyText] = useState('1');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [quoteError, setQuoteError] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [paying, setPaying] = useState(false);
  const request = useRef(0);

  useEffect(() => {
    fetch('/api/partner/bars', { headers: getAuthHeaders(), credentials: 'same-origin', cache: 'no-store' })
      .then(response => readApiResponse<{ groups: Group[]; rates: Record<RateKind, RateInfo> }>(response, 'دریافت فهرست شمش‌ها انجام نشد.'))
      .then(data => { setGroups(data.groups); setRates(data.rates); })
      .catch(error => setLoadError(error instanceof Error ? error.message : 'ارتباط با سرور برقرار نشد.'));
  }, []);

  const group = groups?.[groupIndex];
  const bar = group?.items[itemIndex];
  const info = group && rates ? rates[group.rate] : undefined;
  // Typed figures are only needed (and only used by the server) when a live one is not available.
  const typedRate = group ? toNumber(rateText[group.rate] || '') : 0;
  const typedPrice = toNumber(priceText);
  const rateOk = !!info && typedRate >= info.min && typedRate <= info.max;
  const barKey = group ? `${group.id}/${itemIndex}` : '';
  const current = answer?.bar === barKey ? answer : null;
  const quote = current?.quote || null;

  // Prices move during the day: ask again every minute while the page is being looked at.
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') setRefresh(n => n + 1); };
    const id = window.setInterval(again, REFRESH_MS);
    document.addEventListener('visibilitychange', again);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', again); };
  }, []);

  // A price typed for one bar must not be used for the next one.
  useEffect(() => { setPriceText(''); }, [barKey]);

  // The server finds today's rate and site price itself; a short pause lets typing finish.
  useEffect(() => {
    setQuoteError('');
    if (!group || !bar) return;
    const id = ++request.current;
    const timer = window.setTimeout(async () => {
      try {
        const query = new URLSearchParams({ group: group.id, item: String(itemIndex) });
        if (rateOk) query.set('rate', String(typedRate));
        if (typedPrice) query.set('sitePrice', String(typedPrice));
        const response = await fetch(`/api/partner/quote?${query}`, { headers: getAuthHeaders(), credentials: 'same-origin', cache: 'no-store' });
        const data = await readApiResponse<Omit<Answer, 'bar'>>(response, 'محاسبه انجام نشد.');
        if (id === request.current) setAnswer({ ...data, bar: barKey });
      } catch (error) {
        if (id === request.current) { setAnswer(null); setQuoteError(error instanceof Error ? error.message : 'ارتباط با سرور برقرار نشد.'); }
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [barKey, typedRate, typedPrice, rateOk, refresh]);

  const totals = useMemo(() => lines.reduce((sum, line) => ({
    site: sum.site + line.quote.sitePrice * line.qty,
    customer: sum.customer + line.quote.customerPrice * line.qty,
    share: sum.share + (line.quote.internal?.share || 0) * line.qty,
    partner: sum.partner + (line.quote.internal?.partnerPrice || 0) * line.qty,
  }), { site: 0, customer: 0, share: 0, partner: 0 }), [lines]);

  const addLine = () => {
    if (!group || !bar || !quote || !info) return;
    const qty = Math.min(100, Math.max(1, Math.floor(toNumber(qtyText) || 1)));
    setLines(list => [...list, { groupId: group.id, item: itemIndex, group: group.title, name: bar.name, weight: bar.weight, rate: quote.rate, rateName: info.short, quote, qty }]);
    setPriceText(''); setQtyText('1');
  };

  if (loadError) return <p role="alert" className="max-w-3xl mx-auto rounded-2xl border border-rose-500/40 bg-rose-950/40 p-6 text-center text-sm text-rose-200">{loadError}</p>;
  if (!groups || !rates || !group || !bar || !info) return <p role="status" className="py-24 text-center text-sm text-slate-400">در حال بارگذاری ماشین حساب…</p>;

  if (paying) return <PartnerCheckout items={lines.map(line => ({ group: line.groupId, item: line.item, quantity: line.qty }))} listTotal={totals.customer}
    onBack={() => setPaying(false)} onDone={() => { setLines([]); setPaying(false); }} onOrdered={() => setLines([])} />;

  const stat = (label: string, value: string, tone = 'text-white') => (
    <div className="rounded-2xl border border-slate-800 bg-[#0A1120] p-3">
      <span className="block text-xs text-slate-400">{label}</span>
      <strong className={`block mt-1 text-lg ${tone}`}>{value}</strong>
    </div>
  );
  const autoFigure = (label: string, value: number, note: string) => (
    <div className="text-xs text-slate-400">{label}
      <div className="mt-1 flex min-h-12 items-center justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3">
        <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-300">خودکار</span>
        <strong className="text-base text-white">{toman(value)}</strong>
      </div>
      <span className="block mt-1 min-h-4 text-slate-500">{note}</span>
    </div>
  );
  const waitingFigure = (label: string) => (
    <div className="text-xs text-slate-400">{label}
      <div role="status" className="mt-1 flex min-h-12 items-center rounded-xl border border-slate-700 bg-[#060B14] px-3 text-sm text-slate-400">در حال دریافت…</div>
      <span className="block mt-1 min-h-4" />
    </div>
  );
  const waiting = !current && !quoteError;
  const source = group.rate === 't24' || group.rate === 'ts' ? 'توکنیکو' : 'زیوتو';
  const date = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' }).format(new Date());

  return (
    <section dir="rtl" className="max-w-5xl mx-auto px-3.5 sm:px-6 pb-16 space-y-5 text-slate-200">
      <header className="text-center space-y-2 print:hidden">
        <h1 className="flex items-center justify-center gap-2 text-2xl sm:text-3xl font-bold text-[#F5E8C7]"><Calculator className="w-7 h-7 text-[#D4AF37]" />ماشین حساب خرید عمده شمش</h1>
        <p className="text-sm text-slate-400">شمش را انتخاب کنید و قیمت ویژه‌ی خودتان را ببینید. نرخ روز و قیمت سایت خودکار گرفته می‌شود.</p>
      </header>

      <div className="rounded-3xl border border-[#D4AF37]/30 bg-[#0B1424]/90 p-4 sm:p-6 space-y-4 print:hidden">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-xs text-slate-400">دسته
            <select className={`${inputClass} mt-1`} value={groupIndex} onChange={event => { setGroupIndex(Number(event.target.value)); setItemIndex(0); }}>
              {groups.map((item, index) => <option key={item.id} value={index}>{item.title}</option>)}
            </select>
          </label>
          <label className="block text-xs text-slate-400">شمش
            <select className={`${inputClass} mt-1`} value={itemIndex} onChange={event => setItemIndex(Number(event.target.value))}>
              {group.items.map((item, index) => <option key={index} value={index}>{`${item.name} — ${weightText(item.weight)} گرم`}</option>)}
            </select>
          </label>
          {waiting ? waitingFigure(`نرخ روز ${info.short} (تومان/گرم)`) : current?.live.rate
            ? autoFigure(`نرخ روز ${info.short} (تومان/گرم)`, current.live.rate, `از سایت ${source}، ساعت ${timeText(current.at)}`) : (
          <label className="block text-xs text-slate-400">{info.label}
            <input className={`${inputClass} mt-1 font-bold`} dir="ltr" inputMode="numeric" value={rateText[group.rate] || ''}
              onChange={event => setRateText(map => ({ ...map, [group.rate]: grouped(event.target.value) }))} />
            <span className={`block mt-1 min-h-4 ${typedRate && !rateOk ? 'text-rose-300' : 'text-slate-500'}`}>
              {!typedRate || rateOk ? `نرخ خودکار الان در دسترس نیست. ${info.help}` : 'این عدد درست به نظر نمی‌رسد؛ واحد (تومان) را دوباره چک کنید.'}
            </span>
          </label>)}
          {waiting ? waitingFigure('قیمت امروز همین شمش در سایت (تومان)') : current?.live.sitePrice
            ? autoFigure('قیمت امروز همین شمش در سایت (تومان)', current.live.sitePrice, `از سایت ${source}، ساعت ${timeText(current.at)}`) : (
          <label className="block text-xs text-slate-400">قیمت امروز همین شمش در سایت (تومان)
            <input className={`${inputClass} mt-1 font-bold`} dir="ltr" inputMode="numeric" placeholder="مثلاً ۳۵٬۱۴۸٬۰۰۰" value={priceText}
              onChange={event => setPriceText(grouped(event.target.value))} />
            <span className="block mt-1 min-h-4 text-slate-500">قیمت خودکار الان در دسترس نیست. قیمت همین شمش را از صفحه‌ی محصول در سایت بنویسید.</span>
          </label>)}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          {stat('درصد همکاری', `${weightText(bar.percent)}٪`)}
          {stat('تخفیف شما', quote ? percent(quote.discount) : '—', 'text-[#E6CA65]')}
          {stat('قیمت برای شما (تومان)', quote ? toman(quote.customerPrice) : '—', 'text-[#F5E8C7]')}
          {stat('صرفه‌جویی شما (تومان)', quote ? toman(quote.saving) : '—', 'text-emerald-300')}
        </div>

        {isAdmin && quote?.internal && (
          <details className="rounded-2xl border border-amber-500/30 bg-amber-950/20 p-3 text-xs">
            <summary className="cursor-pointer font-bold text-amber-300">فقط برای مدیر</summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
            <span>قیمت همکار: <strong className="text-white">{toman(quote.internal.partnerPrice)}</strong></span>
            <span>کل اختلاف: <strong className="text-white">{toman(quote.internal.gap)}</strong></span>
            <span>سهم اینانا و رابط، هر کدام: <strong className="text-white">{toman(quote.internal.share)}</strong></span>
            </div>
          </details>
        )}
        {quoteError && <p role="alert" className="text-sm text-rose-300">{quoteError}</p>}

        <div className="flex flex-wrap items-end gap-3">
          <label className="block text-xs text-slate-400 w-28">تعداد
            <input className={`${inputClass} mt-1`} dir="ltr" inputMode="numeric" value={qtyText} onChange={event => setQtyText(latin(event.target.value).replace(/[^0-9]/g, ''))} />
          </label>
          <button type="button" disabled={!quote} onClick={addLine}
            className="min-h-12 rounded-xl bg-[#D4AF37] px-5 text-sm font-bold text-slate-950 disabled:opacity-40">افزودن به فهرست خرید</button>
        </div>
      </div>

      <div className="rounded-3xl border border-slate-800 bg-[#0B1424]/90 p-4 sm:p-6 space-y-3">
        <h2 className="font-bold text-[#F5E8C7]">فهرست خرید {lines.length > 0 && <span className="text-xs font-normal text-slate-400">— {date}</span>}</h2>
        {!lines.length && <p className="py-6 text-center text-sm text-slate-400">هنوز شمشی اضافه نشده است.</p>}
        {lines.length > 0 && (
          <div>
            {/* Phones: one card per bar. */}
            <ul className="space-y-2 sm:hidden print:hidden">
              {lines.map((line, index) => (
                <li key={index} className="rounded-2xl border border-slate-800 bg-[#0A1120] p-3 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-white">{line.name} — {weightText(line.weight)} گرم</p>
                      <p className="text-xs text-slate-400">{line.group} · {toPersianDigits(line.qty)} عدد</p>
                    </div>
                    <button type="button" aria-label="حذف" onClick={() => setLines(list => list.filter((_, i) => i !== index))} className="shrink-0 p-1 text-rose-300"><X className="w-4 h-4" /></button>
                  </div>
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                    <dt className="text-slate-400">قیمت سایت</dt><dd className="text-left">{toman(line.quote.sitePrice * line.qty)}</dd>
                    <dt className="text-slate-400">تخفیف</dt><dd className="text-left">{percent(line.quote.discount)}</dd>
                    <dt className="text-slate-400">قیمت برای شما</dt><dd className="text-left font-bold text-[#E6CA65]">{toman(line.quote.customerPrice * line.qty)}</dd>
                    {isAdmin && <><dt className="text-amber-300">سهم هر نفر (فقط مدیر)</dt><dd className="text-left text-amber-200">{toman((line.quote.internal?.share || 0) * line.qty)}</dd></>}
                  </dl>
                </li>
              ))}
              <li className="flex justify-between rounded-2xl border border-[#D4AF37]/40 p-3 text-sm font-bold">
                <span>جمع کل</span><span className="text-[#E6CA65]">{toman(totals.customer)} تومان</span>
              </li>
            </ul>
            {/* Wider screens and print: a table. */}
            <div className="hidden overflow-x-auto overflow-y-hidden sm:block print:block">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-xs text-slate-400">
                <tr className="border-b border-slate-800">
                  <th className="p-2 text-right font-normal">شمش</th><th className="p-2 text-right font-normal">نرخ روز</th>
                  <th className="p-2 text-right font-normal">قیمت سایت</th><th className="p-2 text-right font-normal">تعداد</th>
                  <th className="p-2 text-right font-normal">تخفیف</th><th className="p-2 text-right font-normal">قیمت برای شما</th>
                  {isAdmin && <th className="p-2 text-right font-normal text-amber-300 print:hidden">سهم هر نفر (فقط مدیر)</th>}
                  <th className="p-2 print:hidden" />
                </tr>
              </thead>
              <tbody>
                {lines.map((line, index) => (
                  <tr key={index} className="border-b border-slate-800/70">
                    <td className="p-2">{line.name} — {weightText(line.weight)} گرم<span className="block text-xs text-slate-500">{line.group}</span></td>
                    <td className="p-2 whitespace-nowrap">{toman(line.rate)}<span className="block text-xs text-slate-500">تومان / {line.rateName}</span></td>
                    <td className="p-2 whitespace-nowrap">{toman(line.quote.sitePrice)}</td>
                    <td className="p-2">{toPersianDigits(line.qty)}</td>
                    <td className="p-2">{percent(line.quote.discount)}</td>
                    <td className="p-2 whitespace-nowrap font-bold text-[#F5E8C7]">{toman(line.quote.customerPrice * line.qty)}</td>
                    {isAdmin && <td className="p-2 whitespace-nowrap text-amber-200 print:hidden">{toman((line.quote.internal?.share || 0) * line.qty)}</td>}
                    <td className="p-2 print:hidden"><button type="button" aria-label="حذف" onClick={() => setLines(list => list.filter((_, i) => i !== index))} className="p-2 text-rose-300"><X className="w-4 h-4" /></button></td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-bold">
                  <td className="p-2">جمع کل</td><td /><td className="p-2 whitespace-nowrap">{toman(totals.site)}</td><td /><td />
                  <td className="p-2 whitespace-nowrap text-[#F5E8C7]">{toman(totals.customer)}</td>
                  {isAdmin && <td className="p-2 whitespace-nowrap text-amber-200 print:hidden">{toman(totals.share)}</td>}
                  <td />
                </tr>
              </tfoot>
            </table>
            </div>
            <p className="mt-2 text-sm text-emerald-300">صرفه‌جویی کل شما: {toman(totals.site - totals.customer)} تومان</p>
            {isAdmin && (
              <details className="mt-2 text-xs text-amber-200 print:hidden">
                <summary className="cursor-pointer text-amber-300">فقط برای مدیر</summary>
                <p className="mt-1">پرداخت به همکار: {toman(totals.partner)} · سهم اینانا: {toman(totals.share)} · سهم رابط: {toman(totals.share)}</p>
              </details>
            )}
          </div>
        )}
        {lines.length > 0 && (
          <div className="flex flex-wrap gap-2 print:hidden">
            <button type="button" onClick={() => { setPaying(true); window.scrollTo({ top: 0 }); }}
              className="min-h-12 w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#D4AF37] px-5 text-sm font-bold text-slate-950 sm:w-auto">فهرست کامل است؛ ادامه و پرداخت<ArrowLeft className="w-4 h-4" /></button>
            <button type="button" onClick={() => window.print()} className="min-h-11 inline-flex items-center gap-2 rounded-xl border border-slate-700 px-4 text-xs font-bold"><Printer className="w-4 h-4" />چاپ / ذخیره PDF</button>
            <button type="button" onClick={() => setLines([])} className="min-h-11 inline-flex items-center gap-2 rounded-xl border border-slate-700 px-4 text-xs font-bold text-rose-300"><Trash2 className="w-4 h-4" />پاک کردن فهرست</button>
          </div>
        )}
      </div>

      <p className="text-center text-xs text-slate-500">* ۱۰٪ مالیات روی اجرت اضافه شده و در قیمت‌ها از قبل محاسبه شده است. قیمت نهایی به هزار تومان بالا گرد می‌شود.</p>
    </section>
  );
};
