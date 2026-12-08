export const TOKENIKO_PRICES_URL = 'https://apigateway.tokeniko.com/shop/api/categories/prices';
const MAX_RESPONSE_BYTES = 512 * 1024;
const CACHE_MS = 30_000;
const RETRY_MS = 5_000;

export type TokenikoBar = {
  id: string;
  title: string;
  grams: number;
  fineness: number;
  metal: 'gold' | 'silver';
  priceRial: number;
};

type Snapshot = { bars: Map<string, TokenikoBar>; expiresAt: number };
type PriceFeed = { snapshot: Snapshot; retryAt: number; pending?: Promise<Snapshot> };
const feeds = new WeakMap<typeof fetch, PriceFeed>();

export function parseTokenikoPrices(payload: unknown): Map<string, TokenikoBar> {
  if (!payload || typeof payload !== 'object') throw new Error('Invalid Tokeniko response');
  const { ErrorCode, Model } = payload as { ErrorCode?: unknown; Model?: unknown };
  if (ErrorCode !== 200 || !Array.isArray(Model) || Model.length > 2000) {
    throw new Error('Invalid Tokeniko price list');
  }
  const bars = new Map<string, TokenikoBar>();
  const ids = new Set<string>();
  for (const row of Model) {
    if (!row || row.AppearanceType !== 2 || ![1, 2].includes(row.MaterialType)) continue;
    if (typeof row.Id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(row.Id)) continue;
    const id = row.Id.toLowerCase();
    if (ids.has(id)) throw new Error('Duplicate Tokeniko bar ID');
    ids.add(id);
    if (typeof row.Title !== 'string' || !row.Title.trim() ||
      !Number.isFinite(row.Grams) || row.Grams < 0.01 || row.Grams > 5000 ||
      !Number.isFinite(row.CaratValue) || row.CaratValue <= 0 || row.CaratValue > 1000 ||
      !Number.isSafeInteger(row.SellPrice) || row.SellPrice < 10 || row.SellPrice > 10_000_000_000_000) continue;
    bars.set(id, {
      id, title: row.Title.trim().slice(0, 150), grams: row.Grams, fineness: row.CaratValue,
      metal: row.MaterialType === 1 ? 'gold' : 'silver', priceRial: row.SellPrice,
    });
  }
  return bars;
}

async function download(fetchPrices: typeof fetch): Promise<Map<string, TokenikoBar>> {
  const response = await fetchPrices(TOKENIKO_PRICES_URL, {
    headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(4500), redirect: 'error',
  });
  if (!response.ok || !response.body) throw new Error('Tokeniko price feed unavailable');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let json = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new Error('Tokeniko response too large');
    }
    json += decoder.decode(value, { stream: true });
  }
  return parseTokenikoPrices(JSON.parse(json + decoder.decode()));
}

export async function getTokenikoSnapshot(fetchPrices: typeof fetch = globalThis.fetch): Promise<Snapshot> {
  let feed = feeds.get(fetchPrices);
  if (!feed) {
    feed = { snapshot: { bars: new Map(), expiresAt: 0 }, retryAt: 0 };
    feeds.set(fetchPrices, feed);
  }
  const now = Date.now();
  if (feed.pending) return feed.pending;
  if (now < feed.snapshot.expiresAt || now < feed.retryAt) return feed.snapshot;
  const current = feed;
  current.pending = download(fetchPrices).then(bars => {
    current.snapshot = { bars, expiresAt: Date.now() + CACHE_MS };
    return current.snapshot;
  }).catch(() => {
    current.snapshot = { bars: new Map(), expiresAt: 0 };
    current.retryAt = Date.now() + RETRY_MS;
    return current.snapshot;
  }).finally(() => { current.pending = undefined; });
  return current.pending;
} 
