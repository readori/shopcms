import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getPaymentProvider, isMethodAvailable } from '../../../../features/payments';
import { getStoreSettings } from '../../../../features/settings/db';
import { getPendingByHash } from '../../../../features/payments/lightning/pending';
import { resolveAccessToken } from '../../../../features/orders/guestAccess';
import { recordPaidWebhookOrder } from '../../../../features/orders/recordWebhook';
import { getOrderByProviderSessionId } from '../../../../features/orders/db';
import { t } from '../../../../features/i18n/t';

export const prerender = false;

/**
 * PayPal sends the buyer here after they approve: `?token=<PayPal order id>`, plus
 * the `g` (guest access token) and `l` (language) we put in the return URL.
 *
 * Nothing in the query is trusted. The order id must be a pending PayPal row, the
 * guest token must resolve to THAT row's order, and the capture only counts when
 * `confirmPayment` (the same path the webhook uses) sees a COMPLETED capture for
 * the pending row's amount and currency. Reloading or double-clicking is safe:
 * capture is idempotent and recording is idempotent on the PayPal order id.
 */
export const GET: APIRoute = async ({ url }) => {
  const orderId = url.searchParams.get('token') ?? '';
  const guest = url.searchParams.get('g') ?? '';
  const prefix = url.searchParams.get('l') === 'zh' ? '/zh' : '';
  const bad = () => new Response('Not found', { status: 404 });

  const settings = await getStoreSettings(env.DB);
  if (!isMethodAvailable('paypal', settings)) return bad();
  if (!/^[A-Za-z0-9-]{8,64}$/.test(orderId)) return bad();

  const pending = await getPendingByHash(env.DB, orderId);
  if (!pending || pending.backend !== 'paypal') return bad();
  const access = await resolveAccessToken(env.DB, guest);
  if (!access || access.order_public_id !== pending.public_id) return bad();

  const orderPage = `${url.origin}${prefix}/order/${guest}`;
  const back = (error: string) =>
    new Response(null, {
      status: 303,
      headers: { location: `${url.origin}${prefix}/cart?error=${encodeURIComponent(error)}` },
    });
  const go = (to: string) => new Response(null, { status: 303, headers: { location: to } });

  // Already recorded (reload, or the webhook won the race): just show it.
  if (await getOrderByProviderSessionId(env.DB, orderId)) return go(orderPage);

  try {
    const provider = await getPaymentProvider('paypal');
    const result = await provider.confirmPayment!(orderId);
    if (!result.order) {
      return back(t(prefix ? 'zh' : 'en', 'pay.paypal.notCompleted'));
    }
    await recordPaidWebhookOrder(result, url.origin, 'paypal', settings);
  } catch (err) {
    console.error(JSON.stringify({ event: 'paypal_return_failed', message: (err as Error).message }));
    // The order page keeps polling; the webhook is the safety net for a capture that did succeed.
  }
  return go(orderPage);
};
