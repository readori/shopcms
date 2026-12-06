import { PAYPAL_BASES, type PayPalMode, type PayPalOrder } from './api';
import type { PayPalDispute } from '../../disputes/normalize';

export interface PayPalCaptureDetail {
  id?: string;
  status?: string;
  supplementary_data?: { related_ids?: { order_id?: string } };
}

/**
 * PayPal REST client on plain `fetch` (no SDK): OAuth client-credentials token,
 * create / get / capture an order, refund a capture, verify a webhook signature.
 * Credentials come in as arguments, so it is testable with a stubbed `fetch`.
 */
export interface PayPalConfig {
  clientId: string;
  clientSecret: string;
  mode: PayPalMode;
}

const TIMEOUT_MS = 10_000;

export class PayPalHttpError extends Error {
  constructor(
    readonly status: number,
    readonly issue: string | null,
    message: string,
  ) {
    super(message);
  }
}

// Access tokens live ~9 hours; reuse within an isolate instead of one OAuth call
// per request. Keyed by mode + client id; the admin "test connection" bypasses it.
const tokenCache = new Map<string, { token: string; expiresAt: number }>();

export function createPayPalClient(cfg: PayPalConfig, fetchImpl: typeof fetch = fetch) {
  const base = PAYPAL_BASES[cfg.mode];

  async function accessToken(fresh = false): Promise<string> {
    const cacheKey = `${cfg.mode}|${cfg.clientId}`;
    const hit = tokenCache.get(cacheKey);
    if (!fresh && hit && hit.expiresAt > Date.now() + 60_000) return hit.token;
    const res = await fetchImpl(`${base}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${btoa(`${cfg.clientId}:${cfg.clientSecret}`)}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: 'grant_type=client_credentials',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new PayPalHttpError(res.status, null, `PayPal authentication failed (${res.status})`);
    }
    const j = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!j.access_token) throw new PayPalHttpError(res.status, null, 'PayPal returned no access token');
    tokenCache.set(cacheKey, {
      token: j.access_token,
      expiresAt: Date.now() + (j.expires_in ?? 300) * 1000,
    });
    return j.access_token;
  }

  async function call<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: string,
    requestId?: string,
    extraHeaders: Record<string, string> = {},
  ): Promise<T> {
    const token = await accessToken();
    const res = await fetchImpl(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        // Idempotency: a retried create/capture/refund returns the original result.
        ...(requestId ? { 'PayPal-Request-Id': requestId } : {}),
        ...extraHeaders,
      },
      ...(body !== undefined ? { body } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      const issue =
        (json as { details?: Array<{ issue?: string }> } | null)?.details?.[0]?.issue ?? null;
      throw new PayPalHttpError(res.status, issue, `PayPal request failed (${res.status}${issue ? ` ${issue}` : ''})`);
    }
    return json as T;
  }

  return {
    /** Fetch a fresh token — the harmless authenticated call behind "Test connection". */
    async testAuth(): Promise<void> {
      await accessToken(true);
    },

    createOrder(body: Record<string, unknown>, requestId: string): Promise<PayPalOrder> {
      return call<PayPalOrder>('POST', '/v2/checkout/orders', JSON.stringify(body), requestId);
    },

    getOrder(orderId: string): Promise<PayPalOrder> {
      return call<PayPalOrder>('GET', `/v2/checkout/orders/${encodeURIComponent(orderId)}`);
    },

    /** Capture an APPROVED order. An already-captured order is returned via a re-read. */
    async captureOrder(orderId: string, requestId: string): Promise<PayPalOrder> {
      try {
        return await call<PayPalOrder>(
          'POST',
          `/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`,
          '{}',
          requestId,
          // The full order (payer, capture) instead of the minimal reply.
          { Prefer: 'return=representation' },
        );
      } catch (err) {
        if (err instanceof PayPalHttpError && err.issue === 'ORDER_ALREADY_CAPTURED') {
          return call<PayPalOrder>('GET', `/v2/checkout/orders/${encodeURIComponent(orderId)}`);
        }
        throw err;
      }
    },

    /** A capture (for the order id it belongs to: `supplementary_data.related_ids`). */
    getCapture(captureId: string): Promise<PayPalCaptureDetail> {
      return call<PayPalCaptureDetail>('GET', `/v2/payments/captures/${encodeURIComponent(captureId)}`);
    },

    /** The authoritative state of a dispute — a webhook body is only a nudge. */
    getDispute(disputeId: string): Promise<PayPalDispute> {
      return call<PayPalDispute>('GET', `/v1/customer/disputes/${encodeURIComponent(disputeId)}`);
    },

    /** Full refund of a capture (no amount in the body = refund everything captured). */
    async refundCapture(captureId: string, requestId: string): Promise<void> {
      const r = await call<{ status?: string }>(
        'POST',
        `/v2/payments/captures/${encodeURIComponent(captureId)}/refund`,
        '{}',
        requestId,
      );
      if (r.status !== 'COMPLETED' && r.status !== 'PENDING') {
        throw new Error(`PayPal refund was not accepted (${r.status ?? 'unknown'})`);
      }
    },

    /** `true` only for `verification_status: SUCCESS`. */
    async verifyWebhookSignature(verifyBody: string): Promise<boolean> {
      const r = await call<{ verification_status?: string }>(
        'POST',
        '/v1/notifications/verify-webhook-signature',
        verifyBody,
      );
      return r.verification_status === 'SUCCESS';
    },
  };
}

export type PayPalClient = ReturnType<typeof createPayPalClient>;
