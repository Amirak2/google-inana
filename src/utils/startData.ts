import type { CollectionInfo, PricingSettings } from '../types';

export const START_DATA_ID = 'inana-start';
export interface StartData { collections?: CollectionInfo[]; settings?: Partial<PricingSettings> }

/** Collections and settings the server wrote into the page, so the first screen does not wait for them. */
export function readStartData(): StartData {
  try {
    const data = JSON.parse(document.getElementById(START_DATA_ID)?.textContent || '{}');
    return {
      collections: Array.isArray(data.collections) ? data.collections : undefined,
      settings: data.settings && typeof data.settings === 'object' ? data.settings : undefined,
    };
  } catch {
    return {};
  }
}
