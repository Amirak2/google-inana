import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Store } from '../server/storage.ts';
import { createApp } from '../server.ts';
import { createAuthStore } from '../server/authStore.ts';

const env = { NODE_ENV: 'test', SESSION_SECRET: 'christmas-theme-test-only-longer-than-32-chars' };
const store = new Store(env);
createApp(store, env);
const admin = [...store.map('users').values()].find(user => user.role === 'admin');
const token = createAuthStore(store, env).createSessionToken(admin);
async function request(path, method = 'GET', body, auth = token) {
  const response = await createApp(store, env).fetch(new Request(`http://localhost${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  return { status: response.status, body: await response.json() };
}

// The admin switches Christmas on; it replaces Yalda, because only one theme is on at a time.
assert.equal((await request('/api/admin/settings', 'PUT', { seasonalTheme: 'christmas' }, '')).status, 401, 'Only admins switch themes');
await request('/api/admin/settings', 'PUT', { seasonalTheme: 'yalda' });
assert.equal((await request('/api/admin/settings', 'PUT', { seasonalTheme: 'christmas' })).body.settings.seasonalTheme, 'christmas');
assert.equal((await request('/api/settings')).body.seasonalTheme, 'christmas');
assert.equal((await request('/api/admin/settings', 'PUT', { seasonalTheme: null })).body.settings.seasonalTheme, null);

const read = name => readFile(new URL(`../src/${name}`, import.meta.url), 'utf8');
const [app, nav, hero, card, modal, footer, decor, admin_ui, css] = await Promise.all(['App.tsx', 'components/Navbar.tsx', 'components/CollectionsHero.tsx',
  'components/ProductCard.tsx', 'components/ProductDetailModal.tsx', 'components/Footer.tsx', 'components/ChristmasDecor.tsx', 'components/AdminAppearance.tsx', 'index.css'].map(read));

// Every part of the site is decorated while the theme is on, and only then.
assert.match(app, /settings\.seasonalTheme === 'christmas' && activeTab !== 'admin' && <Snowfall \/>/, 'Snow on every page except the admin panel');
assert.match(nav, /settings\.seasonalTheme === 'christmas' && <ChristmasGarland \/>/, 'Lights under the header on every page');
assert.ok(hero.includes('{christmas && <ChristmasHeroDecor />}') && hero.includes('{christmas && <ChristmasGreeting />}'), 'Home hero');
assert.match(card, /settings\.seasonalTheme === 'christmas' && <CardHolly/, 'Every product card');
assert.match(modal, /settings\.seasonalTheme === 'christmas' && <CardHolly/, 'The product window');
assert.match(footer, /settings\.seasonalTheme === 'christmas' && <SnowyFooterEdge \/>/, 'The footer');
assert.ok(decor.includes('کریسمس مبارک'), 'Greeting');

// Decorations never block clicks, and snow stops for visitors who ask for less motion.
for (const name of ['ChristmasGarland', 'Snowfall', 'CardHolly', 'SnowyFooterEdge']) {
  const body = decor.slice(decor.indexOf(`export const ${name}`)).split('\nexport const')[0];
  assert.ok(body.includes('pointer-events-none'), `${name} must not catch clicks`);
}
assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.inana-snowfall \{ display: none; \}/);

// The admin sees both themes as switches.
assert.ok(admin_ui.includes("id: 'christmas'") && admin_ui.includes("id: 'yalda'") && admin_ui.includes('role="switch"'));
console.log('PASS: the Christmas theme decorates every part of the site while on and replaces any other theme.');
