import { describe, expect, it } from 'vitest';
import { stripeMethodParams } from './stripe';
import { parseStoreSettings } from '../settings/db';

describe('stripeMethodParams', () => {
  it('leaves method selection to the Stripe Dashboard when wallets are on (the default)', () => {
    expect(stripeMethodParams()).toEqual({});
    expect(stripeMethodParams({ rail: 'card', wallets: true })).toEqual({});
  });

  it('pins card and hides Link when wallets are off', () => {
    expect(stripeMethodParams({ rail: 'card', wallets: false })).toEqual({
      allowed_payment_method_types: ['card'],
      wallet_options: { link: { display: 'never' } },
    });
  });

  it('restricts a session to Alipay or WeChat Pay (WeChat needs client=web)', () => {
    expect(stripeMethodParams({ rail: 'alipay' })).toEqual({ allowed_payment_method_types: ['alipay'] });
    expect(stripeMethodParams({ rail: 'wechatpay' })).toEqual({
      allowed_payment_method_types: ['wechat_pay'],
      payment_method_options: { wechat_pay: { client: 'web' } },
    });
    // The wallets switch only concerns the card rail.
    expect(stripeMethodParams({ rail: 'alipay', wallets: false })).toEqual({ allowed_payment_method_types: ['alipay'] });
  });
});

describe('payment settings parsing', () => {
  const parse = (rows: Record<string, string> = {}) =>
    parseStoreSettings(Object.entries(rows).map(([key, value]) => ({ key, value })));

  it('defaults: wallets on, PayPal sandbox, China rails not chosen, H5 off', () => {
    const s = parse();
    expect(s.stripeWallets).toBe(true);
    expect(s.paypalMode).toBe('sandbox');
    expect(s.alipayMode).toBeNull();
    expect(s.wechatpayMode).toBeNull();
    expect(s.alipayEnv).toBe('sandbox');
    expect(s.wechatpayH5).toBe(false);
    expect(s.paymentProvider).toBe('stripe');
  });

  it('reads explicit values and rejects garbage', () => {
    const s = parse({
      stripe_wallets: '0',
      paypal_mode: 'live',
      alipay_mode: 'direct',
      alipay_env: 'live',
      wechatpay_mode: 'stripe',
      wechatpay_h5: '1',
      payment_provider: 'wechatpay',
    });
    expect(s).toMatchObject({
      stripeWallets: false,
      paypalMode: 'live',
      alipayMode: 'direct',
      alipayEnv: 'live',
      wechatpayMode: 'stripe',
      wechatpayH5: true,
      paymentProvider: 'wechatpay',
    });
    const junk = parse({ alipay_mode: 'bogus', payment_provider: 'bitcoin', paypal_mode: 'prod' });
    expect(junk.alipayMode).toBeNull();
    expect(junk.paymentProvider).toBe('stripe');
    expect(junk.paypalMode).toBe('sandbox');
  });

  it('encrypted rows surface as configured secret names only', () => {
    expect(parse({ 'enc:paypal_client_id': 'ciphertext' }).configuredSecrets).toEqual(['paypal_client_id']);
  });
});
