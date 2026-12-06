import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_CALLBACK_BODY_BYTES,
  acceptsCallbacks,
  handleProviderWebhook,
  readBodyCapped,
} from './callbacks';
import type { PaymentProvider, WebhookResult } from './provider';
import type { PaymentMethod, RailModes } from './methods';

// The logic behind POST /api/webhook/<method>, driven the way the route drives it:
// a real Request, stubbed providers, a recording `record`. (The route file itself only
// loads settings and wires these in, and importing it would pull in cloudflare:workers.)

const DIRECT: RailModes = { alipayMode: 'direct', wechatpayMode: 'direct' };
const STRIPE_MODE: RailModes = { alipayMode: 'stripe', wechatpayMode: 'stripe' };

const post = (body: string | ReadableStream<Uint8Array> = 'x=1', headers: Record<string, string> = {}) =>
  new Request('https://shop.example/api/webhook/x', {
    method: 'POST',
    body,
    headers,
    // @ts-expect-error duplex is required by undici for stream bodies
    duplex: 'half',
  });

function harness(
  verify: (payload: string, headers: Headers) => Promise<WebhookResult>,
  over: Partial<Parameters<typeof handleProviderWebhook>[0]> = {},
) {
  const recorded: WebhookResult[] = [];
  const getProvider = vi.fn(async () => ({ verifyWebhook: verify }) as unknown as PaymentProvider);
  const input = (method: string, request: Request) => ({
    method,
    request,
    available: true,
    modes: DIRECT,
    getProvider,
    record: async (r: WebhookResult) => void recorded.push(r),
    ...over,
  });
  return { recorded, getProvider, run: (m: string, req = post()) => handleProviderWebhook(input(m, req)) };
}

const paid = (type: string): WebhookResult => ({ type, order: { providerSessionId: 'o' } as never });

let errors: string[];
beforeEach(() => {
  errors = [];
  vi.spyOn(console, 'error').mockImplementation((m: unknown) => void errors.push(String(m)));
});
afterEach(() => vi.restoreAllMocks());

describe('acknowledge vs fail (B1)', () => {
  it.each([
    ['alipay', 'success', undefined],
    ['wechatpay', '"code":"SUCCESS"', undefined],
    ['paypal', 'ok', undefined],
  ])('%s: a settled order is acknowledged in the provider\'s own format', async (method, text) => {
    const h = harness(async () => paid(`${method}.paid`));
    const res = await h.run(method);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(text);
    expect(h.recorded).toHaveLength(1);
  });

  it.each([['alipay'], ['wechatpay'], ['paypal']])(
    '%s: an authentic notify the query did not confirm answers non-success so the provider retries',
    async (method) => {
      const h = harness(async () => ({ type: `${method}.unpaid`, retry: true }));
      const res = await h.run(method);
      expect(res.status).toBe(500);
      expect(await res.text()).not.toBe('success');
      expect(h.recorded).toHaveLength(0);
    },
  );

  it('the failure bodies are what each provider reads as "retry"', async () => {
    const h = harness(async () => ({ type: 'x', retry: true }));
    expect(await (await h.run('alipay')).text()).toBe('fail');
    const wx = await h.run('wechatpay');
    expect(await wx.json()).toEqual({ code: 'FAIL', message: 'FAIL' });
  });

  it.each([['alipay'], ['wechatpay'], ['paypal']])(
    '%s: mismatch, unknown order and ignored/non-final events are acknowledged',
    async (method) => {
      for (const type of ['mismatch', 'unknown', 'ignored']) {
        const h = harness(async () => ({ type: `${method}.${type}` }));
        expect((await h.run(method)).status).toBe(200);
      }
    },
  );

  it('a mismatch is logged for alerting', async () => {
    const h = harness(async () => ({ type: 'alipay.mismatch' }));
    await h.run('alipay');
    expect(errors.some((e) => e.includes('webhook_amount_mismatch'))).toBe(true);
  });

  it('a settlement failure after verification is a 500 (provider retries), never an ack', async () => {
    const h = harness(async () => paid('alipay.paid'), {
      record: async () => {
        throw new Error('db down');
      },
    });
    const res = await h.run('alipay');
    expect(res.status).toBe(500);
    expect(await res.text()).toBe('fail');
  });
});

describe('forged callbacks (401, no detail)', () => {
  it.each([
    ['alipay', 'fail'],
    ['paypal', 'fail'],
  ])('%s: a bad signature is 401 and the body never explains why', async (method, text) => {
    const h = harness(async () => {
      throw new Error('Alipay signature is not valid. secret detail');
    });
    const res = await h.run(method);
    expect(res.status).toBe(401);
    const body = await res.text();
    expect(body).toBe(text);
    expect(body).not.toMatch(/signature|secret|detail/i);
    expect(h.recorded).toHaveLength(0);
  });

  it('wechatpay: 401 with the FAIL JSON', async () => {
    const h = harness(async () => {
      throw new Error('boom');
    });
    const res = await h.run('wechatpay');
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ code: 'FAIL', message: 'FAIL' });
  });

  it('logs only the event and rail, never the payload', async () => {
    const h = harness(async () => {
      throw new Error('x');
    });
    await h.run('alipay', post('buyer_email=a@b.c&sign=zzz'));
    expect(errors.join('\n')).toContain('webhook_rejected');
    expect(errors.join('\n')).not.toContain('a@b.c');
  });
});

describe('which paths answer at all (404)', () => {
  it('Alipay and WeChat Pay in Stripe mode are not served here (Stripe settles them)', async () => {
    for (const method of ['alipay', 'wechatpay']) {
      const h = harness(async () => paid('x'), { modes: STRIPE_MODE });
      const res = await h.run(method);
      expect(res.status).toBe(404);
      expect(h.getProvider).not.toHaveBeenCalled();
    }
  });

  it('unknown methods, demo and unconfigured rails are 404 without touching a provider', async () => {
    for (const method of ['nope', 'demo', '']) {
      const h = harness(async () => paid('x'));
      expect((await h.run(method)).status).toBe(404);
      expect(h.getProvider).not.toHaveBeenCalled();
    }
    const h = harness(async () => paid('x'), { available: false });
    expect((await h.run('paypal')).status).toBe(404);
  });

  it('acceptsCallbacks mirrors that', () => {
    expect(acceptsCallbacks('alipay', true, DIRECT)).toBe(true);
    expect(acceptsCallbacks('alipay', true, STRIPE_MODE)).toBe(false);
    expect(acceptsCallbacks('paypal', true, STRIPE_MODE)).toBe(true);
    expect(acceptsCallbacks('stripe', true, STRIPE_MODE)).toBe(true);
    expect(acceptsCallbacks('demo', true, DIRECT)).toBe(false);
  });
});

describe('body cap (413)', () => {
  const big = 'a'.repeat(MAX_CALLBACK_BODY_BYTES + 1);

  it('refuses an oversized body declared by content-length, without calling a provider', async () => {
    const h = harness(async () => paid('x'));
    const res = await h.run('alipay', post(big, { 'content-length': String(big.length) }));
    expect(res.status).toBe(413);
    expect(h.getProvider).not.toHaveBeenCalled();
  });

  it('refuses a streamed body that outgrows the cap and cancels the stream', async () => {
    let cancelled = false;
    const chunk = new TextEncoder().encode('a'.repeat(16 * 1024));
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        c.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const h = harness(async () => paid('x'));
    const res = await h.run('paypal', post(stream));
    expect(res.status).toBe(413);
    expect(cancelled).toBe(true);
  });

  it('accepts a body just under the cap, and reads it exactly', async () => {
    const ok = 'b'.repeat(MAX_CALLBACK_BODY_BYTES);
    expect(await readBodyCapped(post(ok))).toBe(ok);
    expect(await readBodyCapped(post(ok + 'b'))).toBeNull();
  });

  it('413 beats 404: an oversized body to an unknown path is still drained and refused', async () => {
    const h = harness(async () => paid('x'));
    expect((await h.run('nope', post(big, { 'content-length': String(big.length) }))).status).toBe(413);
  });
});

describe('rails without a callback format keep their old behaviour', () => {
  it('Stripe: a bad signature is 400 with the reason (its webhook is already public knowledge)', async () => {
    const h = harness(async () => {
      throw new Error('No signatures found');
    });
    const res = await h.run('stripe' as PaymentMethod);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('No signatures found');
  });

  it('Stripe: a verified event is recorded and answered ok', async () => {
    const h = harness(async () => paid('checkout.session.completed'));
    const res = await h.run('stripe');
    expect(res.status).toBe(200);
    expect(h.recorded).toHaveLength(1);
  });
});

describe('refund and dispute events through the callback mapping', () => {
  const dispute = (type: string): WebhookResult => ({
    type,
    disputeSync: { provider: 'paypal', providerDisputeId: 'PP-D-1', eventId: 'WH-1' } as never,
  });
  const refundEv: WebhookResult = {
    type: 'PAYMENT.CAPTURE.REFUNDED',
    refundSync: { eventId: 'WH-2', providerPaymentId: 'CAP1', cumulativeRefundedCents: 100, currency: 'usd' },
  };

  it('PayPal: a verified dispute event is handed to record and acknowledged', async () => {
    const h = harness(async () => dispute('CUSTOMER.DISPUTE.CREATED'));
    const res = await h.run('paypal');
    expect(res.status).toBe(200);
    expect(h.recorded[0].disputeSync?.providerDisputeId).toBe('PP-D-1');
  });

  it('an unmatched dispute (record keeps it and resolves) is acknowledged, never retried', async () => {
    let kept = 0;
    const h = harness(async () => dispute('CUSTOMER.DISPUTE.UPDATED'), {
      record: async () => void kept++,
    });
    expect((await h.run('paypal')).status).toBe(200);
    expect(kept).toBe(1);
  });

  it.each(['paypal', 'stripe'])('%s: a persist failure answers 5xx so the provider retries', async (method) => {
    const h = harness(async () => dispute('x'), {
      record: async () => {
        throw new Error('D1 down');
      },
    });
    expect((await h.run(method)).status).toBe(500);
    expect(errors.join('\n')).not.toContain('PP-D-1');
  });

  it('PayPal: a refund event whose re-query is not settled answers non-success', async () => {
    const h = harness(async () => ({ type: 'paypal.refund.pending', retry: true }));
    expect((await h.run('paypal')).status).toBe(500);
    expect(h.recorded).toHaveLength(0);
  });

  it('PayPal: a refund currency mismatch is acked but logged loudly', async () => {
    const h = harness(async () => ({ type: 'paypal.refund.mismatch' }));
    expect((await h.run('paypal')).status).toBe(200);
    expect(errors.join('\n')).toContain('webhook_amount_mismatch');
  });

  it('PayPal: refund + persist ok is acked; forged signature is a bare 401', async () => {
    const ok = harness(async () => refundEv);
    expect((await ok.run('paypal')).status).toBe(200);
    expect(ok.recorded[0].refundSync?.cumulativeRefundedCents).toBe(100);
    const forged = harness(async () => {
      throw new Error('PayPal webhook signature is not valid.');
    });
    const res = await forged.run('paypal');
    expect(res.status).toBe(401);
    expect(await res.text()).toBe('fail');
    expect(forged.recorded).toHaveLength(0);
  });

  it('Stripe: a dispute event is recorded and acknowledged', async () => {
    const h = harness(async () => dispute('charge.dispute.created'));
    const res = await h.run('stripe');
    expect(res.status).toBe(200);
    expect(h.recorded).toHaveLength(1);
  });
});
