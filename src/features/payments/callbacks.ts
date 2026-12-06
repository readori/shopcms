import type { PaymentProvider, WebhookResult } from './provider';
import { ALL_METHODS, type PaymentMethod, type RailModes } from './methods';

/**
 * The decision logic of `POST /api/webhook/<method>`, kept free of runtime
 * bindings so it can be tested with stubbed providers. The route is a thin shell
 * that loads settings and supplies `getProvider` / `record`.
 */

/** Provider callbacks are a few hundred bytes to a few KiB; anything near this is hostile. */
export const MAX_CALLBACK_BODY_BYTES = 64 * 1024;

// Redirect-style rails answer a callback in the shape their provider expects, and
// never explain a rejection: a forged request learns nothing about which check failed.
export const CALLBACK_RAIL_SET: ReadonlySet<PaymentMethod> = new Set(['paypal', 'alipay', 'wechatpay']);

/** How much of a refused body is read and thrown away before the stream is cancelled. */
const DRAIN_LIMIT_BYTES = 1024 * 1024;

/**
 * Throw away (a bounded amount of) a body we are refusing, then cancel the rest.
 * Cancelling an untouched stream straight away leaves the local dev proxy (workerd)
 * with a half-read POST, which flakes into bare 500s or kills `wrangler dev`; reading
 * a little first keeps the connection tidy without letting an attacker make us read it all.
 */
async function discardBody(
  reader: ReadableStreamDefaultReader<Uint8Array> | undefined,
  already = 0,
): Promise<void> {
  if (!reader) return;
  let seen = already;
  try {
    while (seen < DRAIN_LIMIT_BYTES) {
      const { done, value } = await reader.read();
      if (done) return;
      seen += value.byteLength;
    }
  } catch {
    // The peer went away; nothing left to drain.
  }
  await reader.cancel().catch(() => {});
}

/**
 * Read the request body as text, refusing more than `max` bytes. Returns null when
 * it is too large — after discarding/cancelling the stream (see `discardBody`).
 */
export async function readBodyCapped(
  request: Request,
  max = MAX_CALLBACK_BODY_BYTES,
): Promise<string | null> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) {
    await discardBody(request.body?.getReader());
    return null;
  }
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await discardBody(reader, total);
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

export function callbackSuccess(method: PaymentMethod): Response {
  // Alipay requires the literal text `success`; WeChat Pay a JSON ack; PayPal any 2xx.
  if (method === 'alipay') return new Response('success', { status: 200 });
  if (method === 'wechatpay') {
    return new Response(JSON.stringify({ code: 'SUCCESS', message: 'OK' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  return new Response('ok', { status: 200 });
}

export function callbackFailure(method: PaymentMethod, status: number): Response {
  if (method === 'wechatpay') {
    return new Response(JSON.stringify({ code: 'FAIL', message: 'FAIL' }), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }
  return new Response('fail', { status });
}

export interface CallbackInput {
  method: string;
  request: Request;
  /** `isMethodAvailable(method, settings)`. */
  available: boolean;
  modes: RailModes;
  getProvider: (method: PaymentMethod) => Promise<PaymentProvider>;
  /** Persist a verified result (recordPaidWebhookOrder bound to origin + settings). */
  record: (result: WebhookResult, method: PaymentMethod) => Promise<void>;
}

/** Whether this path should answer at all (else a bare 404). */
export function acceptsCallbacks(
  method: string,
  available: boolean,
  modes: RailModes,
): method is PaymentMethod {
  if (!(ALL_METHODS as string[]).includes(method) || !available) return false;
  // Alipay / WeChat Pay through Stripe are settled by the Stripe webhook, not here.
  if (method === 'alipay' && modes.alipayMode !== 'direct') return false;
  if (method === 'wechatpay' && modes.wechatpayMode !== 'direct') return false;
  return true;
}

export async function handleProviderWebhook(input: CallbackInput): Promise<Response> {
  // Read the body first, even for a request about to be refused (see readBodyCapped).
  const payload = await readBodyCapped(input.request);
  if (payload === null) return new Response('Payload too large', { status: 413 });
  if (!acceptsCallbacks(input.method, input.available, input.modes)) {
    return new Response('Unknown or unconfigured payment method', { status: 404 });
  }
  const method = input.method;
  const callbackRail = CALLBACK_RAIL_SET.has(method);

  let result: WebhookResult;
  try {
    const provider = await input.getProvider(method);
    result = await provider.verifyWebhook(payload, input.request.headers);
  } catch (err) {
    if (callbackRail) {
      // Never echo the reason, and never log the payload (it carries buyer data).
      console.error(JSON.stringify({ event: 'webhook_rejected', rail: method }));
      return callbackFailure(method, 401);
    }
    return new Response(`Webhook verification failed: ${(err as Error).message}`, { status: 400 });
  }

  if (!callbackRail) {
    try {
      await input.record(result, method);
    } catch (err) {
      // Refund/dispute persistence failed after a verified event: 5xx so the
      // provider retries (every write is idempotent). Anything that WAS persisted
      // but could not be correlated is acked below, never retried forever.
      console.error(
        JSON.stringify({ event: 'webhook_record_failed', rail: method, type: result.type, message: (err as Error).message }),
      );
      return new Response('Webhook processing failed', { status: 500 });
    }
    return new Response('ok', { status: 200 });
  }

  // Authentic, but the provider says it was paid and our confirming query could not
  // agree (or failed): answering success would make it stop retrying and the paid
  // order could be lost. Non-2xx keeps the retry schedule running.
  if (result.retry) {
    console.error(JSON.stringify({ event: 'webhook_retry_requested', rail: method, type: result.type }));
    return callbackFailure(method, 500);
  }
  if (result.type.endsWith('.mismatch')) {
    // Acknowledged (retrying cannot fix a wrong amount) but loud, for alerting.
    console.error(JSON.stringify({ event: 'webhook_amount_mismatch', rail: method }));
  }
  try {
    // Includes refund and dispute events (result.refundSync / result.disputeSync):
    // persisted first, correlated after; an unmatched dispute is kept and acked.
    await input.record(result, method);
  } catch (err) {
    // Settlement failed AFTER a verified notification: answer non-2xx so the
    // provider retries (recording is idempotent, so a retry is safe).
    console.error(
      JSON.stringify({ event: 'webhook_settle_failed', rail: method, message: (err as Error).message }),
    );
    return callbackFailure(method, 500);
  }
  return callbackSuccess(method);
}
