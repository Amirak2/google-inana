import assert from 'node:assert/strict';
import sharp from 'sharp';
import { installFakePostgres } from './fake-postgres.mjs';
import { PostgresStore } from '../server/postgresStorage.ts';
import { runPostgresRequest } from '../server/postgresRequest.ts';
import { createApp } from '../server.ts';
import { createAuthStore } from '../server/authStore.ts';

// The live site loads only some records for each address. A partner who already has quotes and orders must still be able to pay.
process.env.PG_URI = 'postgresql://unused/test';
const db = installFakePostgres();
const env = { SESSION_SECRET: 'partner-postgres-test-secret-longer-than-32', NODE_ENV: 'test',
  tokenikoFetch: async () => { throw new Error('offline'); },
  partnerPriceFetch: async url => String(url).includes('price-board')
    ? Response.json({ data: { products: [{ name: 'Gold995', sellPrice: 334198700 }] } })
    : Response.json({ data: [{ brand_slug: 'zioto', form: 'shammesh', metal_type: 'gold', ayar: '995', weight: '1', unit_price: 354790000 }] }) };
let token;
const call = async (path, body) => {
  const request = new Request(`http://localhost${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const response = await runPostgresRequest('POST', path, env, (store, requestEnv) => createApp(store, requestEnv).fetch(request.clone(), { clientIp: '198.51.100.20' }),
    { externalize: async () => new Map(), migrate: async () => {} });
  return { status: response.status, body: await response.json() };
};
try {
  const seed = await PostgresStore.load(true);
  seed.set('market', 'gold', { pricePerGram: 23932462, isManualOverride: true });
  createApp(seed, env);
  const admin = [...seed.map('users').values()].find(user => user.role === 'admin');
  token = createAuthStore(seed, env).createSessionToken(admin);
  seed.set('quoteOwners', admin.uid, 'quote_from_last_week');
  seed.set('inventoryHolds', admin.uid, { revision: 4 });
  await seed.commit(); await seed.release();

  const items = [{ group: 'zioto-gold', item: 2, quantity: 2 }];
  const first = await call('/api/partner/order-quote', { items });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const second = await call('/api/partner/order-quote', { items });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.ok(db.get('quotes', first.body.quoteId).expiresAt <= Date.now(), 'the earlier quote is replaced, not lost');

  const paymentReceiptImage = `data:image/png;base64,${(await sharp({ create: { width: 200, height: 200, channels: 3, background: '#fff' } }).png().toBuffer()).toString('base64')}`;
  const pay = (quoteId, idempotencyKey) => call('/api/orders', { customerName: 'مدیر آزمایشی', customerPhone: '09120000911', customerAddress: 'تهران خیابان آزمایشی پلاک یک', paymentReceiptImage, quoteId, idempotencyKey });
  const order = await pay(second.body.quoteId, 'pg_partner_one');
  assert.equal(order.status, 201, JSON.stringify(order.body));
  assert.equal(db.get('orders', order.body.order.id).totalPrice, 70208000);
  const third = await call('/api/partner/order-quote', { items });
  assert.equal(third.status, 200, JSON.stringify(third.body));
  assert.equal((await pay(third.body.quoteId, 'pg_partner_two')).status, 201);
  assert.equal((await call('/api/partner/order-quote', { items })).status, 429, 'two orders waiting for review is still the limit');
  console.log('PASS: partner checkout works on the live record loading, with earlier quotes and orders on file.');
} finally { db.restore(); }
