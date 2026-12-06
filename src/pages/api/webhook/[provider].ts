import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import {
  getPaymentProvider,
  isMethodAvailable,
  ALL_METHODS,
  type PaymentMethod,
} from '../../../features/payments';
import { getStoreSettings } from '../../../features/settings/db';
import { recordPaidWebhookOrder } from '../../../features/orders/recordWebhook';

export const prerender = false;

// Rails that post to this route. Demo has no webhook.
const METHODS: PaymentMethod[] = ALL_METHODS;
// Redirect-style rails answer a callback in the shape their provider expects, and
// never explain a rejection: a forged request learns nothing about which check failed.
const CALLBACK_RAILS: PaymentMethod[] = ['paypal', 'alipay', 'wechatpay'];

// Per-provider webhook: POST /api/webhook/<method>. Lets multiple rails run at
// once — each posts to its OWN path, because a single endpoint can only verify
// one provider's signature. Point each provider's webhook config at its path
// (Stripe dashboard → /api/webhook/stripe, the Lightning mint → /api/webhook/lightning,
// PayPal → /api/webhook/paypal, Alipay's notify_url → /api/webhook/alipay,
// WeChat Pay's notify_url → /api/webhook/wechatpay).
export const POST: APIRoute = async ({ request, params }) => {
  const method = params.provider as PaymentMethod;
  // Read the body first, even for a request about to be refused: leaving a POST body
  // unread makes the local dev proxy flake into bare 500s after a few such requests.
  const payload = await request.text();
  const settings = await getStoreSettings(env.DB);
  if (!METHODS.includes(method) || !isMethodAvailable(method, settings)) {
    return new Response('Unknown or unconfigured payment method', { status: 404 });
  }
  // Alipay / WeChat Pay through Stripe are settled by the Stripe webhook, not here.
  if (
    (method === 'alipay' && settings.alipayMode !== 'direct') ||
    (method === 'wechatpay' && settings.wechatpayMode !== 'direct')
  ) {
    return new Response('Unknown or unconfigured payment method', { status: 404 });
  }
  const callbackRail = CALLBACK_RAILS.includes(method);

  const origin = new URL(request.url).origin;

  let result;
  try {
    const provider = await getPaymentProvider(method);
    result = await provider.verifyWebhook(payload, request.headers);
  } catch (err) {
    if (callbackRail) {
      // Never echo the reason, and never log the payload (it carries buyer data).
      console.error(JSON.stringify({ event: 'webhook_rejected', rail: method }));
      return callbackFailure(method, 401);
    }
    return new Response(`Webhook verification failed: ${(err as Error).message}`, { status: 400 });
  }

  if (callbackRail) {
    try {
      await recordPaidWebhookOrder(result, origin, method, settings);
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

  await recordPaidWebhookOrder(result, origin, method, settings);
  return new Response('ok', { status: 200 });
};

function callbackSuccess(method: PaymentMethod): Response {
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

function callbackFailure(method: PaymentMethod, status: number): Response {
  if (method === 'wechatpay') {
    return new Response(JSON.stringify({ code: 'FAIL', message: 'FAIL' }), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }
  return new Response('fail', { status });
}
