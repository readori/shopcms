import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getPaymentProvider, isMethodAvailable, ALL_METHODS, type PaymentMethod } from '../../../features/payments';
import { getStoreSettings } from '../../../features/settings/db';
import { recordPaidWebhookOrder } from '../../../features/orders/recordWebhook';
import { handleProviderWebhook } from '../../../features/payments/callbacks';

export const prerender = false;

// Per-provider webhook: POST /api/webhook/<method>. Lets multiple rails run at
// once — each posts to its OWN path, because a single endpoint can only verify
// one provider's signature. Point each provider's webhook config at its path
// (Stripe dashboard → /api/webhook/stripe, the Lightning mint → /api/webhook/lightning,
// PayPal → /api/webhook/paypal, Alipay's notify_url → /api/webhook/alipay,
// WeChat Pay's notify_url → /api/webhook/wechatpay). The decisions (body cap,
// 404 / 401 / retry-vs-ack mapping) live in features/payments/callbacks.ts.
export const POST: APIRoute = async ({ request, params }) => {
  const method = String(params.provider ?? '');
  const settings = await getStoreSettings(env.DB);
  const origin = new URL(request.url).origin;
  return handleProviderWebhook({
    method,
    request,
    available:
      (ALL_METHODS as string[]).includes(method) && isMethodAvailable(method as PaymentMethod, settings),
    modes: settings,
    getProvider: getPaymentProvider,
    record: (result, m) => recordPaidWebhookOrder(result, origin, m, settings),
  });
};
