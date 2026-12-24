import React, { useState } from 'react';
import { useGoldStore } from '../context/GoldStoreContext';
import type { SeasonalTheme } from '../types';
import { Pomegranate, PomegranateHalf, WatermelonSlice } from './YaldaDecor';
import { ChristmasTree, GiftBox, HollySprig } from './ChristmasDecor';

type ThemeCard = { id: SeasonalTheme; title: string; description: string; accent: string; preview: React.ReactNode };

const THEMES: ThemeCard[] = [
  {
    id: 'yalda', title: 'تم شب یلدا', accent: '#A3122A',
    description: 'صفحهٔ اول: نوشتهٔ «یلدا مبارک» بالای نام اینانا، انار و هندوانه کنار آن. همهٔ صفحه‌ها: رشتهٔ دانه‌های انار زیر نوار بالای سایت.',
    preview: <><Pomegranate className="h-12 w-12" /><PomegranateHalf className="h-10 w-12" /><WatermelonSlice className="h-8 w-14" /></>,
  },
  {
    id: 'christmas', title: 'تم کریسمس', accent: '#1F5135',
    description: 'همهٔ صفحه‌ها: برف ملایم، ریسهٔ چراغ رنگی زیر نوار بالا، شاخهٔ هالی گوشهٔ کارت همهٔ محصولات و پنجرهٔ محصول، تپه‌های برفی بالای پایین سایت. صفحهٔ اول: «کریسمس مبارک» بالای نام اینانا، درخت کریسمس، گوی‌های آویزان و جعبه‌های کادو.',
    preview: <><ChristmasTree className="h-14 w-11" /><GiftBox className="h-9 w-9" /><HollySprig className="h-8 w-10" /></>,
  },
];

/** Admin: seasonal looks the owner can switch on for an occasion and off again afterwards. One at a time. */
export const AdminAppearance: React.FC = () => {
  const { settings, updateStoreSettings } = useGoldStore();
  const [busy, setBusy] = useState<SeasonalTheme | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const current = settings.seasonalTheme ?? null;

  const toggle = async (theme: ThemeCard) => {
    const on = current === theme.id;
    setBusy(theme.id); setMessage(''); setError('');
    try {
      await updateStoreSettings({ seasonalTheme: on ? null : theme.id });
      const replaced = !on && current ? THEMES.find(item => item.id === current) : undefined;
      setMessage(on
        ? `${theme.title} خاموش شد؛ سایت به حالت همیشگی برگشت.`
        : `${theme.title} روشن شد و همین حالا روی سایت دیده می‌شود.${replaced ? ` ${replaced.title} خاموش شد.` : ''}`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'ذخیره نشد. دوباره تلاش کنید.');
    } finally { setBusy(null); }
  };

  return <section aria-labelledby="admin-appearance-title" className="space-y-4 text-xs">
    <div>
      <h2 id="admin-appearance-title" className="text-lg font-bold text-white">ظاهر سایت</h2>
      <p className="mt-1 text-slate-400">تم‌های مناسبتی را برای چند روز روشن کنید و بعد از مناسبت خاموش کنید. هر بار فقط یک تم روشن است. چیزی از محصولات و قیمت‌ها عوض نمی‌شود.</p>
    </div>
    {message && <p role="status" className="rounded-xl border border-emerald-500/40 bg-emerald-950/40 p-3 text-emerald-300">{message}</p>}
    {error && <p role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/40 p-3 text-rose-300">{error}</p>}

    {THEMES.map(theme => {
      const on = current === theme.id;
      return <article key={theme.id} className={`rounded-2xl border p-4 ${on ? '' : 'border-slate-800 bg-[#0A1120]'}`}
        style={on ? { borderColor: `${theme.accent}80`, background: `${theme.accent}0D` } : undefined}>
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex shrink-0 items-end gap-1" aria-hidden="true">{theme.preview}</div>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-bold text-white">{theme.title}</h3>
            <p className="mt-1 leading-6 text-slate-400">{theme.description}</p>
          </div>
          <button type="button" role="switch" aria-checked={on} aria-label={theme.title} disabled={busy !== null} onClick={() => void toggle(theme)}
            className={`flex min-h-11 items-center gap-2 rounded-xl px-4 font-bold disabled:opacity-50 ${on ? 'text-white' : 'border border-[#D4AF37]/60 text-[#E6CA65]'}`}
            style={on ? { background: theme.accent } : undefined}>
            <span className={`relative inline-block h-5 w-9 rounded-full transition-colors ${on ? 'bg-white/40' : 'bg-slate-600'}`}>
              <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${on ? 'right-0.5' : 'right-[18px]'}`} />
            </span>
            {busy === theme.id ? 'در حال ذخیره…' : on ? 'روشن است — خاموش کن' : 'روشن کن'}
          </button>
        </div>
      </article>;
    })}
  </section>;
};
