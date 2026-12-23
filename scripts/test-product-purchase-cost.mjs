import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Store } from '../server/storage.ts';
import { createAccounting } from '../server/accounting.ts';
import { accountingDay, emptyCosts } from '../src/utils/accounting.ts';
import { purchaseCostKind, purchaseCostPayload, purchaseCostResultText } from '../src/components/ProductPurchaseCostFields.tsx';

const store = new Store({}); const acc = createAccounting(store); const date = accountingDay(); let sequence = 0;
const mutation = (action, body) => acc.mutate(action, { actionId: `purchase-form-${++sequence}`, expectedRevision: acc.snapshot().revision, date, ...body }, 'test-admin');
const gold = { id: 'gold-1', title: 'پلاک طلا', weight: 2, stock: 3, pricingMode: 'gold', pearlPrice: 0, images: [], customMakingChargePercent: 16.5, customProfitPercent: 7, discountPercent: 0 };
const pearlGold = { id: 'pg-1', title: 'ترکیب مروارید و طلا', weight: 1.5, stock: 2, pricingMode: 'gold', pearlPrice: 2500000, images: [], customMakingChargePercent: 16.5, customProfitPercent: 7, discountPercent: 0 };
const pearl = { id: 'pearl-1', title: 'گردنبند مروارید', weight: 0, stock: 4, pricingMode: 'fixed', fixedPrice: 5000000, images: [], discountPercent: 0 };
const empty = { ...pearl, id: 'pearl-0', stock: 0 };
for (const product of [gold, pearlGold, pearl, empty]) store.set('products', product.id, product);
const lots = id => acc.snapshot().purchases.filter(lot => lot.productId === id);

// Which boxes each kind of product shows.
assert.deepEqual(purchaseCostKind(gold), { gold: true, cash: true, pearl: true, needsCash: false }, 'Gold always shows the pearl box too; pure gold may leave it empty');
assert.deepEqual(purchaseCostKind(pearlGold), { gold: true, cash: true, pearl: true, needsCash: true }, 'Pearl and gold: making % and a pearl price together');
assert.deepEqual(purchaseCostKind({ ...pearlGold, pearlPrice: 0 }), { gold: true, cash: true, pearl: true, needsCash: false }, 'A new pearl-and-gold product shows the pearl box before its pearl price is typed');
assert.deepEqual(purchaseCostKind(pearl), { gold: false, cash: true, pearl: true, needsCash: true });
assert.deepEqual(purchaseCostKind({ pricingMode: 'tokeniko', weight: 1 }), { gold: false, cash: true, pearl: false, needsCash: true });
assert.deepEqual(purchaseCostPayload({ makingPercent: '8', cashCost: '' }, purchaseCostKind(gold)), { makingPercent: 8 }, 'Pure gold: making % alone');
assert.deepEqual(purchaseCostPayload({ makingPercent: '8', cashCost: '700000' }, purchaseCostKind({ ...pearlGold, pearlPrice: 0 })), { makingPercent: 8, cashCost: 700000 });

// The form turns typed text (Persian digits too) into numbers, or null when left empty.
assert.equal(purchaseCostPayload({ makingPercent: '', cashCost: '' }, purchaseCostKind(pearlGold)), null);
assert.deepEqual(purchaseCostPayload({ makingPercent: '۹٫۵', cashCost: '۱٬۲۰۰٬۰۰۰' }, purchaseCostKind(pearlGold)), { makingPercent: 9.5, cashCost: 1200000 });
assert.throws(() => purchaseCostPayload({ makingPercent: '9', cashCost: '' }, purchaseCostKind(pearlGold)), /مروارید/);
assert.throws(() => purchaseCostPayload({ makingPercent: '', cashCost: '1000' }, purchaseCostKind(pearlGold)), /اجرت/);
assert.throws(() => purchaseCostPayload({ makingPercent: '150', cashCost: '' }, purchaseCostKind(gold)), /۰ تا ۱۰۰/);
assert.throws(() => purchaseCostPayload({ makingPercent: '', cashCost: '0' }, purchaseCostKind(pearl)), /مبلغ/);

// Pearl and gold: one opening lot for the whole stock, gold in grams plus the pearl price in Toman.
let result = acc.setProductPurchaseCost(pearlGold, { makingPercent: 9, cashCost: 1200000 }, 'test-admin');
assert.deepEqual(result, { status: 'created', added: 2, updated: 0, locked: 0 });
let [lot] = lots(pearlGold.id);
assert.equal(lot.kind, 'opening'); assert.equal(lot.source, 'product-form'); assert.equal(lot.quantity, 2);
assert.deepEqual(lot.goldPurchase, { weight: 1.5, makingPercent: 9, costGrams: 1.635 });
assert.deepEqual(lot.costs, { ...emptyCosts(), pearl: 1200000 });
assert.equal(acc.snapshot().catalog.find(row => row.id === pearlGold.id).unknownQuantity, 0, 'All stock now has a purchase price');
assert.equal(store.get('products', pearlGold.id).stock, 2, 'Opening stock never changes the site stock');
assert.equal(JSON.stringify(store.get('products', pearlGold.id)).includes('1200000'), false, 'The purchase price is not written on the public product');

// Saving the same values again changes nothing; a new value corrects the unsold lot in place.
assert.equal(acc.setProductPurchaseCost(pearlGold, { makingPercent: 9, cashCost: 1200000 }, 'test-admin').status, 'unchanged');
result = acc.setProductPurchaseCost(pearlGold, { makingPercent: 10, cashCost: 1300000 }, 'test-admin');
assert.deepEqual(result, { status: 'updated', added: 0, updated: 1, locked: 0 });
assert.equal(lots(pearlGold.id).length, 1);
assert.equal(lots(pearlGold.id)[0].goldPurchase.makingPercent, 10);
assert.equal(lots(pearlGold.id)[0].costs.pearl, 1300000);
assert.ok(acc.snapshot().audit.some(entry => entry.action === 'اصلاح قیمت خرید از فرم محصول'), 'The correction is kept in history');

// Gold only: the making % alone; a Toman box is optional and a missing % is refused.
assert.throws(() => acc.setProductPurchaseCost(gold, { cashCost: 1000 }, 'test-admin'), /اجرت خرید طلا/);
assert.equal(acc.setProductPurchaseCost(gold, { makingPercent: 8 }, 'test-admin').added, 3);
assert.deepEqual(lots(gold.id)[0].costs, emptyCosts());

// Pearl only: one Toman price; a making % is refused.
assert.throws(() => acc.setProductPurchaseCost(pearl, { makingPercent: 5, cashCost: 900000 }, 'test-admin'), /فقط برای محصول طلایی/);
assert.throws(() => acc.setProductPurchaseCost(pearl, { cashCost: 0 }, 'test-admin'), /قیمت خرید/);
assert.equal(acc.setProductPurchaseCost(pearl, { cashCost: 900000 }, 'test-admin').added, 4);
assert.equal(lots(pearl.id)[0].goldPurchase, undefined);

// No stock: nothing is written, and the form says why.
result = acc.setProductPurchaseCost(empty, { cashCost: 900000 }, 'test-admin');
assert.equal(result.status, 'no-stock'); assert.equal(lots(empty.id).length, 0);
assert.match(purchaseCostResultText(result), /موجودی این محصول صفر است/);

// More stock later: the extra pieces get their own opening lot at the typed price.
store.set('products', pearl.id, { ...pearl, stock: 6 });
result = acc.setProductPurchaseCost(store.get('products', pearl.id), { cashCost: 900000 }, 'test-admin');
assert.deepEqual(result, { status: 'created', added: 2, updated: 0, locked: 0 });

// Once a piece is sold, its lot keeps the old price and the form says so.
const sale = mutation('sale', { customerName: 'آزمون', method: 'card_to_card', items: [{ productId: pearlGold.id, quantity: 1, unitPrice: 9000000, goldSale: { makingPercent: 16.5, profitPercent: 7, discountPercent: 0 } }] });
mutation('money', { saleId: sale.id, kind: 'receipt', method: 'card_to_card', amount: 9000000, fee: 0, reference: 'R1', note: 'test' });
mutation('complete', { saleId: sale.id });
store.set('products', pearlGold.id, { ...pearlGold, stock: 1 });
result = acc.setProductPurchaseCost(store.get('products', pearlGold.id), { makingPercent: 12, cashCost: 1500000 }, 'test-admin');
assert.equal(result.locked, 1); assert.equal(result.updated, 0);
assert.equal(lots(pearlGold.id)[0].goldPurchase.makingPercent, 10, 'A sold lot keeps its price');
assert.match(purchaseCostResultText(result), /قبلاً فروخته شده/);

// The form state reports what is in the books.
const state = acc.productPurchaseCost(store.get('products', pearl.id));
assert.equal(state.gold, false); assert.equal(state.covered, 6); assert.equal(state.cashCost, 900000);

// Routes are admin-only and wired to the accounting helpers.
const server = await readFile(new URL('../server.ts', import.meta.url), 'utf8');
assert.match(server, /app\.get\('\/api\/admin\/products\/:id\/purchase-cost', requireAdminAuth/);
assert.match(server, /app\.put\('\/api\/admin\/products\/:id\/purchase-cost', requireAdminAuth[\s\S]{0,300}runDbTransaction[\s\S]{0,300}setProductPurchaseCost/);
const admin = await readFile(new URL('../src/components/AdminDashboard.tsx', import.meta.url), 'utf8');
assert.match(admin, /<ProductPurchaseCostFields kind=\{purchaseCostKind\(productForm\)\}/);
console.log('PASS: product form purchase cost goes to the books as opening stock (gold %, pearl Toman, both for pearl and gold).');
