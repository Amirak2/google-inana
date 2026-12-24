import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Store } from '../server/storage.ts';
import { createApp } from '../server.ts';
import { createAuthStore } from '../server/authStore.ts';

const env = { NODE_ENV: 'test', SESSION_SECRET: 'yalda-theme-test-only-longer-than-32-chars' };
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

const before = (await request('/api/settings')).body;
assert.ok(!before.seasonalTheme, 'No seasonal theme by default');
assert.equal((await request('/api/admin/settings', 'PUT', { seasonalTheme: 'yalda' }, '')).status, 401, 'Only admins switch themes');

// Switching on keeps every other setting as it was.
const on = await request('/api/admin/settings', 'PUT', { seasonalTheme: 'yalda' });
assert.equal(on.status, 200);
assert.equal((await request('/api/settings')).body.seasonalTheme, 'yalda');
assert.equal((await request('/api/settings')).body.profitPercent, before.profitPercent);
// Anything else is treated as "off"; switching off removes it.
assert.equal((await request('/api/admin/settings', 'PUT', { seasonalTheme: '<script>' })).body.settings.seasonalTheme, null);
await request('/api/admin/settings', 'PUT', { seasonalTheme: 'yalda' });
assert.equal((await request('/api/admin/settings', 'PUT', { seasonalTheme: null })).body.settings.seasonalTheme, null);
// Saving other settings later does not switch it off by accident.
await request('/api/admin/settings', 'PUT', { seasonalTheme: 'yalda' });
assert.equal((await request('/api/admin/settings', 'PUT', { profitPercent: before.profitPercent })).body.settings.seasonalTheme, 'yalda');

const hero = await readFile(new URL('../src/components/CollectionsHero.tsx', import.meta.url), 'utf8');
const nav = await readFile(new URL('../src/components/Navbar.tsx', import.meta.url), 'utf8');
const admin_ui = await readFile(new URL('../src/components/AdminAppearance.tsx', import.meta.url), 'utf8');
assert.ok(hero.includes("{yalda && <YaldaGreeting />}") && hero.includes('{yalda && <YaldaHeroDecor />}'));
assert.ok(nav.includes("settings.seasonalTheme === 'yalda' && <YaldaGarland />"));
assert.ok(admin_ui.includes('role="switch"') && admin_ui.includes("seasonalTheme: on ? null : theme.id") && admin_ui.includes("id: 'yalda'"));
console.log('PASS: the Yalda theme is switched on and off from the admin panel and only decorates while on.');
const decor = await readFile(new URL('../src/components/YaldaDecor.tsx', import.meta.url), 'utf8');
assert.ok(decor.includes('یلدا مبارک') && !decor.includes('شب یلدا مبارک'), 'The greeting reads «یلدا مبارک»');
