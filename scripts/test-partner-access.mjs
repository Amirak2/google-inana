import assert from 'node:assert/strict';
import { Store } from '../server/storage.ts';
import { createAuthStore } from '../server/authStore.ts';
import { createApp } from '../server.ts';

// Only partners and administrators open the bulk-buyer calculator; only the master admin grants the role.
const env = { SESSION_SECRET: 'partner-access-test-secret-longer-than-32', NODE_ENV: 'test',
  // No live prices here: the calculator falls back to typed figures.
  partnerPriceFetch: async () => { throw new Error('offline'); }, tokenikoFetch: async () => { throw new Error('offline'); } };
console.warn = () => {};
const store = new Store(env);
const auth = createAuthStore(store, env);
const app = createApp(store, env);
const signIn = mobile => {
  store.set('otp', mobile, { code: '12345', attempts: 0, expiresAt: Date.now() + 180000 });
  return auth.verifySmsOtpAndAuthenticate(mobile, '12345');
};
const request = (path, token, method = 'GET', body) => app.fetch(new Request(`http://localhost${path}`, {
  method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
}));
const quotePath = '/api/partner/quote?group=zioto-gold&item=2&rate=33419870&sitePrice=35479000';

const partner = signIn('09120000901');
const manager = signIn('09120000902');
assert.equal((await request('/api/partner/bars')).status, 401);
assert.equal((await request('/api/partner/bars', partner.token)).status, 403);
assert.equal((await request(quotePath, partner.token)).status, 403);

// A customer cannot give itself the role, and a non-master account cannot grant it.
assert.equal((await request(`/api/admin/users/${partner.user.uid}/role`, partner.token, 'PUT', { role: 'partner' })).status, 403);
assert.equal((await request('/api/auth/profile', partner.token, 'PUT', { displayName: 'همکار آزمایشی', role: 'partner' })).status, 200);
assert.equal(auth.findUserByMobile('09120000901').role, 'customer');
assert.throws(() => auth.setUserRole(manager.user.uid, partner.user.uid, 'partner'), /حساب اصلی مدیر/);

auth.setUserRole('ina_admin_master', partner.user.uid, 'partner');
auth.setUserRole('ina_admin_master', manager.user.uid, 'admin');
assert.equal((await (await request('/api/auth/me', partner.token)).json()).user.role, 'partner');

const bars = await request('/api/partner/bars', partner.token);
assert.equal(bars.status, 200);
assert.equal((await bars.json()).groups.length, 5);
const partnerQuote = await (await request(quotePath, partner.token)).json();
assert.deepEqual(partnerQuote.live, { rate: null, sitePrice: null });
assert.equal(partnerQuote.quote.customerPrice, 35104000);
assert.equal(partnerQuote.quote.internal, undefined, 'partners never receive the partner price or shares');
assert.ok(!JSON.stringify(partnerQuote).includes('34353621'));
assert.equal((await request('/api/admin/users', partner.token)).status, 403);

const adminQuote = await (await request(quotePath, manager.token)).json();
assert.deepEqual(adminQuote.quote.internal, { partnerPrice: 34353621, gap: 1125379, share: 375189.5 });
assert.equal((await request('/api/partner/quote?group=zioto-gold&item=2&rate=334198700&sitePrice=35479000', partner.token)).status, 400);

// Taking the role away closes the calculator on the next request.
auth.setUserRole('ina_admin_master', partner.user.uid, 'customer');
assert.equal((await request('/api/partner/bars', partner.token)).status, 403);
console.log('PASS: partner calculator access, master-only role grants and hidden internal shares.');
