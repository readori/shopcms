import { currencyDecimals } from '../../money';

/**
 * Money formatting for the redirect-style rails (PayPal, Alipay, WeChat Pay).
 *
 * Integer minor units in, decimal STRINGS out, with no floating point anywhere:
 * `19.99 * 100` style drift is how a payment provider ends up one cent off and an
 * order silently fails its amount check. Pure — no runtime bindings.
 */

/** 1999 USD → "19.99"; 1000 JPY → "1000"; 5 BHD-thousandths → "0.005". */
export function minorToDecimalString(minor: number, currency: string): string {
  if (!Number.isSafeInteger(minor) || minor < 0) {
    throw new Error('Amount must be a non-negative integer in minor units.');
  }
  const decimals = currencyDecimals(currency);
  if (decimals === 0) return String(minor);
  const base = 10 ** decimals;
  const whole = Math.floor(minor / base);
  const frac = String(minor % base).padStart(decimals, '0');
  return `${whole}.${frac}`;
}

/**
 * Parse a provider's decimal amount string back to integer minor units. Returns
 * null for anything malformed or with more precision than the currency has (a
 * mismatch we must reject, not round away).
 */
export function decimalStringToMinor(value: unknown, currency: string): number | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{1,12})(?:\.(\d+))?$/.exec(value.trim());
  if (!m) return null;
  const decimals = currencyDecimals(currency);
  const whole = m[1];
  let frac = m[2] ?? '';
  if (frac.length > decimals) {
    // Trailing zeros beyond the currency's precision are harmless ("10.000" JPY is
    // not valid for PayPal, but "10.00" == 10.0 for a 2-decimal currency).
    if (/[1-9]/.test(frac.slice(decimals))) return null;
    frac = frac.slice(0, decimals);
  }
  frac = frac.padEnd(decimals, '0');
  const minor = Number(whole + frac);
  return Number.isSafeInteger(minor) ? minor : null;
}

/** True when the provider-reported amount and currency equal what we asked it to charge. */
export function amountMatches(
  expectedMinor: number,
  expectedCurrency: string,
  reportedValue: unknown,
  reportedCurrency: unknown,
): boolean {
  if (typeof reportedCurrency !== 'string') return false;
  if (reportedCurrency.toUpperCase() !== expectedCurrency.toUpperCase()) return false;
  return decimalStringToMinor(reportedValue, expectedCurrency) === expectedMinor;
}

/**
 * Currencies PayPal Orders v2 accepts that we can express exactly. HUF and TWD
 * are accepted by PayPal but only WITHOUT decimals, while ISO says two — we would
 * have to round, which breaks the amount check, so they are left out. CNY is left out
 * too: PayPal accepts it only for accounts in mainland China, so on an ordinary
 * merchant account every CNY order would fail at create time.
 */
export const PAYPAL_CURRENCIES: ReadonlySet<string> = new Set([
  'AUD', 'BRL', 'CAD', 'CZK', 'DKK', 'EUR', 'HKD', 'ILS', 'JPY', 'MYR', 'MXN', 'NZD',
  'NOK', 'PHP', 'PLN', 'GBP', 'SGD', 'SEK', 'CHF', 'THB', 'USD',
]);

/**
 * Currencies Stripe lists for Alipay / WeChat Pay payments. Recorded from
 * Stripe's payment-method docs at the time of writing — Stripe can widen the
 * list, so treat a miss as "ask Stripe", not as a hard fact about the world.
 */
export const STRIPE_ALIPAY_CURRENCIES: ReadonlySet<string> = new Set([
  'CNY', 'AUD', 'CAD', 'EUR', 'GBP', 'HKD', 'JPY', 'MYR', 'NZD', 'SGD', 'USD',
]);
export const STRIPE_WECHATPAY_CURRENCIES: ReadonlySet<string> = new Set([
  'CNY', 'AUD', 'CAD', 'CHF', 'DKK', 'EUR', 'GBP', 'HKD', 'JPY', 'NOK', 'SEK', 'SGD', 'USD',
]);
