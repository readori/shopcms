/**
 * Shared SQL fragments for storefront product queries (ADR-002 §1-2).
 *
 * Fixed strings only — nothing user-controlled is ever interpolated. Queries
 * that use them must alias `products` as `p`.
 *
 * The rating aggregate is ONE derived table LEFT JOINed to the page's query, so
 * a catalog of 24 cards costs one statement, not 24. Only `approved` reviews are
 * counted: pending and hidden ones never move a public number.
 */
export const RATING_AGGREGATE_JOIN = `LEFT JOIN (
         SELECT product_id, AVG(rating) AS rating_avg, COUNT(*) AS rating_count
           FROM reviews WHERE status = 'approved' GROUP BY product_id
       ) rv ON rv.product_id = p.id`;

/**
 * Columns a product CARD needs beyond `p.*`: the aggregate above, plus how many
 * active variants the product has and how many of them are on sale (a variant
 * price is a range, so the card shows a badge rather than a struck-through price),
 * the cheapest active variant price and how many active variants are in stock
 * (for a variant product the card's price and availability come from those, the
 * same rule the filters use).
 */
export const CARD_EXTRA_COLUMNS = `rv.rating_avg AS rating_avg,
       rv.rating_count AS rating_count,
       (SELECT COUNT(*) FROM product_variants v
         WHERE v.product_id = p.id AND v.active = 1) AS variant_count,
       (SELECT COUNT(*) FROM product_variants v
         WHERE v.product_id = p.id AND v.active = 1
           AND v.compare_at_price > v.price_cents) AS variant_sale_count,
       (SELECT MIN(v.price_cents) FROM product_variants v
         WHERE v.product_id = p.id AND v.active = 1) AS variant_min_price,
       (SELECT COUNT(*) FROM product_variants v
         WHERE v.product_id = p.id AND v.active = 1 AND v.stock > 0) AS variant_in_stock_count`;
