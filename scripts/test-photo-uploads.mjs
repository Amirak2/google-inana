import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { installFakePostgres } from './fake-postgres.mjs';
import { PostgresStore } from '../server/postgresStorage.ts';
import { runPostgresRequest } from '../server/postgresRequest.ts';
import { externalizeImages } from '../server/mediaStorage.ts';
import { createApp } from '../server.ts';
import { createAuthStore } from '../server/authStore.ts';

process.env.PG_URI = 'postgresql://unused/uploads';
const db = installFakePostgres();
const env = { SESSION_SECRET: 'photo-uploads-isolated-test-secret-32chars', NODE_ENV: 'test' };
const stored = [];
const deps = { externalize: store => externalizeImages(store, async key => { stored.push(key); }, true), migrate: async () => {} };
async function request(token, path, method = 'GET', body) {
  const req = new Request(`http://localhost${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const response = await runPostgresRequest(method, path, env, (store, requestEnv) => createApp(store, requestEnv).fetch(req.clone()), deps);
  return { status: response.status, body: await response.json() };
}

const seed = await PostgresStore.load(true);
createApp(seed, env);
const admin = createAuthStore(seed, env).createSessionToken([...seed.map('users').values()].find(user => user.role === 'admin'));
const product = [...seed.map('products').values()].find(item => item.pricingMode === 'fixed');
await seed.commit(); await seed.release();

const photo = n => `data:image/png;base64,${Buffer.from(`iVBORw0KGgo-photo-${n}`).toString('base64')}`;
assert.equal((await request('', '/api/admin/uploads', 'POST', { image: photo(0) })).status, 401, 'Only admins upload photos');
assert.equal((await request(admin, '/api/admin/uploads', 'POST', { image: 'https://example.com/x.png' })).status, 400);

// Each photo is uploaded on its own and comes back as a permanent address.
const urls = [];
for (let n = 1; n <= 12; n++) {
  const uploaded = await request(admin, '/api/admin/uploads', 'POST', { image: photo(n) });
  assert.equal(uploaded.status, 200);
  assert.match(uploaded.body.url, /^\/media\/products\/[0-9a-f]{64}$/);
  urls.push(uploaded.body.url);
}
assert.equal(stored.length, 12, 'Every photo went to object storage');
const check = await PostgresStore.load(false, false, ['uploads']);
const records = [...check.map('uploads').values()]; await check.release();
assert.equal(records.length, 12);
assert.ok(records.every(record => !record.image.startsWith('data:')), 'No photo data is kept in the database');

// More than the old limit of 8 photos stays on the product.
const saved = await request(admin, `/api/admin/products/${product.id}`, 'PUT', { images: urls });
assert.equal(saved.status, 200);
assert.equal(db.get('products', product.id).images.length, 12);

const gallery = await readFile(new URL('../src/components/AdminProductGallery.tsx', import.meta.url), 'utf8');
assert.ok(!gallery.includes('MAX_PHOTOS') && gallery.includes("fetch('/api/admin/uploads'"), 'The admin gallery has no photo limit and uploads each photo');
console.log('PASS: product photos upload one by one to storage; no 8-photo limit.');
