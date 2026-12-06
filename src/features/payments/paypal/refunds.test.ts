import { describe, expect, it } from 'vitest';
import {
  captureAmountMinor,
  captureIdFromEvent,
  computePayPalRefundTotal,
  type PayPalOrder,
} from './api';

const order = (refunds: unknown[], captures: unknown[] = [{ id: 'CAP1', status: 'COMPLETED', amount: { currency_code: 'USD', value: '50.00' } }]) =>
  ({ id: 'O1', purchase_units: [{ payments: { captures, refunds } }] }) as unknown as PayPalOrder;
const refund = (value: string, status = 'COMPLETED', currency = 'USD') => ({
  id: `R-${value}-${status}`,
  status,
  amount: { currency_code: currency, value },
});

describe('computePayPalRefundTotal', () => {
  it('is zero with no refunds', () => {
    expect(computePayPalRefundTotal(order([]))).toEqual({ ok: true, cents: 0, currency: 'USD' });
  });

  it('counts one partial refund in minor units', () => {
    expect(computePayPalRefundTotal(order([refund('12.34')]))).toEqual({ ok: true, cents: 1234, currency: 'USD' });
  });

  it('sums several completed refunds into the cumulative total', () => {
    expect(computePayPalRefundTotal(order([refund('10.00'), refund('0.05'), refund('20.10')]))).toEqual({
      ok: true,
      cents: 3015,
      currency: 'USD',
    });
  });

  it('ignores PENDING, FAILED and CANCELLED refunds', () => {
    const total = computePayPalRefundTotal(
      order([refund('10.00'), refund('30.00', 'PENDING'), refund('5.00', 'FAILED'), refund('7.00', 'CANCELLED')]),
    );
    expect(total).toEqual({ ok: true, cents: 1000, currency: 'USD' });
  });

  it('sums across purchase units', () => {
    const o = {
      purchase_units: [
        { payments: { captures: [{ id: 'C', status: 'COMPLETED', amount: { currency_code: 'USD', value: '9.00' } }], refunds: [refund('1.00')] } },
        { payments: { refunds: [refund('2.50')] } },
      ],
    } as unknown as PayPalOrder;
    expect(computePayPalRefundTotal(o)).toMatchObject({ ok: true, cents: 350 });
  });

  it('refuses a refund in a different currency than the capture', () => {
    expect(computePayPalRefundTotal(order([refund('10.00', 'COMPLETED', 'EUR')]))).toEqual({
      ok: false,
      reason: 'currency_mismatch',
    });
    expect(computePayPalRefundTotal(order([refund('1.00'), refund('1.00', 'COMPLETED', 'GBP')]))).toEqual({
      ok: false,
      reason: 'currency_mismatch',
    });
  });

  it('refuses an amount it cannot read exactly instead of rounding', () => {
    expect(computePayPalRefundTotal(order([refund('1.005')]))).toEqual({ ok: false, reason: 'bad_amount' });
    expect(computePayPalRefundTotal(order([{ status: 'COMPLETED' }]))).toEqual({ ok: false, reason: 'bad_amount' });
  });

  it('handles zero-decimal currencies', () => {
    const o = order(
      [refund('500', 'COMPLETED', 'JPY')],
      [{ id: 'C', status: 'COMPLETED', amount: { currency_code: 'JPY', value: '1000' } }],
    );
    expect(computePayPalRefundTotal(o)).toEqual({ ok: true, cents: 500, currency: 'JPY' });
  });
});

describe('captureIdFromEvent', () => {
  const ev = (href: string | undefined) => ({
    resource: { id: 'R1', links: [{ rel: 'self', href: 'https://api.paypal.com/v2/payments/refunds/R1' }, ...(href ? [{ rel: 'up', href }] : [])] },
  });
  it('reads the capture id from the up link', () => {
    expect(captureIdFromEvent(ev('https://api.sandbox.paypal.com/v2/payments/captures/3A123456AB789'))).toBe('3A123456AB789');
  });
  it('is null without an up link or with a different target', () => {
    expect(captureIdFromEvent(ev(undefined))).toBeNull();
    expect(captureIdFromEvent(ev('https://api.paypal.com/v2/checkout/orders/ABC'))).toBeNull();
  });
});

describe('captureAmountMinor', () => {
  it('returns the capture amount regardless of status (a reversal leaves it as captured)', () => {
    const o = order([], [{ id: 'CAP1', status: 'REFUNDED', amount: { currency_code: 'USD', value: '19.99' } }]);
    expect(captureAmountMinor(o, 'CAP1')).toEqual({ cents: 1999, currency: 'USD' });
    expect(captureAmountMinor(o, 'NOPE')).toBeNull();
  });
});
