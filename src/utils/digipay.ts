import type { Product } from '../types';

/** The shop's fixed DigiPay link: the customer enters the full amount and DigiPay offers the ways to pay it. */
export const DIGIPAY_URL = 'https://app.mydigipay.com/hub?rt=offline-payment/static?trackingCode=X8W3rjSKDwypUiEeFArs';

/** DigiPay asks for the amount in rial; the shop's prices are in toman. */
export const digipayRial = (toman: number) => Math.round(toman) * 10;

/** DigiPay is offered for everything except bullion bars, so one bar in the cart hides it. */
export const digipayAllowed = (products: Pick<Product, 'pricingMode' | 'category'>[]) =>
  products.length > 0 && products.every(product => product.pricingMode !== 'tokeniko' && !(product.category || '').includes('شمش'));
