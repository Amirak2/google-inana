import { useState, type FC } from 'react';
import { readApiResponse } from '../utils/apiResponse';
import { formatToman, toPersianDigits } from '../utils/persianFormatter';
import { getAuthHeaders } from '../utils/authHelper';

type BarOption = { id: string; title: string; grams: number; metal: 'gold' | 'silver'; finalPrice: number };

export const TokenikoBarPicker: FC<{ value?: string; onSelect: (bar: BarOption) => void }> = ({ value, onSelect }) => {
  const [bars, setBars] = useState<BarOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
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
          {bar.title} · {toPersianDigits(bar.grams)} گرم · {formatToman(bar.finalPrice)}
        </option>)}
      </optgroup>)}
    </select>
    <button type="button" disabled={loading} onClick={() => void loadBars()} className="min-h-11 rounded-xl border border-[#D4AF37]/50 px-3 text-[#D4AF37] disabled:opacity-50">
      {loading ? 'در حال دریافت…' : bars.length ? 'تازه‌سازی فهرست توکنیکو' : 'دریافت فهرست توکنیکو'}
    </button>
    {error && <p role="alert" className="text-rose-300">{error}</p>}
    <p className="text-slate-400">قیمت فروش توکنیکو پس از تبدیل به تومان، با ۷٪ سود نمایش داده می‌شود.</p>
  </div>;
};
