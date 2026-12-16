import React, { useState } from 'react';
import { useGoldStore } from '../context/GoldStoreContext';
import { Pomegranate, PomegranateHalf, WatermelonSlice } from './YaldaDecor';

/** Admin: seasonal looks the owner can switch on for an occasion and off again afterwards. */
export const AdminAppearance: React.FC = () => {
  const { settings, updateStoreSettings } = useGoldStore();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const yalda = settings.seasonalTheme === 'yalda';

  const toggle = async () => {
    setBusy(true); setMessage(''); setError('');
    try {
      await updateStoreSettings({ seasonalTheme: yalda ? null : 'yalda' });
      setMessage(yalda ? 'تم شب یلدا خاموش شد؛ سایت به حالت همیشگی برگشت.' : 'تم شب یلدا روشن شد و همین حالا روی سایت دیده می‌شود.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'ذخیره نشد. دوباره تلاش کنید.');
    } finally { setBusy(false); }
  };

  return <section aria-labelledby="admin-appearance-title" className="space-y-4 text-xs">
    <div>
      <h2 id="admin-appearance-title" className="text-lg font-bold text-white">ظاهر سایت</h2>
      <p className="mt-1 text-slate-400">تم‌های مناسبتی را برای چند روز روشن کنید و بعد از مناسبت خاموش کنید. چیزی از محصولات و قیمت‌ها عوض نمی‌شود.</p>
    </div>
    {message && <p role="status" className="rounded-xl border border-emerald-500/40 bg-emerald-950/40 p-3 text-emerald-300">{message}</p>}
    {error && <p role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/40 p-3 text-rose-300">{error}</p>}

    <article className={`rounded-2xl border p-4 ${yalda ? 'border-[#A3122A]/50 bg-[#A3122A]/5' : 'border-slate-800 bg-[#0A1120]'}`}>
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex shrink-0 items-end gap-1" aria-hidden="true">
          <Pomegranate className="h-12 w-12" />
          <PomegranateHalf className="h-10 w-12" />
          <WatermelonSlice className="h-8 w-14" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-bold text-white">تم شب یلدا</h3>
          <p className="mt-1 text-slate-400">صفحهٔ اول: نوشتهٔ «شب یلدا مبارک» بالای نام اینانا، انار و هندوانه کنار آن. همهٔ صفحه‌ها: رشتهٔ دانه‌های انار زیر نوار بالای سایت.</p>
        </div>
        <button type="button" role="switch" aria-checked={yalda} disabled={busy} onClick={() => void toggle()}
          className={`flex min-h-11 items-center gap-2 rounded-xl px-4 font-bold disabled:opacity-50 ${yalda ? 'bg-[#A3122A] text-white' : 'border border-[#D4AF37]/60 text-[#E6CA65]'}`}>
          <span className={`relative inline-block h-5 w-9 rounded-full transition-colors ${yalda ? 'bg-white/40' : 'bg-slate-600'}`}>
            <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${yalda ? 'right-0.5' : 'right-[18px]'}`} />
          </span>
          {busy ? 'در حال ذخیره…' : yalda ? 'روشن است — خاموش کن' : 'روشن کن'}
        </button>
      </div>
    </article>
  </section>;
};
