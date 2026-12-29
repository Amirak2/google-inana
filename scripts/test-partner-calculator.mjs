import assert from 'node:assert/strict';
import { PARTNER_GROUPS, quoteFromRequest, PartnerQuoteError } from '../server/partnerCalculator.ts';

// Worked out by hand with the supplier's formula; the partner price is not rounded.
const quote = (group, name, weight, rate, sitePrice) => {
  const items = PARTNER_GROUPS.find(item => item.id === group).items;
  const index = items.findIndex(item => item.name === name && item.weight === weight);
  assert.ok(index >= 0, `${group} ${name} ${weight}`);
  return quoteFromRequest({ group, item: String(index), rate: String(rate), sitePrice: String(sitePrice) }).quote;
};

let result = quote('pelako', 'طلا 750 مینتینگ', 0.1, 25165941, 3070000);
assert.deepEqual([result.partnerPrice, result.customerPrice, result.share], [2738054, 2960000, 110973]);
result = quote('zioto-gold', 'طلا 995 مینتینگ', 1, 33419870, 35479000);
assert.deepEqual([result.partnerPrice, result.customerPrice, result.share], [34353621, 35104000, 375189.5]);
result = quote('tokeniko-silver', 'نقره مینتینگ', 10, 416400, 5478000);
assert.deepEqual([result.partnerPrice, result.customerPrice], [5139209, 5366000]);
result = quote('zioto-silver', 'نقره کستینگ زیبوکو', 31.1, 416400, 15557000);
assert.deepEqual([result.partnerPrice, result.customerPrice], [14786356, 15301000]);
// A site price at or below the partner price gives no discount.
result = quote('zioto-gold', 'طلا 995 مینتینگ', 1, 33419870, 34000000);
assert.deepEqual([result.customerPrice, result.saving, result.share], [34000000, 0, 0]);
// A rate typed in rial instead of toman is refused, as are unknown bars.
assert.throws(() => quote('tokeniko-gold', 'طلا 995 مینتینگ', 1, 330600875, 34918000), PartnerQuoteError);
assert.throws(() => quoteFromRequest({ group: 'missing', item: '0', rate: '1', sitePrice: '1' }), PartnerQuoteError);
console.log('PASS: partner calculator');
