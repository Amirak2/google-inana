// Tokeniko price relay. Runs on a server that can reach Tokeniko (ParsPack) and hands the public
// price list to the INANA site on Liara, which cannot. No secrets, no packages, nothing stored.
// It only ever returns a list Tokeniko sent within the last few seconds; if Tokeniko fails, so does this.
const http = require('node:http');
const PRICES_URL = 'https://apigateway.tokeniko.com/shop/api/categories/prices';
const CACHE_MS = 5000;
const RETRY_MS = 3000;
const TIMEOUT_MS = 8000;
const MAX_BYTES = 512 * 1024;

async function download(fetchPrices) {
  const response = await fetchPrices(PRICES_URL, {
    headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; InanaGold/1.0)' },
    signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error',
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = Buffer.from(await response.arrayBuffer());
  if (body.length > MAX_BYTES) throw new Error('Response too large');
  const list = JSON.parse(body.toString('utf8'));
  if (!list || list.ErrorCode !== 200 || !Array.isArray(list.Model) || !list.Model.length) throw new Error('Invalid price list');
  return { body, count: list.Model.length, at: Date.now() };
}

function createRelay(fetchPrices = globalThis.fetch) {
  let fresh = null, pending = null, failedAt = 0;
  // All visitors share one download, so Tokeniko sees at most one request every few seconds.
  function prices() {
    if (fresh && Date.now() - fresh.at < CACHE_MS) return Promise.resolve(fresh);
    if (pending) return pending;
    if (Date.now() - failedAt < RETRY_MS) return Promise.reject(new Error('Tokeniko failed a moment ago'));
    pending = download(fetchPrices).then(result => (fresh = result), error => {
      fresh = null; failedAt = Date.now();
      console.warn('Tokeniko unavailable:', (error.cause && error.cause.code) || error.message);
      throw error;
    }).finally(() => { pending = null; });
    return pending;
  }

  return http.createServer(async (req, res) => {
    const path = (req.url || '/').split('?')[0];
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; res.end(); return; }
    if (path === '/health') { res.end('ok'); return; }
    if (path === '/prices') {
      try {
        const { body } = await prices();
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(body);
      } catch {
        res.statusCode = 502;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end('{"error":"tokeniko-unavailable"}');
      }
      return;
    }
    if (path === '/') {
      let title = 'واسط قیمت توکنیکو کار می‌کند', detail, color = '#15803d';
      try { detail = `${(await prices()).count.toLocaleString('fa-IR')} ردیف قیمت از توکنیکو گرفته شد.`; }
      catch { title = 'توکنیکو جواب نمی‌دهد'; detail = 'چند لحظه بعد صفحه را تازه کنید.'; color = '#b91c1c'; }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(`<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>واسط قیمت توکنیکو</title>
<body style="font:18px/2 Tahoma,sans-serif;max-width:34rem;margin:2rem auto;padding:0 1rem"><h1 style="color:${color}">${title}</h1><p>${detail}</p></body></html>`);
      return;
    }
    res.statusCode = 404; res.end();
  });
}

module.exports = { createRelay };
if (require.main === module) {
  createRelay().listen(Number(process.env.PORT) || 3000, '0.0.0.0', () => console.log('Tokeniko relay is running'));
}
