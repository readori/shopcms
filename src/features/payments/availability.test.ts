import { describe, expect, it } from 'vitest';
import { methodAvailability } from './availability';
import { collectsShippingInApp, hostedByStripe, isPaymentMethod } from './methods';

import type { ChinaRailMode } from './methods';
interface TestSettings {
  configuredSecrets: string[];
  lightningBackend: 'phoenixd' | 'lnbits';
  lnbitsUrl: string | null;
  phoenixdUrl: string | null;
  alipayMode: ChinaRailMode | null;
  wechatpayMode: ChinaRailMode | null;
}
const base: TestSettings = {
  configuredSecrets: [],
  lightningBackend: 'phoenixd',
  lnbitsUrl: null,
  phoenixdUrl: null,
  alipayMode: 'stripe',
  wechatpayMode: 'stripe',
};
const withSecrets = (names: string[], over: Partial<TestSettings> = {}): TestSettings => ({
  ...base,
  ...over,
  configuredSecrets: names,
});
const STRIPE = ['stripe_secret_key', 'stripe_webhook_secret'];
const WECHAT = [
  'wechat_mchid',
  'wechat_appid',
  'wechat_serial_no',
  'wechat_private_key',
  'wechat_apiv3_key',
  'wechat_platform_public_key',
  'wechat_platform_public_key_id',
];

describe('methodAvailability', () => {
  it('demo is always available; real rails need their credentials and the vault', () => {
    expect(methodAvailability('demo', base, false, 'USD').available).toBe(true);
    expect(methodAvailability('stripe', base, true, 'USD').available).toBe(false);
    expect(methodAvailability('stripe', withSecrets(STRIPE), true, 'USD').available).toBe(true);
    expect(methodAvailability('stripe', withSecrets(STRIPE), false, 'USD').available).toBe(false);
  });

  it('PayPal needs client id + secret and a supported currency (webhook id is optional)', () => {
    const creds = ['paypal_client_id', 'paypal_client_secret'];
    expect(methodAvailability('paypal', withSecrets(['paypal_client_id']), true, 'USD')).toMatchObject({
      available: false,
      reason: expect.stringContaining('client secret'),
    });
    expect(methodAvailability('paypal', withSecrets(creds), true, 'USD').available).toBe(true);
    expect(methodAvailability('paypal', withSecrets(creds), true, 'RUB')).toMatchObject({
      available: false,
      reason: expect.stringContaining('does not support RUB'),
    });
  });

  it('Alipay via Stripe follows Stripe credentials and Stripe currencies', () => {
    expect(methodAvailability('alipay', withSecrets(STRIPE), true, 'USD').available).toBe(true);
    expect(methodAvailability('alipay', withSecrets(STRIPE), true, 'BRL').available).toBe(false);
    expect(methodAvailability('alipay', base, true, 'USD').available).toBe(false);
  });

  it('Alipay direct requires CNY and its three credentials', () => {
    const direct = ['alipay_app_id', 'alipay_private_key', 'alipay_public_key'];
    const s = withSecrets(direct, { alipayMode: 'direct' });
    expect(methodAvailability('alipay', s, true, 'CNY').available).toBe(true);
    expect(methodAvailability('alipay', s, true, 'cny').available).toBe(true);
    expect(methodAvailability('alipay', s, true, 'USD')).toMatchObject({
      available: false,
      reason: expect.stringContaining('requires a CNY store'),
    });
    expect(
      methodAvailability('alipay', withSecrets(direct.slice(0, 2), { alipayMode: 'direct' }), true, 'CNY')
        .reason,
    ).toContain('Alipay public key');
  });

  it('WeChat Pay direct requires CNY and all seven credentials', () => {
    const s = withSecrets(WECHAT, { wechatpayMode: 'direct' });
    expect(methodAvailability('wechatpay', s, true, 'CNY').available).toBe(true);
    expect(methodAvailability('wechatpay', s, true, 'USD').reason).toContain('requires a CNY store');
    expect(
      methodAvailability('wechatpay', withSecrets(WECHAT.slice(1), { wechatpayMode: 'direct' }), true, 'CNY')
        .available,
    ).toBe(false);
    // Stripe mode ignores the direct credentials entirely.
    expect(methodAvailability('wechatpay', withSecrets(STRIPE), true, 'USD').available).toBe(true);
  });

  it('Alipay and WeChat Pay stay off until the owner picks a mode, even with Stripe keys', () => {
    const s = withSecrets(STRIPE, { alipayMode: null, wechatpayMode: null });
    expect(methodAvailability('alipay', s, true, 'USD').available).toBe(false);
    expect(methodAvailability('wechatpay', s, true, 'CNY').available).toBe(false);
  });

  it('keeps the existing Lightning and OpenNode rules', () => {
    expect(methodAvailability('opennode', withSecrets(['opennode_api_key']), true, 'USD').available).toBe(true);
    expect(
      methodAvailability('lightning', withSecrets(['phoenixd_password'], { phoenixdUrl: 'https://ln.example' }), true, 'USD')
        .available,
    ).toBe(true);
    expect(
      methodAvailability('lightning', withSecrets([], { lightningBackend: 'lnbits', lnbitsUrl: 'https://x' }), true, 'USD')
        .available,
    ).toBe(false);
  });
});

describe('method helpers', () => {
  it('validates method names', () => {
    for (const m of ['stripe', 'paypal', 'alipay', 'wechatpay', 'lightning', 'opennode', 'demo']) {
      expect(isPaymentMethod(m)).toBe(true);
    }
    expect(isPaymentMethod('bitcoin')).toBe(false);
  });
  it('hosted-by-Stripe and in-app shipping follow the rail mode', () => {
    const stripeModes = { alipayMode: 'stripe', wechatpayMode: 'stripe' } as const;
    const direct = { alipayMode: 'direct', wechatpayMode: 'direct' } as const;
    expect(hostedByStripe('alipay', { alipayMode: null, wechatpayMode: null })).toBe(false);
    expect(hostedByStripe('stripe', direct)).toBe(true);
    expect(hostedByStripe('alipay', stripeModes)).toBe(true);
    expect(hostedByStripe('alipay', direct)).toBe(false);
    expect(hostedByStripe('wechatpay', direct)).toBe(false);
    expect(collectsShippingInApp('paypal', stripeModes)).toBe(true);
    expect(collectsShippingInApp('wechatpay', stripeModes)).toBe(false);
    expect(collectsShippingInApp('wechatpay', direct)).toBe(true);
    expect(collectsShippingInApp('demo', stripeModes)).toBe(true);
  });
});
