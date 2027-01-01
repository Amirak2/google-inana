import type { CollectionInfo, PricingSettings } from '../types';

export const START_DATA_ID = 'inana-start';
export interface StartData { collections?: CollectionInfo[]; settings?: Partial<PricingSettings>; hasArticles?: boolean }

/** The product list or product the server already drew in this page. The app keeps showing it while
 * its own copy of the products loads, so nothing blinks out and back. */
const startContent = (() => {
  if (typeof document === 'undefined' || typeof window === 'undefined') return null;
  const content = document.querySelector('#root [data-start-content]');
  return content ? { address: window.location.pathname + window.location.search, html: content.outerHTML } : null;
})();
export const startContentHere = (): string | null =>
  startContent && startContent.address === window.location.pathname + window.location.search ? startContent.html : null;

/** Collections and settings the server wrote into the page, so the first screen does not wait for them. */
export function readStartData(): StartData {
  try {
    const data = JSON.parse(document.getElementById(START_DATA_ID)?.textContent || '{}');
    return {
      collections: Array.isArray(data.collections) ? data.collections : undefined,
      ...(data.hasArticles === true ? { hasArticles: true } : {}),
      settings: data.settings && typeof data.settings === 'object' ? data.settings : undefined,
    };
  } catch {
    return {};
  }
}
