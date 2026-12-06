import { describe, expect, it } from 'vitest';
import {
  paypalDisputeInput,
  paypalDisputeStatus,
  paypalReversalDisputeInput,
  stripeDisputeInput,
  stripeDisputeStatus,
} from './normalize';

const stripeEvent = (type: string, over: Record<string, unknown> = {}, created = 1_700_000_000) => ({
  id: `evt_${type}`,
  type,
  created,
  data: {
    object: {
      id: 'dp_1',
      amount: 4200,
      currency: 'USD',
      charge: 'ch_1',
      payment_intent: 'pi_1',
      reason: 'fraudulent',
      status: 'needs_response',
      evidence_details: { due_by: 1_700_500_000 },
      ...over,
    },
  },
});

describe('stripe dispute normalisation', () => {
  it('maps a created event to an open dispute with evidence deadline and lowercase currency', () => {
    const i = stripeDisputeInput(stripeEvent('charge.dispute.created'))!;
    expect(i).toMatchObject({
      provider: 'stripe',
      providerDisputeId: 'dp_1',
      eventId: 'evt_charge.dispute.created',
      eventAt: 1_700_000_000,
      status: 'open',
      reason: 'fraudulent',
      amountCents: 4200,
      currency: 'usd',
      providerPaymentId: 'pi_1',
      providerChargeId: 'ch_1',
      fundsWithdrawn: null,
    });
    expect(i.evidenceDueBy).toBe(new Date(1_700_500_000 * 1000).toISOString());
  });

  it.each([
    ['won', 'won'],
    ['lost', 'lost'],
    ['warning_closed', 'closed'],
    ['warning_needs_response', 'open'],
    ['under_review', 'open'],
    [undefined, 'open'],
  ])('status %s -> %s', (raw, want) => {
    expect(stripeDisputeStatus(raw as string | undefined)).toBe(want);
  });

  it('flags money movement only on the funds events', () => {
    expect(stripeDisputeInput(stripeEvent('charge.dispute.funds_withdrawn'))!.fundsWithdrawn).toBe(true);
    expect(stripeDisputeInput(stripeEvent('charge.dispute.funds_reinstated'))!.fundsWithdrawn).toBe(false);
    expect(stripeDisputeInput(stripeEvent('charge.dispute.closed', { status: 'lost' }))!).toMatchObject({
      status: 'lost',
      fundsWithdrawn: null,
    });
  });

  it('accepts expanded payment_intent objects and a missing one', () => {
    expect(
      stripeDisputeInput(stripeEvent('charge.dispute.updated', { payment_intent: { id: 'pi_x' } }))!
        .providerPaymentId,
    ).toBe('pi_x');
    expect(
      stripeDisputeInput(stripeEvent('charge.dispute.updated', { payment_intent: null }))!.providerPaymentId,
    ).toBeNull();
  });

  it('ignores other event types and objects without an id', () => {
    expect(stripeDisputeInput(stripeEvent('charge.refunded'))).toBeNull();
    expect(stripeDisputeInput(stripeEvent('charge.dispute.created', { id: undefined }))).toBeNull();
  });
});

const ppDispute = (over: Record<string, unknown> = {}) => ({
  dispute_id: 'PP-D-1',
  status: 'WAITING_FOR_SELLER_RESPONSE',
  reason: 'MERCHANDISE_OR_SERVICE_NOT_RECEIVED',
  create_time: '2026-12-01T10:00:00.000Z',
  update_time: '2026-12-02T10:00:00.000Z',
  dispute_amount: { currency_code: 'USD', value: '19.99' },
  seller_response_due_date: '2026-12-20T10:00:00.000Z',
  disputed_transactions: [{ seller_transaction_id: 'CAP1' }],
  ...over,
});

describe('paypal dispute normalisation (re-queried dispute)', () => {
  it('takes amount in minor units, the capture id and the due date from the dispute', () => {
    const i = paypalDisputeInput(ppDispute(), { id: 'WH-1', event_type: 'CUSTOMER.DISPUTE.CREATED' })!;
    expect(i).toMatchObject({
      provider: 'paypal',
      providerDisputeId: 'PP-D-1',
      eventId: 'WH-1',
      status: 'open',
      reason: 'MERCHANDISE_OR_SERVICE_NOT_RECEIVED',
      amountCents: 1999,
      currency: 'usd',
      providerPaymentId: 'CAP1',
      evidenceDueBy: '2026-12-20T10:00:00.000Z',
      fundsWithdrawn: null,
      eventAt: Math.floor(Date.parse('2026-12-02T10:00:00.000Z') / 1000),
    });
  });

  it.each([
    ['RESOLVED_SELLER_FAVOUR', 'won'],
    ['RESOLVED_BUYER_FAVOUR', 'lost'],
    ['CANCELED_BY_BUYER', 'closed'],
    [undefined, 'closed'],
  ])('RESOLVED with outcome %s -> %s', (outcome_code, want) => {
    const d = ppDispute({ status: 'RESOLVED', dispute_outcome: { outcome_code } });
    expect(paypalDisputeStatus(d)).toBe(want);
  });

  it('a buyer-favour resolution marks the funds as taken back; other statuses say nothing', () => {
    const lost = paypalDisputeInput(
      ppDispute({ status: 'RESOLVED', dispute_outcome: { outcome_code: 'RESOLVED_BUYER_FAVOUR' } }),
      { id: 'WH-2', event_type: 'CUSTOMER.DISPUTE.RESOLVED' },
    )!;
    expect(lost).toMatchObject({ status: 'lost', fundsWithdrawn: true });
  });

  it('falls back to the event time and a synthesized event id', () => {
    const i = paypalDisputeInput(ppDispute({ update_time: undefined }), {
      event_type: 'CUSTOMER.DISPUTE.UPDATED',
      create_time: '2026-12-03T00:00:00Z',
    })!;
    expect(i.eventId).toBe('CUSTOMER.DISPUTE.UPDATED:PP-D-1');
    expect(i.eventAt).toBe(Math.floor(Date.parse('2026-12-03T00:00:00Z') / 1000));
  });

  it('refuses a payload without a dispute id and does not guess an unparseable amount', () => {
    expect(paypalDisputeInput(ppDispute({ dispute_id: undefined }), {})).toBeNull();
    expect(
      paypalDisputeInput(ppDispute({ dispute_amount: { currency_code: 'USD', value: 'abc' } }), {})!
        .amountCents,
    ).toBeNull();
  });
});

describe('paypal capture reversal', () => {
  it('is a synthetic lost dispute keyed by the capture, with funds withdrawn', () => {
    const i = paypalReversalDisputeInput({
      eventId: 'WH-9',
      eventAt: 1_700_000_000,
      captureId: 'CAP1',
      amountCents: 1999,
      currency: 'USD',
    });
    expect(i).toMatchObject({
      providerDisputeId: 'reversal:CAP1',
      status: 'lost',
      fundsWithdrawn: true,
      amountCents: 1999,
      currency: 'usd',
      providerPaymentId: 'CAP1',
    });
  });
});
