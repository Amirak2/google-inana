import React from 'react';
import type { ProductPurchaseCost, ProductPurchaseCostResult, ProductPurchaseCostState } from '../types/accounting';
import { latinDigits } from '../utils/accounting';
import { formatToman, toPersianDigits } from '../utils/persianFormatter';

/** What the admin typed, as text so an empty box means "leave the books as they are". */
export type PurchaseCostDraft = { makingPercent: string; cashCost: string };
export const emptyPurchaseCostDraft = (): PurchaseCostDraft => ({ makingPercent: '', cashCost: '' });

/**
 * Which boxes a product needs. Weight-priced gold always gets the making % and a pearl price box
 * (pearl and gold need both; pure gold leaves the pearl box empty). Pearls, bars and other
 * non-gold products get one Toman price.
 */
export function purchaseCostKind(product: { pricingMode?: string; weight?: number; pearlPrice?: number }) {
  const gold = product.pricingMode !== 'fixed' && product.pricingMode !== 'tokeniko' && Number(product.weight) > 0;
  const pearl = product.pricingMode === 'fixed' || Number(product.pearlPrice) > 0;
  // needsCash: the Toman box must be filled (non-gold, or gold with a pearl price on the product).
  return { gold, cash: true, pearl: gold || pearl, needsCash: !gold || pearl };
}

export function draftFromState(state: ProductPurchaseCostState | null): PurchaseCostDraft {
  if (!state) return emptyPurchaseCostDraft();
  return {
    makingPercent: state.makingPercent === undefined ? '' : String(state.makingPercent),
    cashCost: state.cashCost ? String(state.cashCost) : '',
  };
}

/**
 * Turns the typed boxes into what the server stores, or null when the admin left them empty.
 * Throws a readable Persian message when a number is not usable.
 */
export function purchaseCostPayload(draft: PurchaseCostDraft, kind: ReturnType<typeof purchaseCostKind>): ProductPurchaseCost | null {
  const making = latinDigits(draft.makingPercent).replace(/[٫,]/g, '.').trim();
  const cash = latinDigits(draft.cashCost).replace(/[,،٬\s]/g, '').trim();
  const wantsMaking = kind.gold && making !== '';
  const wantsCash = kind.cash && cash !== '';
  if (!wantsMaking && !wantsCash) return null;
  const payload: ProductPurchaseCost = {};
  if (kind.gold) {
    if (!wantsMaking) throw new Error('درصد اجرت خرید طلا را هم بنویسید.');
    const value = Number(making);
    if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error('درصد اجرت خرید طلا باید عددی بین ۰ تا ۱۰۰ باشد.');
    payload.makingPercent = value;
  }
  if (kind.cash && (wantsCash || kind.needsCash)) {
    if (!wantsCash) throw new Error(kind.pearl ? 'قیمت خرید مروارید را هم بنویسید.' : 'قیمت خرید را به تومان بنویسید.');
    const value = Number(cash);
    if (!Number.isSafeInteger(value) || value < 0 || (!kind.gold && value === 0)) throw new Error('قیمت خرید باید مبلغی درست به تومان باشد.');
    payload.cashCost = value;
  }
  return payload;
}

/** A short Persian sentence about what happened in the books. */
export function purchaseCostResultText(result: ProductPurchaseCostResult): string {
  const lines: string[] = [];
  if (result.status === 'no-stock') lines.push('موجودی این محصول صفر است، پس قیمت خرید در حسابداری ثبت نشد. موجودی را بنویسید یا در حسابداری «خرید جدید» ثبت کنید.');
  if (result.updated) lines.push('قیمت خرید در حسابداری اصلاح شد.');
  if (result.added) lines.push(`قیمت خرید برای ${toPersianDigits(result.added)} عدد موجودی در حسابداری ثبت شد.`);
  if (result.status === 'unchanged' && !result.locked) lines.push('قیمت خرید در حسابداری همین بود و تغییری نکرد.');
  if (result.locked) lines.push('بخشی از این موجودی قبلاً فروخته شده و قیمت خرید آن عوض نشد.');
  return lines.join(' ');
}

const inputClass = 'w-full bg-[#0A1120] border border-sky-500/40 focus:border-sky-400 rounded-xl px-3 py-2 text-white font-bold outline-none';

export const ProductPurchaseCostFields: React.FC<{
  kind: ReturnType<typeof purchaseCostKind>;
  value: PurchaseCostDraft;
  state: ProductPurchaseCostState | null;
  onChange: (next: PurchaseCostDraft) => void;
}> = ({ kind, value, state, onChange }) => (
  <fieldset className="col-span-2 sm:col-span-3 rounded-2xl border border-sky-500/30 bg-sky-950/20 p-3 space-y-3">
    <legend className="px-1 text-sm font-bold text-sky-300">قیمت خرید (برای حسابداری؛ مشتری نمی‌بیند)</legend>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {kind.gold && <div>
        <label htmlFor="purchase-making-percent" className="block text-sky-300 font-bold mb-1">درصد اجرت خرید طلا (بنکدار) ٪</label>
        <input id="purchase-making-percent" type="text" inputMode="decimal" dir="ltr" placeholder="مثلاً ۹"
          value={value.makingPercent} onChange={event => onChange({ ...value, makingPercent: event.target.value })} className={inputClass} />
      </div>}
      {kind.cash && <div>
        <label htmlFor="purchase-cash-cost" className="block text-sky-300 font-bold mb-1">
          {kind.pearl ? 'قیمت خرید مروارید هر عدد (تومان)' : 'قیمت خرید هر عدد (تومان)'}
        </label>
        {kind.gold && !kind.needsCash && <p className="mb-1 text-[11px] text-slate-400">برای طلای خالص خالی بگذارید.</p>}
        <input id="purchase-cash-cost" type="text" inputMode="numeric" dir="ltr" placeholder="مثلاً ۱۲۰۰۰۰۰"
          value={value.cashCost} onChange={event => onChange({ ...value, cashCost: event.target.value })} className={inputClass} />
      </div>}
    </div>
    <p className="text-xs leading-6 text-slate-400">
      {kind.gold ? 'وزن طلا از همین محصول برداشته می‌شود. ' : ''}
      با ذخیرهٔ محصول، این قیمت برای موجودی فعلی به‌عنوان «موجودی اولیه» در حسابداری ثبت می‌شود. اگر خالی بماند، حسابداری دست نمی‌خورد.
    </p>
    {state && <p className="text-xs leading-6 text-sky-200">
      {state.covered
        ? `الان در حسابداری برای ${toPersianDigits(state.covered)} عدد از ${toPersianDigits(state.available)} عدد موجودی قیمت خرید ثبت است`
          + (state.makingPercent !== undefined ? ` (اجرت ${toPersianDigits(state.makingPercent)}٪${state.cashCost ? ` و ${formatToman(state.cashCost)}` : ''})` : state.cashCost ? ` (${formatToman(state.cashCost)})` : '') + '.'
        : 'هنوز قیمت خریدی برای این محصول در حسابداری ثبت نشده است.'}
    </p>}
  </fieldset>
);
