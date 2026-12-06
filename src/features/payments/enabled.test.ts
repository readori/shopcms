import { describe, expect, it } from 'vitest';
import { computeEnabledMethods, isMethodEnabled } from './enabled';
import type { StoreSettings } from '../settings/db';

const STRIPE = ['stripe_secret_key', 'stripe_webhook_secret'];
const PAYPAL = ['paypal_client_id', 'paypal_client_secret'];

const settings = (over: Partial<StoreSettings> = {}): StoreSettings =>
  ({
    configuredSecrets: [],
    lightningBackend: 'phoenixd',
    lnbitsUrl: null,
    phoenixdUrl: null,
    alipayMode: null,
    wechatpayMode: null,
    paymentProvider: 'stripe',
    disabledPaymentMethods: [],
    ...over,
  }) as unknown as StoreSettings;

describe('who may pay with what (checkout page, /pay, /api/checkout all ask this)', () => {
  it('a fresh store offers only demo, and demo is enabled', () => {
    const s = settings();
    expect(computeEnabledMethods(s, true, 'USD')).toEqual(['demo']);
    expect(isMethodEnabled('demo', s, true, 'USD')).toBe(true);
  });

  it('demo is refused once a real rail is live and demo is not the default', () => {
    const s = settings({ configuredSecrets: STRIPE });
    expect(isMethodEnabled('demo', s, true, 'USD')).toBe(false);
    expect(isMethodEnabled('stripe', s, true, 'USD')).toBe(true);
  });

  it('demo stays reachable when the owner made it the default', () => {
    const s = settings({ configuredSecrets: STRIPE, paymentProvider: 'demo' });
    expect(isMethodEnabled('demo', s, true, 'USD')).toBe(true);
  });

  it('a disabled demo is refused even on a fresh store', () => {
    const s = settings({ disabledPaymentMethods: ['demo'] });
    expect(isMethodEnabled('demo', s, true, 'USD')).toBe(false);
    expect(computeEnabledMethods(s, true, 'USD')).toEqual([]);
  });

  it('a configured but disabled rail is refused; its sibling is not', () => {
    const s = settings({ configuredSecrets: [...STRIPE, ...PAYPAL], disabledPaymentMethods: ['paypal'] });
    expect(isMethodEnabled('paypal', s, true, 'USD')).toBe(false);
    expect(isMethodEnabled('stripe', s, true, 'USD')).toBe(true);
  });

  it('an unconfigured rail and a missing settings overlay are refused', () => {
    expect(isMethodEnabled('paypal', settings({ configuredSecrets: STRIPE }), true, 'USD')).toBe(false);
    expect(isMethodEnabled('demo', undefined, true, 'USD')).toBe(false);
  });
});
