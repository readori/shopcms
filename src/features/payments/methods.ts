/**
 * Payment method identifiers and the pure rules that depend only on them and on
 * the runtime settings. No runtime bindings, so unit tests and `settings/db.ts`
 * can import it (the factory in `./index.ts` re-exports everything here).
 */

// 'demo' is a first-class method — a simulated checkout that's ALWAYS offered.
// The real rails work only when configured.
export type PaymentMethod =
  | 'stripe'
  | 'paypal'
  | 'alipay'
  | 'wechatpay'
  | 'lightning'
  | 'opennode'
  | 'demo';

/** Real rails, in the default display order (the store default is lifted first). */
export const ALL_METHODS: PaymentMethod[] = [
  'stripe',
  'paypal',
  'alipay',
  'wechatpay',
  'lightning',
  'opennode',
];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  stripe: 'Card · Apple Pay · Google Pay (Stripe)',
  paypal: 'PayPal',
  alipay: 'Alipay',
  wechatpay: 'WeChat Pay',
  lightning: 'Lightning',
  opennode: 'Bitcoin (OpenNode)',
  demo: 'Demo checkout',
};

export function isPaymentMethod(value: string): value is PaymentMethod {
  return value === 'demo' || (ALL_METHODS as string[]).includes(value);
}

/** Alipay / WeChat Pay can run through Stripe Checkout or the merchant's own account. */
export type ChinaRailMode = 'stripe' | 'direct';

/** `null` = the owner has not chosen yet, so the rail stays off (opt-in, never a surprise button). */
export interface RailModes {
  alipayMode: ChinaRailMode | null;
  wechatpayMode: ChinaRailMode | null;
}

/** True when the buyer pays on a Stripe-hosted Checkout page for this method. */
export function hostedByStripe(method: PaymentMethod, modes: RailModes): boolean {
  if (method === 'stripe') return true;
  if (method === 'alipay') return modes.alipayMode === 'stripe';
  if (method === 'wechatpay') return modes.wechatpayMode === 'stripe';
  return false;
}

/**
 * Rails that cannot collect a shipping destination on their own hosted page, so
 * the in-app /checkout step collects the address and rate first: Lightning has no
 * hosted page, OpenNode and PayPal (here) ignore addresses, direct Alipay/WeChat
 * have none, and Demo has none. Stripe-hosted rails collect it themselves.
 */
export function collectsShippingInApp(method: PaymentMethod, modes: RailModes): boolean {
  return !hostedByStripe(method, modes);
}

/** Rails that wait for an asynchronous provider callback registered in the provider dashboard. */
export const CALLBACK_RAILS: PaymentMethod[] = ['paypal', 'alipay', 'wechatpay'];

/**
 * Where the demo rail goes in the list a buyer can pay with (pure, tested).
 *
 * Demo records free test orders. Once a real rail can take money, a live store
 * must not keep offering it by accident: it stays only when the owner made it
 * the default (Settings → Payments), or while no real rail is configured yet so
 * a fresh store still has a working checkout. Disabling it always wins.
 *
 * `real` is the already-ordered list of configured, enabled real rails.
 */
export function withDemoPolicy(
  defaultMethod: PaymentMethod,
  real: PaymentMethod[],
  disabled: ReadonlySet<string>,
): PaymentMethod[] {
  if (disabled.has('demo')) return real;
  if (defaultMethod === 'demo') return ['demo', ...real];
  return real.length > 0 ? real : ['demo'];
}
