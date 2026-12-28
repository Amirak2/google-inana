import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { TOKENIKO_PRICES_URL, getTokenikoSnapshot, tokenikoRelayUrl } from '../server/tokenikoPrices.ts';
import { TOKENIKO_BOARD_URL } from '../server/partnerLivePrices.ts';

const { createRelay } = createRequire(import.meta.url)('../relay/tokeniko/server.js');
const id = 'b7a7d830-c918-4c1a-b0ec-422ce4f195bb';
const list = { ErrorCode: 200, Model: [{ Id: id, Title: 'شمش', Grams: 1, CaratValue: 999.9, MaterialType: 1, AppearanceType: 2, SellPrice: 378860000 }] };
const quiet = console.warn; console.warn = () => {};

// Only a plain https address is accepted, and only its /prices page is read.
const relay = 'https://relay.example/prices';
assert.equal(tokenikoRelayUrl('https://relay.example/'), relay);
for (const bad of [undefined, '', 'http://relay.example', 'https://u:p@relay.example', 'nonsense', 5]) assert.equal(tokenikoRelayUrl(bad), null);

// The site: "hang" never answers until cancelled, like Tokeniko from Liara.
const hang = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
function site(behaviour) {
  const calls = [];
  const fetchPrices = async (url, options) => {
    calls.push(url === TOKENIKO_PRICES_URL ? 'direct' : url === relay ? 'relay' : 'other');
    assert.equal(options.redirect, 'error');
    const answer = behaviour[calls.at(-1)];
    if (answer === 'hang') return hang(options.signal);
    if (answer === 'down') throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    return answer === 'broken' ? Response.json({ ErrorCode: 500 }) : Response.json(list);
  };
  return { calls, behaviour, get: () => getTokenikoSnapshot(fetchPrices, relay) };
}
const realNow = Date.now; let shift = 0; Date.now = () => realNow() + shift;
const timed = async run => { const start = performance.now(); const result = await run(); return { result, ms: performance.now() - start }; };

// Tokeniko answers: the relay is not touched.
const healthy = site({ direct: 'ok', relay: 'ok' });
assert.equal((await healthy.get()).bars.get(id).priceRial, 378860000);
assert.deepEqual(healthy.calls, ['direct']);

// Tokeniko hangs: the relay answers in about 1.5 s, and is asked first from then on.
const blocked = site({ direct: 'hang', relay: 'ok' });
const slow = await timed(blocked.get);
assert.equal(slow.result.bars.size, 1);
assert.ok(slow.ms > 1300 && slow.ms < 4000, `first fallback took ${slow.ms} ms`);
shift += 31_000;
const quick = await timed(blocked.get);
assert.ok(quick.ms < 1000 && quick.result.bars.size === 1);
assert.deepEqual(blocked.calls, ['direct', 'relay', 'relay']);
// The relay is removed or broken later and Tokeniko is back: the site returns to it by itself.
blocked.behaviour.relay = 'broken'; blocked.behaviour.direct = 'ok'; shift += 31_000;
assert.equal((await blocked.get()).bars.size, 1);
assert.equal(blocked.calls.at(-1), 'direct');

// Both fail: no price at all (never an old one), with the reason for Tokeniko itself.
const dead = site({ direct: 'down', relay: 'down' });
const none = await dead.get();
assert.equal(none.bars.size, 0);
assert.match(none.error, /ECONNREFUSED/);
Date.now = realNow;

// The relay server itself.
const board = { products: [{ name: 'Gold995', sellPrice: 326803226 }] };
let upstream = 0, mode = 'ok';
const server = createRelay(async url => { upstream++; assert.ok([TOKENIKO_PRICES_URL, TOKENIKO_BOARD_URL].includes(url)); if (mode !== 'ok') throw new Error('down'); return Response.json(url === TOKENIKO_BOARD_URL ? board : list); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const many = await Promise.all(Array.from({ length: 20 }, () => fetch(`${base}/prices`).then(r => r.json())));
assert.deepEqual(many[0], list);
assert.equal(upstream, 1, 'Many visitors cause one Tokeniko request');
assert.deepEqual(await (await fetch(`${base}/board`)).json(), board);
assert.equal((await fetch(`${base}/toString`)).status, 404);
assert.equal((await fetch(`${base}/health`)).status, 200);
assert.equal((await fetch(`${base}/anything`)).status, 404);
assert.equal((await fetch(`${base}/prices`, { method: 'POST' })).status, 405);
mode = 'down'; shift = 6000; Date.now = () => realNow() + shift;
const failed = await fetch(`${base}/prices`);
assert.equal(failed.status, 502, 'An old list is never served');
assert.equal((await failed.json()).Model, undefined);
assert.equal((await fetch(`${base}/board`)).status, 502);
Date.now = realNow; console.warn = quiet;
server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
console.log('PASS: bullion prices come from Tokeniko or our relay, whichever answers, and never from an old list.');
