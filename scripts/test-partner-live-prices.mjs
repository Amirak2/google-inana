import assert from 'node:assert/strict';
import { PARTNER_GROUPS, quoteFromRequest } from '../server/partnerCalculator.ts';
import { TOKENIKO_BOARD_URL, ZIOTO_BOARD_URL, ZIOTO_PRODUCTS_URL, partnerLivePrices } from '../server/partnerLivePrices.ts';
import { getTokenikoSnapshot } from '../server/tokenikoPrices.ts';
import { Store } from '../server/storage.ts';
import { createAuthStore } from '../server/authStore.ts';
import { createApp } from '../server.ts';
console.warn = () => {};

// Real figures of 2026-12-28, in rial as both sites send them.
const z = (brand_slug, form, metal_type, ayar, weight, unit_price, extra = {}) => ({ brand_slug, form, metal_type, ayar, weight, unit_price, price: unit_price, ...extra });
const ziotoProducts = { data: [
  z('pelako', 'pelak', 'gold', '750', '0.1000000 گرم', 30700000),
  z('zioto', 'shammesh', 'gold', '995', '1.0000000 گرم', 343450000),
  z('zioto', 'shammesh', 'gold', '995', '31.1034768 گرم', 10413000000),
  z('zioto-plus', 'shammesh', 'gold', '9999', '1.0000000 گرم', 354940000),
  z('zioto-kids', 'shammesh', 'gold', '995', '0.1000000 گرم', 39690000),
  z('zioto', 'shammesh', 'silver', '9999', '0.5000000 گرم × 5 عدد', 3550000, { price: 17750000 }),
  z('zioto', 'saachmeh', 'silver', '9999', '50.0000000 گرم', 227000000),
  z('zioto', 'shammesh', 'silver', '9999', '50.0000000 گرم', 234220000),
  z('ziboko', 'shammesh', 'silver', '9999', '31.1034768 گرم', 148430000),
  { brand_slug: 'zioto', weight: null },
] };
const board = gold => [{ name: 'Gold750', sellPrice: 247206960 }, { name: 'Gold995', sellPrice: gold }, { name: 'Silver9999', sellPrice: 3980000 }];
let n = 0;
const t = (Title, Grams, CaratValue, MaterialType, AppearanceType, SellPrice) => ({ Id: `b7a7d830-c918-4c1a-b0ec-${String(++n).padStart(12, '0')}`, Title, Grams, CaratValue, MaterialType, AppearanceType, SellPrice });
const tokenikoList = { ErrorCode: 200, Model: [
  t('شمش طلا ۱ گرمی ۲۴ عیار توکنیکو', 1, 995, 1, 2, 346580000),
  t('شمش طلا 1 گرمی 24عیار الیپس', 1, 995, 1, 2, 341190000),
  t('شمش طلا ۱ گرمی ۲۴ عیار زیوتو', 1, 995, 1, 2, 341910000),
  t('شمش طلا ۱۰ گرمی ۲۴ عیار توکنیکو', 10, 995, 1, 2, 3393860000),
  t('شمش طلا سیمکارتی 10 گرمی ۲۴ عیار توکنیکو (10x1)', 10, 995, 1, 2, 3411830000),
  t('شمش نقره خالص ۱ اونسی توکنیکو', 31.1, 999.9, 2, 2, 152570000),
  t('ساچمه نقره خالص ۱  اونسی توکنیکو', 31.1, 999.9, 2, 1, 143000000),
  t('شمش نقره ۱  اونسی زیبوکو ماه دی', 31.1, 999.9, 2, 2, 148500000),
] };

function sources(change = {}, relayUrl = null) {
  const calls = [];
  const pages = { [ZIOTO_BOARD_URL]: { data: { products: board(328285536.47) } }, [ZIOTO_PRODUCTS_URL]: ziotoProducts,
    [TOKENIKO_BOARD_URL]: { products: board(326803226) }, 'https://relay.example/board': { products: board(326803226) }, ...change };
  const fetchPrices = async url => { calls.push(url); if (!pages[url]) throw new Error('down'); return Response.json(pages[url]); };
  const listFetch = async () => Response.json(tokenikoList);
  return { calls, fetchPrices, relayUrl, tokeniko: () => getTokenikoSnapshot(listFetch) };
}
const find = (groupId, name, weight) => {
  const group = PARTNER_GROUPS.find(item => item.id === groupId);
  const item = group.items.findIndex(bar => bar.name === name && bar.weight === weight);
  assert.ok(item >= 0, `${groupId} ${name} ${weight}`);
  return { group, item, bar: group.items[item] };
};
const live = async (from, ...which) => { const { group, bar } = find(...which); return partnerLivePrices(from, group, bar); };

const all = sources();
for (const [which, rate, sitePrice] of [
  [['pelako', 'طلا 750 مینتینگ', 0.1], 24720696, 3070000],
  [['zioto-gold', 'طلا 995 مینتینگ', 1], 32828554, 34345000],
  [['zioto-gold', 'طلا 995 مینتینگ', 31.1], 32828554, 1041300000],
  [['zioto-gold', 'طلا 999.9 مینتینگ (زیوتو پلاس)', 1], 32828554, 35494000],
  [['zioto-gold', 'طلا 995 مینتینگ کیدز', 0.1], 32828554, 3969000],
  // A pack of five gives the price of one bar.
  [['zioto-silver', 'نقره مینتینگ', 0.5], 398000, 355000],
  [['zioto-silver', 'نقره ساچمه', 50], 398000, 22700000],
  [['zioto-silver', 'نقره کستینگ', 50], 398000, 23422000],
  [['zioto-silver', 'نقره کستینگ زیبوکو', 31.1], 398000, 14843000],
  [['tokeniko-gold', 'طلا 995 مینتینگ', 1], 32680323, 34658000],
  [['tokeniko-gold', 'طلا 995 مینتینگ الیپس', 1], 32680323, 34119000],
  [['tokeniko-gold', 'طلا 995 مینتینگ', 10], 32680323, 339386000],
  [['tokeniko-gold', 'طلا 995 سیم‌کارتی', 10], 32680323, 341183000],
  [['tokeniko-silver', 'نقره مینتینگ', 31.1], 398000, 15257000],
  [['tokeniko-silver', 'نقره ساچمه', 31.1], 398000, 14300000],
]) assert.deepEqual(await live(all, ...which), { rate, sitePrice }, which.join(' '));
assert.equal(all.calls.length, 3, 'Each page is downloaded once and shared');

// A bar the site does not sell today leaves only its price to be typed.
assert.deepEqual(await live(all, 'zioto-gold', 'طلا 995 مینتینگ', 5), { rate: 32828554, sitePrice: undefined });
// Tokeniko's board goes through the relay when there is one; an old relay without it leaves the rate to be typed.
const relayed = sources({}, 'https://relay.example/prices');
assert.equal((await live(relayed, 'tokeniko-gold', 'طلا 995 مینتینگ', 1)).rate, 32680323);
assert.deepEqual(relayed.calls, ['https://relay.example/board']);
assert.deepEqual(await live(sources({ 'https://relay.example/board': null }, 'https://relay.example/prices'), 'tokeniko-gold', 'طلا 995 مینتینگ', 1), { rate: undefined, sitePrice: 34658000 });
// Figures ten times off (toman sent as rial) are refused instead of being used.
const wrong = sources({ [ZIOTO_BOARD_URL]: { data: { products: board(32828554) } } });
assert.equal((await live(wrong, 'zioto-gold', 'طلا 995 مینتینگ', 1)).rate, undefined);
const cheap = sources({ [ZIOTO_PRODUCTS_URL]: { data: [z('zioto', 'shammesh', 'gold', '995', '1 گرم', 34345000)] } });
assert.equal((await live(cheap, 'zioto-gold', 'طلا 995 مینتینگ', 1)).sitePrice, undefined);

// Through the site: a partner sends no figures at all, and cannot replace the live ones.
const site = sources();
const env = { SESSION_SECRET: 'partner-live-test-secret-longer-than-32', NODE_ENV: 'test', partnerPriceFetch: site.fetchPrices, tokenikoFetch: async () => Response.json(tokenikoList) };
const store = new Store(env), auth = createAuthStore(store, env), app = createApp(store, env);
store.set('otp', '09120000911', { code: '12345', attempts: 0, expiresAt: Date.now() + 180000 });
const partner = auth.verifySmsOtpAndAuthenticate('09120000911', '12345');
auth.setUserRole('ina_admin_master', partner.user.uid, 'partner');
const { item } = find('zioto-gold', 'طلا 995 مینتینگ', 1);
const ask = async extra => (await app.fetch(new Request(`http://localhost/api/partner/quote?group=zioto-gold&item=${item}${extra}`, { headers: { Authorization: `Bearer ${partner.token}` } }))).json();
const expected = quoteFromRequest({ group: 'zioto-gold', item, rate: 32828554, sitePrice: 34345000 }).quote;
const automatic = await ask('');
assert.deepEqual(automatic.live, { rate: 32828554, sitePrice: 34345000 });
assert.equal(automatic.quote.customerPrice, expected.customerPrice);
assert.equal(automatic.quote.internal, undefined);
assert.ok(!JSON.stringify(automatic).includes(String(expected.partnerPrice)));
assert.deepEqual((await ask('&rate=20000000&sitePrice=99000000')).quote, automatic.quote);
console.log('PASS: the partner calculator takes rates and site prices from Zioto and Tokeniko by itself.');
