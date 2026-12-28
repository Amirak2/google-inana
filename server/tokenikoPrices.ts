export const TOKENIKO_PRICES_URL = 'https://apigateway.tokeniko.com/shop/api/categories/prices';
const MAX_RESPONSE_BYTES = 512 * 1024;
const CACHE_MS = 30_000;
const RETRY_MS = 5_000;
/** How long the first source gets before the second one is asked as well. */
const HEDGE_MS = 1_500;

export type TokenikoBar = {
  id: string;
  title: string;
  grams: number;
  fineness: number;
  metal: 'gold' | 'silver';
  priceRial: number;
};

type PriceList = { bars: Map<string, TokenikoBar>; granules: Map<string, TokenikoBar> };
type Snapshot = PriceList & { expiresAt: number; error?: string };
type PriceFeed = { snapshot: Snapshot; retryAt: number; pending?: Promise<Snapshot>; lastGood?: string };
const feeds = new WeakMap<typeof fetch, PriceFeed>();

/** Reads the bars (appearance 2) or the silver granules, «ساچمه» (appearance 1). */
export function parseTokenikoPrices(payload: unknown, appearance: 1 | 2 = 2): Map<string, TokenikoBar> {
  if (!payload || typeof payload !== 'object') throw new Error('Invalid Tokeniko response');
  const { ErrorCode, Model } = payload as { ErrorCode?: unknown; Model?: unknown };
  if (ErrorCode !== 200 || !Array.isArray(Model) || Model.length > 2000) {
    throw new Error('Invalid Tokeniko price list');
  }
  const bars = new Map<string, TokenikoBar>();
  const ids = new Set<string>();
  for (const row of Model) {
    if (!row || row.AppearanceType !== appearance || ![1, 2].includes(row.MaterialType)) continue;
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

/** Why a download failed, in words the shop owner can act on (shown in the admin panel and the server log). */
export function tokenikoFailureReason(error: unknown): string {
  const err = error as { name?: string; message?: string; cause?: { code?: string; message?: string } } | undefined;
  const code = err?.cause?.code || '';
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return 'توکنیکو در زمان مجاز جواب نداد (کند یا قطع است).';
  if (/^HTTP \d+/.test(err?.message || '')) return `توکنیکو درخواست را نپذیرفت (${err!.message}).`;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'سرور سایت نشانی توکنیکو را پیدا نکرد (DNS).';
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') return `سرور سایت به توکنیکو وصل نشد (${code}).`;
  if (/CERT|SSL|TLS/i.test(code + (err?.cause?.message || ''))) return 'اتصال امن به توکنیکو برقرار نشد (گواهی SSL).';
  if (err?.message === 'Invalid Tokeniko price list' || err?.message === 'Invalid Tokeniko response' || err instanceof SyntaxError) return 'جواب توکنیکو قالب همیشگی را نداشت.';
  return `خطای نامشخص در دریافت از توکنیکو${code ? ` (${code})` : ''}.`;
}

async function downloadOnce(fetchPrices: typeof fetch, url = TOKENIKO_PRICES_URL, cancel?: AbortSignal): Promise<PriceList> {
  const timeout = AbortSignal.timeout(10_000);
  const response = await fetchPrices(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; InanaGold/1.0)' },
    signal: cancel ? AbortSignal.any([timeout, cancel]) : timeout, redirect: 'error',
  });
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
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
  const payload = JSON.parse(json + decoder.decode());
  return { bars: parseTokenikoPrices(payload), granules: parseTokenikoPrices(payload, 1) };
}

/** One retry after a short pause covers a dropped connection; the last failure's reason is kept. */
async function download(fetchPrices: typeof fetch): Promise<PriceList> {
  try { return await downloadOnce(fetchPrices); }
  catch {
    await new Promise(resolve => setTimeout(resolve, 600));
    return downloadOnce(fetchPrices);
  }
}

/**
 * The relay is our own small server (relay/tokeniko) for when this host cannot reach Tokeniko.
 * Its address comes from TOKENIKO_RELAY_URL; it must be https, and anything else is ignored.
 */
export function tokenikoRelayUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return `${url.origin}/prices`;
  } catch { return null; }
}

/**
 * Asks the source that worked last time (Tokeniko itself at first). If it fails or is slow, the other
 * one is asked too, and the first good list wins, so customers never wait for a dead connection.
 */
async function downloadFromEither(fetchPrices: typeof fetch, relayUrl: string, feed: PriceFeed): Promise<PriceList> {
  const order = feed.lastGood === relayUrl ? [relayUrl, TOKENIKO_PRICES_URL] : [TOKENIKO_PRICES_URL, relayUrl];
  const cancel = new AbortController();
  let startSecond!: () => void;
  const secondMayStart = new Promise<void>(resolve => { startSecond = resolve; });
  const timer = setTimeout(startSecond, HEDGE_MS);
  const ask = async (url: string) => {
    const list = await downloadOnce(fetchPrices, url, cancel.signal);
    feed.lastGood = url;
    return list;
  };
  const first = ask(order[0]);
  first.catch(() => startSecond());
  const second = secondMayStart.then(() => {
    if (cancel.signal.aborted) throw new Error('Not needed');
    return ask(order[1]);
  });
  try {
    return await Promise.any([first, second]);
  } catch (failure) {
    const [firstError, secondError] = (failure as AggregateError).errors;
    const [direct, relay] = order[0] === TOKENIKO_PRICES_URL ? [firstError, secondError] : [secondError, firstError];
    console.warn('Tokeniko relay unavailable:', (relay as Error)?.message || relay);
    throw direct;
  } finally {
    clearTimeout(timer);
    cancel.abort();
    startSecond();
  }
}

export async function getTokenikoSnapshot(fetchPrices: typeof fetch = globalThis.fetch, relayUrl: string | null = null): Promise<Snapshot> {
  let feed = feeds.get(fetchPrices);
  if (!feed) {
    feed = { snapshot: { bars: new Map(), granules: new Map(), expiresAt: 0 }, retryAt: 0 };
    feeds.set(fetchPrices, feed);
  }
  const now = Date.now();
  if (feed.pending) return feed.pending;
  if (now < feed.snapshot.expiresAt || now < feed.retryAt) return feed.snapshot;
  const current = feed;
  current.pending = (relayUrl ? downloadFromEither(fetchPrices, relayUrl, current) : download(fetchPrices)).then(list => {
    current.snapshot = { ...list, expiresAt: Date.now() + CACHE_MS };
    return current.snapshot;
  }).catch(error => {
    const reason = tokenikoFailureReason(error);
    console.warn('Tokeniko price list unavailable:', reason, (error as Error)?.message || error);
    current.snapshot = { bars: new Map(), granules: new Map(), expiresAt: 0, error: reason };
    current.retryAt = Date.now() + RETRY_MS;
    return current.snapshot;
  }).finally(() => { current.pending = undefined; });
  return current.pending;
} 
