// Live rates and site prices for the partner calculator, so partners do not have to type them.
// Zioto and Pelako: the public price board and product list of zioto.ir.
// Tokeniko: the bar list already used for bullion products, and the per-gram board through our relay.
// Prices arrive in rial and leave here in toman. A figure that is missing or looks wrong is left out,
// and the calculator then asks the partner for that one figure.
import { RATE_INFO, type PartnerBar, type PartnerGroup, type RateKind } from './partnerCalculator.ts';
import type { TokenikoBar } from './tokenikoPrices.ts';

export const ZIOTO_BOARD_URL = 'https://zioto.ir/api/store/price-board';
export const ZIOTO_PRODUCTS_URL = 'https://zioto.ir/api/store/products';
export const TOKENIKO_BOARD_URL = 'https://tokeniko.com/api/prices-with-change';
const CACHE_MS = 30_000;
const RETRY_MS = 5_000;
const TIMEOUT_MS = 8_000;
const MAX_BYTES = 2 * 1024 * 1024;

export interface ZiotoProduct { brand: string; form: string; metal: string; ayar: string; grams: number; priceRial: number }
type Board = Map<string, number>;
type Feed = { value?: unknown; expiresAt: number; retryAt: number; pending?: Promise<unknown> };
const feeds = new WeakMap<typeof fetch, Map<string, Feed>>();

/** Per-gram sell prices in rial, by name (Gold995, Gold750, Silver9999 …). Zioto wraps the list in "data". */
export function parseBoard(payload: any): Board {
  const rows = payload?.data?.products ?? payload?.products;
  if (!Array.isArray(rows)) throw new Error('Invalid price board');
  const board: Board = new Map();
  for (const row of rows) {
    if (typeof row?.name === 'string' && Number.isFinite(row.sellPrice) && row.sellPrice > 0) board.set(row.name, row.sellPrice);
  }
  return board;
}

export function parseZiotoProducts(payload: any): ZiotoProduct[] {
  if (!Array.isArray(payload?.data)) throw new Error('Invalid Zioto product list');
  return payload.data.flatMap((row: any) => {
    const grams = Number.parseFloat(row?.weight);
    // unit_price is the price of one bar, also for bars sold in packs of five.
    const priceRial = row?.unit_price;
    if (!Number.isFinite(grams) || grams <= 0 || !Number.isFinite(priceRial) || priceRial <= 0) return [];
    return [{ brand: String(row.brand_slug), form: String(row.form), metal: String(row.metal_type), ayar: String(row.ayar), grams, priceRial }];
  });
}

async function readJson(fetchPrices: typeof fetch, url: string): Promise<unknown> {
  const response = await fetchPrices(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; InanaGold/1.0)' },
    signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error',
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const text = await response.text();
  if (text.length > MAX_BYTES) throw new Error('Response too large');
  return JSON.parse(text);
}

/** One shared download per address, kept for 30 seconds. After a failure nothing is returned, never an old price. */
function read<T>(fetchPrices: typeof fetch, url: string, parse: (payload: any) => T): Promise<T | undefined> {
  let map = feeds.get(fetchPrices);
  if (!map) feeds.set(fetchPrices, map = new Map());
  let feed = map.get(url);
  if (!feed) map.set(url, feed = { expiresAt: 0, retryAt: 0 });
  const current = feed, now = Date.now();
  if (current.pending) return current.pending as Promise<T | undefined>;
  if (now < current.expiresAt || now < current.retryAt) return Promise.resolve(current.value as T | undefined);
  current.pending = readJson(fetchPrices, url).then(parse).then(value => {
    current.value = value; current.expiresAt = Date.now() + CACHE_MS;
    return value;
  }).catch(error => {
    console.warn('Partner price source unavailable:', url, error?.cause?.code || error?.message || error);
    current.value = undefined; current.expiresAt = 0; current.retryAt = Date.now() + RETRY_MS;
    return undefined;
  }).finally(() => { current.pending = undefined; });
  return current.pending as Promise<T | undefined>;
}

const BOARD_NAME: Record<RateKind, string> = { z24: 'Gold995', z18: 'Gold750', zs: 'Silver9999', t24: 'Gold995', ts: 'Silver9999' };
const plain = (text: string) => text.replace(/[\s\u200c]/g, '');
// 31.1 g in the partner list is the 31.1034768 g ounce on Zioto.
const sameWeight = (a: number, b: number) => Math.abs(a - b) <= b * 0.001;
/** Several designs of one bar normally share a price; if not, the lowest never overstates the discount. */
const lowest = (prices: number[]) => prices.length ? Math.min(...prices) : undefined;

export function ziotoSitePrice(products: ZiotoProduct[], group: PartnerGroup, bar: PartnerBar): number | undefined {
  const brand = group.id === 'pelako' ? 'pelako' : bar.name.includes('کیدز') ? 'zioto-kids'
    : bar.name.includes('زیوتو پلاس') ? 'zioto-plus' : bar.name.includes('زیبوکو') ? 'ziboko' : 'zioto';
  const form = group.id === 'pelako' ? 'pelak' : bar.name.includes('ساچمه') ? 'saachmeh' : 'shammesh';
  const ayar = group.id === 'pelako' ? '750' : group.metal === 'silver' || bar.name.includes('999.9') ? '9999' : '995';
  return lowest(products.filter(item => item.brand === brand && item.form === form && item.metal === group.metal
    && item.ayar === ayar && sameWeight(item.grams, bar.weight)).map(item => item.priceRial));
}

export function tokenikoSitePrice(bars: Iterable<TokenikoBar>, granules: Iterable<TokenikoBar>, group: PartnerGroup, bar: PartnerBar): number | undefined {
  const kind = (text: string) => ['الیپس', 'سیمکارتی'].find(word => plain(text).includes(word)) || '';
  const fineness = group.metal === 'silver' ? 999.9 : 995;
  return lowest([...(bar.name.includes('ساچمه') ? granules : bars)].filter(item => item.metal === group.metal
    && item.fineness === fineness && sameWeight(item.grams, bar.weight)
    && !/زیوتو|زیبوکو|پلاکو|هدیه/.test(item.title) && kind(item.title) === kind(bar.name)).map(item => item.priceRial));
}

export interface LiveSources {
  fetchPrices: typeof fetch;
  /** Address of our relay's /prices page, or null when Tokeniko is asked directly. */
  relayUrl: string | null;
  tokeniko: () => Promise<{ bars: Map<string, TokenikoBar>; granules?: Map<string, TokenikoBar> }>;
}

/** Today's rate and site price of one bar in toman; whichever is not available is simply missing. */
export async function partnerLivePrices(sources: LiveSources, group: PartnerGroup, bar: PartnerBar): Promise<{ rate?: number; sitePrice?: number }> {
  const fromTokeniko = group.rate === 't24' || group.rate === 'ts';
  const boardUrl = !fromTokeniko ? ZIOTO_BOARD_URL : sources.relayUrl ? new URL('/board', sources.relayUrl).href : TOKENIKO_BOARD_URL;
  const [board, priceRial] = await Promise.all([
    read(sources.fetchPrices, boardUrl, parseBoard),
    fromTokeniko
      ? sources.tokeniko().then(list => tokenikoSitePrice(list.bars.values(), list.granules?.values() || [], group, bar))
      : read(sources.fetchPrices, ZIOTO_PRODUCTS_URL, parseZiotoProducts).then(list => list && ziotoSitePrice(list, group, bar)),
  ]);
  const info = RATE_INFO[group.rate];
  let rate: number | undefined = Math.round((board?.get(BOARD_NAME[group.rate]) || 0) / 10);
  if (rate < info.min || rate > info.max) rate = undefined;
  let sitePrice: number | undefined = Math.round((priceRial || 0) / 10) || undefined;
  // A bar never sells below its metal or at several times it; that would be a wrong unit or a wrong bar.
  if (rate && sitePrice && (sitePrice < rate * bar.weight * 0.97 || sitePrice > rate * bar.weight * 3)) sitePrice = undefined;
  return { rate, sitePrice };
}
