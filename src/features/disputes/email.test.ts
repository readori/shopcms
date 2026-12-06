import { describe, expect, it } from 'vitest';
import { disputeDashboardUrl, disputeOpenedEmail, humanizeDisputeReason } from './email';
import type { OrderDispute } from './db';

const dispute = (over: Partial<OrderDispute> = {}): OrderDispute =>
  ({
    id: 1,
    provider: 'stripe',
    provider_dispute_id: 'dp_1',
    order_id: 7,
    provider_payment_id: 'pi_123',
    status: 'open',
    reason: 'product_not_received',
    amount_cents: 4200,
    currency: 'usd',
    evidence_due_by: '2026-12-20T00:00:00.000Z',
    ...over,
  }) as OrderDispute;

describe('disputeDashboardUrl', () => {
  it('Stripe links the PaymentIntent in the dashboard', () => {
    expect(disputeDashboardUrl(dispute())).toBe('https://dashboard.stripe.com/payments/pi_123');
    expect(disputeDashboardUrl(dispute({ provider_payment_id: null }))).toBe('https://dashboard.stripe.com/disputes');
  });
  it('PayPal links the resolution center, sandbox-aware', () => {
    const d = dispute({ provider: 'paypal', provider_dispute_id: 'PP-D-1' });
    expect(disputeDashboardUrl(d)).toBe('https://www.paypal.com/resolutioncenter/view/PP-D-1');
    expect(disputeDashboardUrl(d, 'sandbox')).toBe('https://www.sandbox.paypal.com/resolutioncenter/view/PP-D-1');
    expect(disputeDashboardUrl(dispute({ provider: 'paypal', provider_dispute_id: 'reversal:C1' }))).toBe(
      'https://www.paypal.com/resolutioncenter',
    );
  });
});

describe('disputeOpenedEmail', () => {
  it('tells the owner what, how much, by when, and where to answer', () => {
    const m = disputeOpenedEmail({
      to: 'owner@example.com',
      dispute: dispute(),
      orderReference: 'ABC1234567',
      storeName: 'Shop',
      adminUrl: 'https://shop.example/admin/orders/ord_x',
      dashboardUrl: 'https://dashboard.stripe.com/payments/pi_123',
    });
    expect(m.to).toBe('owner@example.com');
    expect(m.subject).toContain('ABC1234567');
    expect(m.subject).toContain('$42.00');
    expect(m.text).toContain('Respond by: 2026-12-20');
    expect(m.text).toContain('https://dashboard.stripe.com/payments/pi_123');
    expect(m.html).toContain('Respond in Stripe');
    expect(m.idempotencyKey).toBe('dispute-opened/stripe/dp_1');
  });

  it('copes with an unmatched order and escapes provider-supplied text', () => {
    const m = disputeOpenedEmail({
      to: 'o@example.com',
      dispute: dispute({ reason: '<script>x</script>', order_id: null }),
      orderReference: null,
      storeName: 'Shop',
      adminUrl: null,
      dashboardUrl: null,
    });
    expect(m.text).toContain('an order we could not match yet');
    expect(m.html).not.toContain('<script>');
  });
});

describe('humanizeDisputeReason', () => {
  it('reads naturally', () => {
    expect(humanizeDisputeReason('MERCHANDISE_OR_SERVICE_NOT_RECEIVED')).toBe('Merchandise or service not received');
    expect(humanizeDisputeReason(null)).toBe('Not given');
  });
});
