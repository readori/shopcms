import type { APIRoute } from 'astro';
import { PUBLIC_CACHE_CONTROL } from '../features/cache/public';
import { env } from 'cloudflare:workers';
import { listProducts, countProducts } from '../features/products/db';
import { listCategories } from '../features/categories/db';
import { listPublishedPageDates } from '../features/pages/db';
import { catalogPath } from '../features/settings/home';
import { publicOrigin } from '../features/http/origin';
import { renderSitemap, toLastmod, type SitemapEntry } from '../features/seo/sitemap';

export const prerender = false;

/**
 * Every page the sitemap should list, in order, as unprefixed paths. Only
 * indexable, allowlisted pages: search, cart, checkout, account, order and pay
 * are never listed.
 *
 * The catalog is included at whichever address it actually lives at. When the
 * home page has been pointed at a page or product, `/` renders that target and
 * canonicals to it — so listing `/` would put a non-canonical duplicate in the
 * sitemap (the target is already listed on its own URL), while the real catalog
 * at `/products` would be missing entirely.
 *
 * `lastmod` is only set where the row has an `updated_at` (pages, migration
 * 0026); products and categories have none, so theirs is omitted, not invented.
 *
 * Pure and exported so the rule is testable without standing up a request.
 */
export function sitemapEntries(
  homePage: string | null | undefined,
  data: {
    categories: { slug: string }[];
    products: { slug: string }[];
    pages: { slug: string; updated_at?: string | null }[];
  },
): SitemapEntry[] {
  return [
    { path: catalogPath(homePage) },
    ...data.categories.map((c) => ({ path: `/categories/${c.slug}` })),
    ...data.products.map((p) => ({ path: `/products/${p.slug}` })),
    // Published pages only — drafts must not be discoverable.
    ...data.pages.map((p) => {
      const lastmod = toLastmod(p.updated_at);
      return { path: `/pages/${p.slug}`, ...(lastmod ? { lastmod } : {}) };
    }),
  ];
}

// Dynamic sitemap: storefront + every active product, category, and published
// page, each in every language with hreflang alternates.
export const GET: APIRoute = async ({ url, locals }) => {
  const origin = publicOrigin(url.origin, env.CANONICAL_ORIGIN);
  const total = await countProducts(env.DB);
  const products = total > 0 ? await listProducts(env.DB, total, 0) : [];
  const categories = await listCategories(env.DB);
  const pages = await listPublishedPageDates(env.DB);

  const body = renderSitemap(
    origin,
    sitemapEntries(locals.settings?.homePage, { categories, products, pages }),
  );

  return new Response(body, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': PUBLIC_CACHE_CONTROL,
    },
  });
};
