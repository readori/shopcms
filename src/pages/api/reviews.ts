import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getOrderByPublicId, listOrderItems } from '../../features/orders/db';
import { resolveAccessToken } from '../../features/orders/guestAccess.ts';
import { isAccessToken } from '../../features/ids/token.ts';
import { isLegacyPublicId, parsePublicId } from '../../features/ids/publicId.ts';
import { getProductByPublicId } from '../../features/products/db';
import { getSecret } from '../../features/secrets/store';
import { TURNSTILE_FIELD, verifyConfiguredTurnstile } from '../../features/auth/turnstile';
import { insertReview } from '../../features/reviews/db';
import { parseReviewInput } from '../../features/reviews/validate';
import {
  parseReviewLocale,
  reviewBackPath,
  type ReviewOutcome,
} from '../../features/reviews/outcome';
import { getLocale } from '../../features/i18n/locales';

export const prerender = false;

/**
 * POST /api/reviews — a verified buyer reviews a product from their paid order
 * page (ADR-002 §2). There is NO other way to create a review.
 *
 * Trust chain, in order: the order's guest-access token (the same capability
 * that opens /order/<token>) → the order is paid → the product is on that order
 * → Turnstile when configured → ONE `INSERT … ON CONFLICT DO NOTHING` (also
 * re-checking paid + product-on-order in SQL). The review lands as `pending`;
 * nothing is public until the merchant approves it.
 *
 * Always answers with a 303 back to the order page and a whitelisted `?review=`
 * code, so it works without JavaScript and never echoes user input.
 */
export const POST: APIRoute = async ({ request, redirect, locals }) => {
  const form = await request.formData();
  const token = String(form.get('token') ?? '').trim();

  // The page this came from. Only a well-formed token can name one; anything
  // else is a plain 404, not a redirect to an attacker-chosen path.
  const tokenOk = isAccessToken(token) || isLegacyPublicId(token);
  if (!tokenOk) return new Response('Not found', { status: 404 });
  // The order page sends no Referer, so the form carries its own locale.
  const locale = parseReviewLocale(form.get('locale'), getLocale(locals));
  const back = (outcome: ReviewOutcome) => redirect(reviewBackPath(locale, token, outcome), 303);

  let order: Awaited<ReturnType<typeof getOrderByPublicId>> = null;
  if (isAccessToken(token)) {
    const access = await resolveAccessToken(env.DB, token);
    order = access ? await getOrderByPublicId(env.DB, access.order_public_id) : null;
  } else {
    order = await getOrderByPublicId(env.DB, String(token).toLowerCase());
  }
  // Unknown token, or an order that is not (still) fully paid: same answer as an
  // unknown order page.
  if (!order || order.status !== 'paid' || !order.public_id) {
    return new Response('Not found', { status: 404 });
  }

  const productPublicId = parsePublicId(form.get('product_id'), 'product');
  const product = productPublicId ? await getProductByPublicId(env.DB, productPublicId) : null;
  const items = await listOrderItems(env.DB, order.id);
  if (!product || !items.some((item) => item.product_id === product.id)) return back('invalid');

  const parsed = parseReviewInput({
    rating: form.get('rating'),
    name: form.get('name'),
    body: form.get('body'),
  });
  if ('error' in parsed) return back(parsed.error);

  // Bot protection, when the merchant turned it on (fails closed without a secret).
  const turnstileEnabled = locals.settings?.turnstileEnabled === true;
  const secret = turnstileEnabled ? await getSecret(env.DB, 'turnstile_secret_key') : null;
  const human = await verifyConfiguredTurnstile(
    turnstileEnabled,
    form.get(TURNSTILE_FIELD)?.toString(),
    secret,
    request.headers.get('CF-Connecting-IP'),
  );
  if (!human) return back('verify');

  const created = await insertReview(env.DB, {
    ...parsed.data,
    productId: product.id,
    orderPublicId: order.public_id,
    locale,
  });
  // A pending review changes no public page, so there is nothing to purge yet.
  return back(created ? 'thanks' : 'duplicate');
};
