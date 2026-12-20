import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createAuthStore } from '../server/authStore.ts';
import { fullNameError, joinFullName, namePartError, tidyNamePart } from '../src/utils/personName.ts';

// Name rules shared by the sign-up form, the profile form and the server.
assert.equal(namePartError('پرنیان', 'نام'), null);
assert.equal(namePartError('  رضایی  ', 'نام خانوادگی'), null);
assert.equal(namePartError('عبدالله‌زاده', 'نام خانوادگی'), null);
assert.equal(namePartError('Sara', 'نام'), null);
assert.match(namePartError('', 'نام'), /نام را بنویسید/);
assert.match(namePartError('   ', 'نام خانوادگی'), /نام خانوادگی را بنویسید/);
assert.match(namePartError('ع', 'نام'), /دو حرف/);
assert.match(namePartError('علی۱۲', 'نام'), /فقط باید حروف/);
assert.match(namePartError('علی@', 'نام'), /فقط باید حروف/);
assert.equal(joinFullName('  محمد  علی ', ' رضایی '), 'محمد علی رضایی');
assert.equal(tidyNamePart('\u200cسارا\u200c '), 'سارا');
assert.equal(fullNameError('پرنیان رضایی'), null);
assert.equal(fullNameError('سید محمد حسینی'), null);
assert.match(fullNameError('پرنیان'), /کامل بنویسید/);
assert.match(fullNameError(''), /بنویسید/);
assert.match(fullNameError(undefined), /بنویسید/);
assert.match(fullNameError('کاربر 1234'), /فقط باید حروف/);

function createStore() {
  const buckets = new Map();
  return {
    map(bucket) {
      if (!buckets.has(bucket)) buckets.set(bucket, new Map());
      return buckets.get(bucket);
    },
    tokenSet(bucket) {
      const values = this.map(bucket);
      return { has: (key) => values.has(key), add: (key) => values.set(key, true) };
    },
  };
}

const previousWarn = console.warn;
console.warn = () => {};
try {
  const store = createStore();
  const auth = createAuthStore(store, { SESSION_SECRET: 'test-session-secret-at-least-32-characters', NODE_ENV: 'test' });
  const phone = '09120000071';
  await auth.sendSmsOtpCode(phone);
  const code = store.map('otp').get(phone).code;

  // A new customer without a full name is refused, and the same code still works afterwards.
  assert.throws(() => auth.verifySmsOtpAndAuthenticate(phone, code, '', { requireFullName: true }), /نام و نام خانوادگی/);
  assert.throws(() => auth.verifySmsOtpAndAuthenticate(phone, code, 'پرنیان', { requireFullName: true }), /کامل بنویسید/);
  assert.ok(store.map('otp').get(phone), 'a refused name must not use up the code');
  assert.equal(store.map('otp').get(phone).attempts, 0, 'a refused name is not a wrong-code attempt');

  const created = auth.verifySmsOtpAndAuthenticate(phone, code, '  پرنیان   رضایی ', { requireFullName: true });
  assert.equal(created.isNewUser, true);
  assert.equal(created.user.displayName, 'پرنیان رضایی');

  // A returning customer signs in with the code alone.
  await auth.sendSmsOtpCode(phone);
  const again = auth.verifySmsOtpAndAuthenticate(phone, store.map('otp').get(phone).code, '', { requireFullName: true });
  assert.equal(again.isNewUser, false);
  assert.equal(again.user.displayName, 'پرنیان رضایی');
} finally {
  console.warn = previousWarn;
}

// The live sign-up route asks for the full name, and the profile route will not take a blank or half name.
const server = await readFile(new URL('../server.ts', import.meta.url), 'utf8');
assert.match(server, /verifySmsOtpAndAuthenticate\(phoneVal\.phone, String\(code\)\.trim\(\), displayName, \{ requireFullName: true \}\)/);
assert.match(server, /app\.put\('\/api\/auth\/profile'[\s\S]{0,700}fullNameError\(displayName\)/);

// The sign-up form has separate, required first and last name boxes.
const modal = await readFile(new URL('../src/components/AuthModal.tsx', import.meta.url), 'utf8');
assert.match(modal, /id="signup-first-name"[\s\S]{0,200}required/);
assert.match(modal, /id="signup-last-name"[\s\S]{0,200}required/);
assert.doesNotMatch(modal, /اختیاری جهت صدور فاکتور/);
assert.match(modal, /joinFullName\(otpFirstName, otpLastName\)/);

console.log('PASS: sign-up requires a first and last name');
