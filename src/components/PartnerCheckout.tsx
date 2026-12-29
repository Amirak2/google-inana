import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Copy, UploadCloud } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useGoldStore } from '../context/GoldStoreContext';
import { getAuthHeaders } from '../utils/authHelper';
import { readApiResponse } from '../utils/apiResponse';
import { formatToman, toPersianDigits } from '../utils/persianFormatter';
import { receiptImage } from '../utils/receiptImage';
import { DEFAULT_SETTINGS } from '../utils/pricingEngine';
import type { Order } from '../types';

interface PayQuote { quoteId: string; totalPrice: number; expiresAt: number; items: { productTitle: string; unitPrice: number; quantity: number; totalPrice: number }[] }
interface Props {
  items: { group: string; item: number; quantity: number }[];
  /** The total the buyer saw in the list; the server sets the amount that is paid. */
  listTotal: number;
  onBack: () => void;
  /** The order is registered: the list has been used. */
  onOrdered: () => void;
  onDone: () => void;
}

const inputClass = 'mt-1 w-full min-h-12 bg-[#060B14] border border-slate-700 focus:border-[#D4AF37] rounded-xl px-3 text-base text-white outline-none';
const goldButton = 'min-h-12 w-full rounded-xl bg-[#D4AF37] px-5 text-sm font-bold text-slate-950 disabled:opacity-40';
const latinDigits = (text: string) => text.replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
const mobile = (text: string) => latinDigits(text).replace(/\D/g, '').replace(/^(?:0098|98)(?=9\d{9}$)/, '0');
const send = async <T,>(url: string, body: unknown, failed: string) => {
  let response: Response;
  try {
    response = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }, body: JSON.stringify(body) });
  } catch { throw new Error('ارتباط با سرور برقرار نشد. اطلاعات شما همین‌جا مانده است؛ دوباره تلاش کنید.'); }
  return readApiResponse<T>(response, failed);
};

/** Buyer details, then card-to-card payment with a receipt, for the list made in the partner calculator. */
export const PartnerCheckout: React.FC<Props> = ({ items, listTotal, onBack, onOrdered, onDone }) => {
  const { currentUser, userProfile } = useAuth();
  const { settings } = useGoldStore();
  const [name, setName] = useState(userProfile?.displayName || currentUser?.displayName || '');
  const [phone, setPhone] = useState(userProfile?.phoneNumber || currentUser?.phoneNumber || '');
  const [address, setAddress] = useState(userProfile?.address || '');
  const [quote, setQuote] = useState<PayQuote | null>(null);
  const [atPayment, setAtPayment] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [receipt, setReceipt] = useState('');
  const [reference, setReference] = useState('');
  const [order, setOrder] = useState<Order | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  const orderKey = useRef('');
  const expired = !!quote && seconds <= 0;

  useEffect(() => {
    if (!quote) return;
    const tick = () => setSeconds(Math.max(0, Math.floor((quote.expiresAt - Date.now()) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [quote]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await action(); } catch (reason) { setError(reason instanceof Error ? reason.message : 'انجام نشد. دوباره تلاش کنید.'); } finally { setBusy(false); }
  };

  const getQuote = () => run(async () => {
    const data = await send<PayQuote>('/api/partner/order-quote', { items }, 'آماده کردن پرداخت انجام نشد.');
    orderKey.current = `partner_${data.quoteId}`;
    setSeconds(Math.max(0, Math.floor((data.expiresAt - Date.now()) / 1000)));
    setQuote(data);
    setAtPayment(true);
    window.scrollTo({ top: 0 });
  });

  const toPayment = (event: React.FormEvent) => {
    event.preventDefault();
    if (name.trim().length < 2) return setError('نام و نام خانوادگی را بنویسید.');
    if (!/^09\d{9}$/.test(mobile(phone))) return setError('شماره همراه باید ۱۱ رقم باشد و با ۰۹ شروع شود.');
    if (address.trim().length < 10) return setError('نشانی کامل تحویل را بنویسید.');
    // Same list, guarantee still running: keep the amount that was already shown.
    if (quote && !expired) { setError(''); return setAtPayment(true); }
    void getQuote();
  };

  const submit = () => run(async () => {
    if (!quote || !receipt) throw new Error('اول عکس فیش واریز را بگذارید.');
    const data = await send<{ order: Order }>('/api/orders', {
      customerName: name.trim(), customerPhone: mobile(phone), customerAddress: address.trim(), contactMethod: 'phone', notes: 'سفارش از ماشین حساب همکاران',
      paymentMethod: 'card_to_card', paymentTrackingNumber: reference.trim(), paymentReceiptImage: receipt, quoteId: quote.quoteId, idempotencyKey: orderKey.current,
    }, 'ثبت سفارش انجام نشد.');
    setOrder(data.order);
    onOrdered();
    window.dispatchEvent(new window.Event('inana:notifications-refresh'));
    window.scrollTo({ top: 0 });
  });

  const copy = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => { setCopied(key); window.setTimeout(() => setCopied(''), 2000); }).catch(() => undefined);
  };
  const copyRow = (key: string, label: string, shown: string, value: string) => (
    <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-700 bg-[#060B14] p-3">
      <div className="min-w-0"><span className="block text-xs text-slate-400">{label}</span><strong dir="ltr" className="block break-all text-right text-sm text-white min-[420px]:text-base">{shown}</strong></div>
      <button type="button" onClick={() => copy(key, value)} className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg border border-[#D4AF37]/50 px-3 text-xs font-bold text-[#E6CA65]"><Copy className="h-4 w-4" />{copied === key ? 'کپی شد' : 'کپی'}</button>
    </div>
  );
  const problem = error && <p role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-300">{error}</p>;
  const box = 'rounded-3xl border border-[#D4AF37]/30 bg-[#0B1424]/90 p-4 sm:p-6 space-y-4';
  const page = (title: string, children: React.ReactNode) => (
    <section dir="rtl" className="mx-auto max-w-xl space-y-4 px-3.5 pb-16 text-slate-200 sm:px-6">
      <h1 className="text-center text-2xl font-bold text-[#F5E8C7]">{title}</h1>{children}
    </section>
  );

  if (order) return page('سفارش شما ثبت شد', (
    <div className={`${box} text-center`}>
      <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-300" />
      <p className="text-sm">فیش شما بررسی می‌شود و نتیجه را در بخش سفارش‌ها می‌بینید.</p>
      {copyRow('code', 'کد پیگیری', order.trackingCode, order.trackingCode)}
      <p className="text-sm">مبلغ: <strong>{formatToman(order.totalPrice)}</strong></p>
      {order.paymentReviewRequired && <p className="text-sm text-amber-300">فیش پس از پایان مهلت ثبت شد و باید مدیر آن را بررسی کند.</p>}
      <button type="button" onClick={onDone} className={goldButton}>بازگشت به ماشین حساب</button>
    </div>
  ));

  if (!atPayment || !quote) return page('مشخصات خریدار', (
    <form onSubmit={toPayment} className={box} noValidate>
      <label className="block text-xs text-slate-400">نام و نام خانوادگی<input className={inputClass} autoComplete="name" value={name} onChange={event => setName(event.target.value)} /></label>
      <label className="block text-xs text-slate-400">شماره همراه<input className={inputClass} dir="ltr" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={event => setPhone(event.target.value)} /></label>
      <label className="block text-xs text-slate-400">نشانی کامل تحویل و کد پستی<textarea className={`${inputClass} py-2`} rows={3} maxLength={500} autoComplete="street-address" value={address} onChange={event => setAddress(event.target.value)} /></label>
      <p className="flex justify-between border-t border-slate-800 pt-3 text-sm"><span>جمع فهرست</span><strong className="text-[#E6CA65]">{formatToman(listTotal)}</strong></p>
      {problem}
      <button type="submit" disabled={busy} className={goldButton}>{busy ? 'در حال آماده کردن…' : 'ادامه به پرداخت'}</button>
      <button type="button" onClick={onBack} className="inline-flex min-h-11 w-full items-center justify-center gap-1 text-sm text-slate-300"><ArrowRight className="h-4 w-4" />بازگشت به فهرست خرید</button>
    </form>
  ));

  return page('پرداخت', (
    <div className={box}>
      <div className={`rounded-xl border p-3 text-sm ${expired ? 'border-rose-500/40 bg-rose-500/10 text-rose-300' : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'}`}>
        {expired ? 'مهلت این قیمت تمام شد. اگر واریز کرده‌اید، فیش همین مبلغ را بفرستید تا بررسی شود.'
          : <>این مبلغ تا <strong dir="ltr">{toPersianDigits(`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`)}</strong> دقیقه‌ی دیگر ثابت است.</>}
        {expired && !receipt && <button type="button" disabled={busy} onClick={getQuote} className="mt-2 block min-h-11 w-full rounded-xl border border-rose-500/50 px-3 font-bold">واریز نکرده‌ام؛ قیمت تازه بگیر</button>}
      </div>
      <ul className="space-y-1 text-sm">
        {quote.items.map(item => <li key={item.productTitle} className="flex justify-between gap-3"><span>{item.productTitle} × {toPersianDigits(item.quantity)}</span><span className="shrink-0">{formatToman(item.totalPrice, false)}</span></li>)}
      </ul>
      {quote.totalPrice !== listTotal && <p className="text-xs text-amber-300">قیمت‌ها از زمان ساختن فهرست تغییر کرده است. مبلغ درست همین است که پایین نوشته شده.</p>}
      {copyRow('amount', 'مبلغ قابل پرداخت (تومان)', formatToman(quote.totalPrice, false), String(quote.totalPrice))}
      {settings.bankCardNumber && copyRow('card', `شماره کارت، به نام ${settings.bankCardHolder}`, settings.bankCardNumber, latinDigits(settings.bankCardNumber).replace(/\D/g, ''))}
      {/* The sample number in the code is not a real account; never offer it for payment. */}
      {settings.bankSheba && settings.bankSheba !== DEFAULT_SETTINGS.bankSheba && copyRow('sheba', `شماره شبا، ${settings.bankName}`, settings.bankSheba, latinDigits(settings.bankSheba).replace(/[^0-9A-Za-z]/g, ''))}

      <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[#D4AF37]/50 p-3 text-center text-sm focus-within:border-[#D4AF37]">
        {receipt ? <><img src={receipt} alt="فیش واریز" className="max-h-40 rounded-lg" /><span>برای عوض کردن عکس بزنید</span></> : <><UploadCloud className="h-6 w-6 text-[#D4AF37]" /><span>عکس فیش واریز را اینجا بگذارید</span></>}
        <input type="file" accept="image/*" className="sr-only" disabled={busy} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void run(async () => setReceipt(await receiptImage(file))); }} />
      </label>
      <label className="block text-xs text-slate-400">شماره پیگیری بانک (اختیاری)<input className={inputClass} dir="ltr" maxLength={100} value={reference} onChange={event => setReference(event.target.value)} /></label>
      {problem}
      <button type="button" disabled={busy || !receipt} onClick={submit} className={goldButton}>{busy ? 'در حال ارسال…' : 'ثبت سفارش و ارسال فیش'}</button>
      {!receipt && <button type="button" disabled={busy} onClick={() => { setError(''); setAtPayment(false); }} className="inline-flex min-h-11 w-full items-center justify-center gap-1 text-sm text-slate-300"><ArrowRight className="h-4 w-4" />ویرایش مشخصات</button>}
    </div>
  ));
};
