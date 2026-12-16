import { useEffect, useMemo, useState, type FC } from 'react';
import { Check, RotateCcw, Search } from 'lucide-react';
import { readApiResponse } from '../utils/apiResponse';
import { formatToman, toPersianDigits } from '../utils/persianFormatter';
import { getAuthHeaders } from '../utils/authHelper';
import { calculateProductPrice, isTokenikoMarkupPercent, MAX_TOKENIKO_MARKUP_PERCENT } from '../utils/pricingEngine';
import type { Product } from '../types';

type BarOption = {
  id: string;
  title: string;
  grams: number;
  fineness?: number;
  metal: 'gold' | 'silver';
  tokenikoQuote: Product['tokenikoQuote'];
};

type Props = {
  value?: string;
  markupPercent?: number;
  onMarkupChange: (percent: number | undefined) => void;
  onSelect: (bar: BarOption) => void;
};

const METALS = [
  { id: 'all', label: 'همه' },
  { id: 'gold', label: 'طلا' },
  { id: 'silver', label: 'نقره' },
] as const;

const normalize = (text: string) => text.replace(/ي/g, 'ی').replace(/ك/g, 'ک')
  .replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))).replace(/\s+/g, ' ').trim().toLowerCase();
const sourcePrice = (bar?: BarOption) => bar?.tokenikoQuote ? Math.round(bar.tokenikoQuote.priceRial / 10) : 0;
const salePrice = (bar: BarOption | undefined, markupPercent?: number) => bar && isTokenikoMarkupPercent(markupPercent)
  ? calculateProductPrice({ pricingMode: 'tokeniko', tokenikoMarkupPercent: markupPercent, tokenikoQuote: bar.tokenikoQuote }, 0).finalPrice
  : 0;

/**
 * Choosing the Tokeniko bar a product sells: the list loads by itself, can be searched and
 * narrowed to gold or silver, and every row shows the site's selling price with the chosen margin.
 */
export const TokenikoBarPicker: FC<Props> = ({ value, markupPercent, onMarkupChange, onSelect }) => {
  const [bars, setBars] = useState<BarOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [metal, setMetal] = useState<(typeof METALS)[number]['id']>('all');
  const selectedBar = bars.find(bar => bar.id === value);

  async function loadBars() {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/admin/tokeniko/bars', { headers: getAuthHeaders(), cache: 'no-store' });
      const list = await readApiResponse<BarOption[]>(response, 'دریافت فهرست شمش‌ها انجام نشد.');
      setBars([...list].sort((a, b) => (a.metal === b.metal ? 0 : a.metal === 'gold' ? -1 : 1) || a.grams - b.grams));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'دریافت فهرست شمش‌ها انجام نشد.');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void loadBars(); }, []);

  const counts = useMemo(() => ({ all: bars.length, gold: bars.filter(bar => bar.metal === 'gold').length, silver: bars.filter(bar => bar.metal === 'silver').length }), [bars]);
  const visible = useMemo(() => {
    // Each word must start a word of the bar's name, so «۱ گرمی» finds 1-gram bars but not 0.1-gram ones.
    const words = normalize(query).split(' ').filter(Boolean);
    return bars.filter(bar => {
      if (metal !== 'all' && bar.metal !== metal) return false;
      const tokens = normalize(`${bar.title} ${bar.grams} گرم`).split(' ');
      return words.every(word => tokens.some(token => token.startsWith(word)));
    });
  }, [bars, metal, query]);

  return <div className="col-span-full space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="font-bold text-[#D4AF37]">۱. شمش را از فهرست توکنیکو انتخاب کنید</p>
      <button type="button" disabled={loading} onClick={() => void loadBars()}
        className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#D4AF37]/50 px-3 text-[#D4AF37] disabled:opacity-50">
        <RotateCcw className="h-4 w-4" />{loading ? 'در حال دریافت…' : 'تازه‌سازی قیمت‌ها'}
      </button>
    </div>

    {error && <p role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/40 p-3 text-rose-300">{error}</p>}

    <div className="flex flex-wrap items-center gap-2">
      <label className="relative min-w-0 flex-1 basis-48">
        <span className="sr-only">جست‌وجوی شمش</span>
        <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="جست‌وجو: مثلاً ۱ گرمی یا زیوتو"
          className="w-full min-h-11 rounded-xl border border-slate-700 bg-[#0A1120] pr-9 pl-3 text-white outline-none focus:border-[#D4AF37]" />
        <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      </label>
      <div role="group" aria-label="فلز شمش" className="flex gap-1.5">
        {METALS.map(item => <button key={item.id} type="button" aria-pressed={metal === item.id} onClick={() => setMetal(item.id)}
          className={`min-h-11 rounded-xl border px-3 font-bold ${metal === item.id ? 'border-[#D4AF37] bg-[#D4AF37] text-slate-950' : 'border-slate-700 text-slate-300'}`}>
          {item.label} {bars.length > 0 && <span className="font-normal">({toPersianDigits(counts[item.id])})</span>}
        </button>)}
      </div>
    </div>

    <ul aria-label="شمش‌های توکنیکو" className="max-h-80 space-y-1.5 overflow-y-auto overscroll-contain rounded-2xl border border-slate-800 bg-[#0A1120] p-1.5">
      {loading && !bars.length && <li role="status" className="p-4 text-center text-slate-400">در حال دریافت فهرست شمش‌ها…</li>}
      {!loading && bars.length > 0 && !visible.length && <li className="p-4 text-center text-slate-400">شمشی با این جست‌وجو پیدا نشد.</li>}
      {visible.map(bar => {
        const chosen = bar.id === value;
        const price = salePrice(bar, markupPercent);
        return <li key={bar.id}>
          <button type="button" aria-pressed={chosen} onClick={() => onSelect(bar)}
            className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-right transition-colors ${chosen ? 'border-[#D4AF37] bg-[#D4AF37]/10' : 'border-transparent hover:border-slate-700'}`}>
            <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${chosen ? 'border-[#D4AF37] bg-[#D4AF37] text-slate-950' : 'border-slate-600'}`}>
              {chosen && <Check className="h-4 w-4" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-bold leading-5 text-white line-clamp-2">{bar.title}</span>
              <span className="mt-0.5 block text-[11px] text-slate-400">
                {bar.metal === 'gold' ? 'طلا' : 'نقره'} · {toPersianDigits(bar.grams)} گرم{bar.fineness ? ` · خلوص ${toPersianDigits(bar.fineness)}` : ''}
              </span>
            </span>
            <span className="shrink-0 text-left">
              <span className="block font-bold text-[#E6CA65]">{price ? formatToman(price) : '—'}</span>
              <span className="block text-[10px] text-slate-400">توکنیکو {sourcePrice(bar) ? formatToman(sourcePrice(bar)) : '—'}</span>
            </span>
          </button>
        </li>;
      })}
    </ul>

    {value && !selectedBar && !loading && <p className="text-slate-400">شمش ثبت‌شده در فهرست فعلی توکنیکو نیست. برای تغییر، یک شمش دیگر انتخاب کنید.</p>}

    <div className="rounded-2xl border border-[#D4AF37]/40 bg-[#0A1120] p-3 space-y-2">
      <p className="font-bold text-[#D4AF37]">۲. سود شما روی قیمت توکنیکو</p>
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="tokeniko-markup" className="text-slate-300">درصد سود:</label>
        <div className="relative">
          <input id="tokeniko-markup" type="number" inputMode="decimal" min="0" max={MAX_TOKENIKO_MARKUP_PERCENT} step="any" required
            value={markupPercent ?? ''}
            onChange={event => onMarkupChange(event.target.value === '' ? undefined : event.target.valueAsNumber)}
            className="w-28 min-h-11 rounded-xl border border-slate-700 bg-[#060B14] pl-8 pr-3 text-center text-base font-bold text-white" />
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">٪</span>
        </div>
      </div>
      {selectedBar ? <dl role="status" className="grid grid-cols-1 gap-1 border-t border-slate-800 pt-2 sm:grid-cols-3">
        <div><dt className="text-slate-400">قیمت توکنیکو</dt><dd className="font-bold text-white">{formatToman(sourcePrice(selectedBar))}</dd></div>
        <div><dt className="text-slate-400">سود {isTokenikoMarkupPercent(markupPercent) ? `${toPersianDigits(markupPercent)}٪` : ''}</dt>
          <dd className="font-bold text-white">{salePrice(selectedBar, markupPercent) ? formatToman(salePrice(selectedBar, markupPercent) - sourcePrice(selectedBar)) : '—'}</dd></div>
        <div><dt className="text-slate-400">قیمت فروش در سایت</dt><dd className="text-base font-extrabold text-[#E6CA65]">{salePrice(selectedBar, markupPercent) ? formatToman(salePrice(selectedBar, markupPercent)) : 'درصد را درست وارد کنید'}</dd></div>
      </dl> : <p className="text-slate-400">بعد از انتخاب شمش، قیمت فروش اینجا نمایش داده می‌شود.</p>}
      <p className="text-[11px] text-slate-400">قیمت روی سایت خودکار با قیمت توکنیکو بالا و پایین می‌رود؛ لازم نیست دستی عوضش کنید.</p>
    </div>
  </div>;
};
