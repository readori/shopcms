import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { parsePublicId } from '../../../../features/ids/publicId';
import { setReviewStatus, REVIEW_STATUSES, type ReviewStatus } from '../../../../features/reviews/db';
import { CACHE_TAG } from '../../../../features/cache/tags';
import { purgeCacheTags } from '../../../../features/cache/purge';

export const prerender = false;

// POST /api/admin/reviews/:id — approve or hide a review. :id is the rev_ public
// ID. Behind the admin auth gate (/api/admin/*). There is deliberately no
// create/edit/import endpoint: reviews only come from verified buyers.
//
// Both transitions change a public number (the product's rating) or a public
// list, so both purge the product's cache tag and the catalog, whose cards show
// the aggregate.
export const POST: APIRoute = async ({ request, params, redirect }) => {
  const publicId = parsePublicId(params.id, 'review');
  if (!publicId) return new Response('Not found', { status: 404 });

  const form = await request.formData();
  const action = String(form.get('_action') ?? '');
  const status = action === 'approve' ? 'approved' : action === 'hide' ? 'hidden' : null;
  if (!status) return new Response('Unknown action', { status: 400 });

  const result = await setReviewStatus(env.DB, publicId, status);
  if (!result) return new Response('Not found', { status: 404 });

  await purgeCacheTags([
    CACHE_TAG.catalog,
    ...(result.productPublicId ? [CACHE_TAG.product(result.productPublicId)] : []),
  ]);

  // Back to the list the admin came from (status tab + page), whitelisted.
  const back = String(form.get('back') ?? '');
  const tab = REVIEW_STATUSES.includes(back as ReviewStatus) ? `?status=${back}` : '';
  return redirect(`/admin/reviews${tab}`, 303);
};
