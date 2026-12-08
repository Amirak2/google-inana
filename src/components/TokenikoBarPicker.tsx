import { useState, type FC } from 'react';
import { readApiResponse } from '../utils/apiResponse';
import { formatToman, toPersianDigits } from '../utils/persianFormatter';
import { getAuthHeaders } from '../utils/authHelper';
import { calculateProductPrice, isTokenikoMarkupPercent, MAX_TOKENIKO_MARKUP_PERCENT } from '../utils/pricingEngine';
import type { Product } from '../types';

type BarOption = {
  id: string;
  title: string;
  grams: number;
  metal: 'gold' | 'silver';
  tokenikoQuote: Product['tokenikoQuote'];
};

type Props = {
  value?: string;
  markupPercent?: number;
  onMarkupChange: (percent: number | undefined) => void;
  onSelect: (bar: BarOption) => void;
};

export const TokenikoBarPicker: FC<Props> = ({ value, markupPercent, onMarkupChange, onSelect }) => {
  const [bars, setBars] = useState<BarOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const selectedBar = bars.find(bar => bar.id === value);
  const previewPrice = isTokenikoMarkupPercent(markupPercent) && selectedBar
    ? calculateProductPrice({
      pricingMode: 'tokeniko',
      tokenikoMarkupPercent: markupPercent,
      tokenikoQuote: selectedBar.tokenikoQuote,
    }, 0).finalPrice
    : 0;
  async function loadBars() {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/admin/tokeniko/bars', { headers: getAuthHeaders(), cache: 'no-store' });
      setBars(await readApiResponse<BarOption[]>(response, 'دریافت فهرست شمش‌ها انجام نشد.'));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'دریافت فهرست شمش‌ها انجام نشد.');
    } finally {
      setLoading(false);
    }
  }

  return <div className="col-span-full space-y-2">
    <label htmlFor="tokeniko-bar" className="block text-[#D4AF37] font-bold">شمش متناظر در توکنیکو</label>
    <select id="tokeniko-bar" required value={value || ''} disabled={!bars.length}
      onChange={event => {
        const selected = bars.find(bar => bar.id === event.target.value);
        if (selected) onSelect(selected);
      }} className="w-full min-w-0 bg-[#0A1120] border border-slate-700 rounded-xl p-2.5 text-white">
      <option value="" disabled>شمش را انتخاب کنید</option>
      {value && !bars.some(bar => bar.id === value) && <option value={value}>شمش ثبت‌شده ({value})</option>}
      {(['gold', 'silver'] as const).map(metal => <optgroup key={metal} label={metal === 'gold' ? 'طلا' : 'نقره'}>
        {bars.filter(bar => bar.metal === metal).map(bar => <option key={bar.id} value={bar.id}>
          {bar.title} · {toPersianDigits(bar.grams)} گرم
        </option>)}
      </optgroup>)}
    </select>
    <button type="button" disabled={loading} onClick={() => void loadBars()} className="min-h-11 rounded-xl border border-[#D4AF37]/50 px-3 text-[#D4AF37] disabled:opacity-50">
      {loading ? 'در حال دریافت…' : bars.length ? 'تازه‌سازی فهرست توکنیکو' : 'دریافت فهرست توکنیکو'}
    </button>
    {error && <p role="alert" className="text-rose-300">{error}</p>}
    <div>
      <label htmlFor="tokeniko-markup" className="block text-[#D4AF37] font-bold mb-1">درصد روی قیمت توکنیکو</label>
      <input id="tokeniko-markup" type="number" inputMode="decimal" min="0" max={MAX_TOKENIKO_MARKUP_PERCENT} step="any" required
        value={markupPercent ?? ''}
        onChange={event => onMarkupChange(event.target.value === '' ? undefined : event.target.valueAsNumber)}
        className="w-full sm:max-w-48 bg-[#0A1120] border border-slate-700 rounded-xl px-3 py-2 text-white"
      />
      {previewPrice > 0 && <p role="status" className="mt-2 text-slate-300">قیمت فروش با این درصد {formatToman(previewPrice)}</p>}
    </div>
  </div>;
};
