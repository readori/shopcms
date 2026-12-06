import type { D1Database } from '@cloudflare/workers-types';
import { withPublicId } from '../ids/publicId.ts';
import type { ReviewInput } from './validate.ts';
import type { ReviewRow } from './model.ts';
import { buildRating, type Rating } from './rating.ts';

export type ReviewStatus = 'pending' | 'approved' | 'hidden';
export const REVIEW_STATUSES: ReviewStatus[] = ['pending', 'approved', 'hidden'];

/** Number of approved reviews shown on a product page. */
export const PRODUCT_REVIEW_LIMIT = 10;

/**
 * Record a review from a verified buyer — ONE statement.
 *
 * The SELECT only yields a row when the order (addressed by its public ID) is
 * paid AND contains the product, so a stranger's order id or an unrelated
 * product inserts nothing. `ON CONFLICT (order_id, product_id) DO NOTHING` makes a
 * double-submit (or two tabs) a silent no-op instead of a check-then-write race.
 * Returns whether a row was written; `false` means "already reviewed" (the
 * caller has already verified the order and product exist).
 */
export async function insertReview(
  db: D1Database,
  input: ReviewInput & {
    productId: number;
    orderPublicId: string;
    locale: string;
  },
): Promise<boolean> {
  return withPublicId('review', async (publicId) => {
    const result = await db
      .prepare(
        `INSERT INTO reviews (public_id, product_id, order_id, rating, author_name, body, locale)
         SELECT ?1, oi.product_id, o.id, ?2, ?3, ?4, ?5
           FROM orders o
           JOIN order_items oi ON oi.order_id = o.id
          WHERE o.public_id = ?6 AND o.status = 'paid' AND oi.product_id = ?7
          LIMIT 1
         ON CONFLICT (order_id, product_id) DO NOTHING`,
      )
      .bind(
        publicId,
        input.rating,
        input.authorName,
        input.body,
        input.locale,
        input.orderPublicId,
        input.productId,
      )
      .run();
    return (result.meta?.changes ?? 0) > 0;
  });
}

/** Product ids on this order that already have a review (any status). */
export async function reviewedProductIds(db: D1Database, orderId: number): Promise<Set<number>> {
  const { results } = await db
    .prepare('SELECT product_id FROM reviews WHERE order_id = ?')
    .bind(orderId)
    .all<{ product_id: number }>();
  return new Set((results ?? []).map((r) => r.product_id));
}

/** The latest approved reviews for one product, newest first. */
export async function listApprovedReviews(
  db: D1Database,
  productId: number,
  limit = PRODUCT_REVIEW_LIMIT,
): Promise<ReviewRow[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM reviews WHERE product_id = ? AND status = 'approved'
        ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .bind(productId, limit)
    .all<ReviewRow>();
  return results ?? [];
}

/** Approved-only aggregate for one product (undefined when there are none). */
export async function getRating(db: D1Database, productId: number): Promise<Rating | undefined> {
  const row = await db
    .prepare(
      `SELECT AVG(rating) AS avg, COUNT(*) AS n FROM reviews
        WHERE product_id = ? AND status = 'approved'`,
    )
    .bind(productId)
    .first<{ avg: number | null; n: number }>();
  return buildRating(row?.avg, row?.n);
}

/**
 * Card extras for a set of product ids in ONE query (search results, related
 * products — lists that are not built by the catalog's own LEFT JOIN).
 */
export async function cardExtrasByProductId(
  db: D1Database,
  productIds: number[],
): Promise<
  Map<
    number,
    {
      rating_avg: number | null;
      rating_count: number | null;
      variant_count: number;
      variant_sale_count: number;
      variant_min_price: number | null;
      variant_in_stock_count: number;
    }
  >
> {
  const ids = [...new Set(productIds.filter(Number.isInteger))];
  const out = new Map<
    number,
    {
      rating_avg: number | null;
      rating_count: number | null;
      variant_count: number;
      variant_sale_count: number;
      variant_min_price: number | null;
      variant_in_stock_count: number;
    }
  >();
  if (ids.length === 0) return out;
  const ph = ids.map(() => '?').join(',');
  const { results } = await db
    .prepare(
      `SELECT p.id AS id,
              (SELECT AVG(rating) FROM reviews r WHERE r.product_id = p.id AND r.status = 'approved') AS rating_avg,
              (SELECT COUNT(*) FROM reviews r WHERE r.product_id = p.id AND r.status = 'approved') AS rating_count,
              (SELECT COUNT(*) FROM product_variants v WHERE v.product_id = p.id AND v.active = 1) AS variant_count,
              (SELECT COUNT(*) FROM product_variants v WHERE v.product_id = p.id AND v.active = 1
                  AND v.compare_at_price > v.price_cents) AS variant_sale_count,
              (SELECT MIN(v.price_cents) FROM product_variants v WHERE v.product_id = p.id AND v.active = 1) AS variant_min_price,
              (SELECT COUNT(*) FROM product_variants v WHERE v.product_id = p.id AND v.active = 1
                  AND v.stock > 0) AS variant_in_stock_count
         FROM products p WHERE p.id IN (${ph})`,
    )
    .bind(...ids)
    .all<{
      id: number;
      rating_avg: number | null;
      rating_count: number | null;
      variant_count: number;
      variant_sale_count: number;
      variant_min_price: number | null;
      variant_in_stock_count: number;
    }>();
  for (const r of results ?? []) out.set(r.id, r);
  return out;
}

// ── Admin moderation ─────────────────────────────────────────────────────────

export interface AdminReview extends ReviewRow {
  product_name: string;
  product_public_id: string | null;
  order_public_id: string | null;
}

export async function listReviews(
  db: D1Database,
  status: ReviewStatus | null,
  limit: number,
  offset: number,
): Promise<AdminReview[]> {
  const where = status ? 'WHERE r.status = ?' : '';
  const stmt = db.prepare(
    `SELECT r.*, p.name AS product_name, p.public_id AS product_public_id,
            o.public_id AS order_public_id
       FROM reviews r
       LEFT JOIN products p ON p.id = r.product_id
       LEFT JOIN orders o ON o.id = r.order_id
       ${where}
      ORDER BY r.created_at DESC, r.id DESC LIMIT ? OFFSET ?`,
  );
  const { results } = await (status ? stmt.bind(status, limit, offset) : stmt.bind(limit, offset))
    .all<AdminReview>();
  return results ?? [];
}

export async function countReviewsByStatus(
  db: D1Database,
): Promise<Record<ReviewStatus, number>> {
  const { results } = await db
    .prepare('SELECT status, COUNT(*) AS n FROM reviews GROUP BY status')
    .all<{ status: ReviewStatus; n: number }>();
  const counts: Record<ReviewStatus, number> = { pending: 0, approved: 0, hidden: 0 };
  for (const r of results ?? []) if (r.status in counts) counts[r.status] = r.n;
  return counts;
}

/**
 * Approve or hide a review. Returns the product's public ID (for cache purging)
 * or null when no such review exists. One statement.
 */
export async function setReviewStatus(
  db: D1Database,
  publicId: string,
  status: 'approved' | 'hidden',
): Promise<{ productPublicId: string | null } | null> {
  const row = await db
    .prepare(
      `UPDATE reviews SET status = ?1, moderated_at = datetime('now')
        WHERE public_id = ?2
        RETURNING (SELECT p.public_id FROM products p WHERE p.id = reviews.product_id) AS product_public_id`,
    )
    .bind(status, publicId)
    .first<{ product_public_id: string | null }>();
  return row ? { productPublicId: row.product_public_id } : null;
}

/**
 * Fill the card-only columns (rating aggregate, variant sale counts) on product
 * rows loaded WITHOUT the catalog's LEFT JOIN — search hits, related products.
 * One extra query for the whole list, never one per card.
 */
export async function withCardExtras<T extends { id: number }>(
  db: D1Database,
  products: T[],
): Promise<T[]> {
  if (products.length === 0) return products;
  const extras = await cardExtrasByProductId(
    db,
    products.map((p) => p.id),
  );
  return products.map((p) => ({ ...p, ...(extras.get(p.id) ?? {}) }));
}
