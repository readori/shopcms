import type { D1Database } from '@cloudflare/workers-types';
import type { StoreSettings } from '../settings/db';
import { getProductBySlug, listProductImages, type Product } from '../products/db';
import { listVariants, listExtras } from '../products/variants';
import { categoriesForProduct, relatedProducts } from '../categories/db';
import { getRelatedStored, storeRelatedIds } from '../search';
import { enabledMethods } from '../payments';
import { markdownExcerpt, renderMarkdown } from '../pages/markdown.ts';
import { productImageSources, productImageUrl, type ImageDelivery } from '../products/image';
import { stockState } from '../products/stock';
import { catalogPath } from '../settings/home';
import { formatMoney } from '../../money';
import { t } from '../i18n/t';
import {
  buildBreadcrumbList,
  buildProductJsonLd,
  offerPricesCents,
  type JsonLd,
  type RatingInput,
} from '../seo/jsonld';
import { DEFAULT_LOCALE, type Locale } from '../i18n/locales';
import { requirePublicId } from '../catalog/serialize';
import { buildProductCard } from './productCard';
import { saleDisplay } from '../products/salePrice';
import { CART_QTY_LIMIT } from './qty';
import { getRating, listApprovedReviews, withCardExtras } from '../reviews/db';
import { buildReviewModels, parseSqliteUtc } from '../reviews/model';
import type {
  ProductDetailModel,
  ProductPurchaseModel,
  ProductSeoModel,
  StorefrontGalleryImage,
  StorefrontImage,
} from './models';

/**
 * The product-detail loader.
 *
 * This route was the densest in the storefront: parallel graph reads, a
 * background backfill, cache tagging, variant and extra availability, gallery
 * derivation, SEO, runtime payment toggles, and two different purchase forms.
 * All of it lives here, so the template receives three finished models and
 * decides only composition.
 *
 * The route keeps what is not presentation: the 404, the metadata tags, the
 * JSON-LD script, and cache tagging.
 */

const RELATED_TARGET = 4;
const HERO_SIZES = '(min-width: 768px) 528px, calc(100vw - 48px)';
const THUMBNAIL_SIZES = '64px';
const RELATED_CARD_SIZES = '(min-width: 1024px) 252px, calc(50vw - 36px)';

export type LoadedProductDetail =
  | { status: 'not_found' }
  | {
      status: 'ok';
      model: ProductDetailModel;
      seo: ProductSeoModel;
      purchase: ProductPurchaseModel;
      /** Cache tags for the response; the route attaches them. */
      cacheTagIds: (string | null)[];
      /** Set when the semantic-neighbour column was empty and should be
       *  backfilled after the response is sent. */
      backfillRelated: (() => Promise<void>) | null;
    };

export interface ProductDetailOptions {
  slug: string | undefined;
  searchParams: URLSearchParams;
  settings: StoreSettings | undefined;
  imageBaseUrl: string;
  delivery: ImageDelivery | undefined;
  currency: string;
  /** Absolute origin for SEO URLs. */
  origin: string;
  pathname: string;
  /** Render language; defaults to English. */
  locale?: Locale;
  /** Store name for the Brand in JSON-LD. */
  storeName?: string;
  /** Real review aggregate, when the store has one. Never invented. */
  rating?: RatingInput;
}

function heroImage(
  product: Product,
  options: ProductDetailOptions,
): StorefrontImage {
  const sources = productImageSources(product.image_key, {
    baseUrl: options.imageBaseUrl,
    delivery: options.delivery,
    usage: 'detail',
    sizes: HERO_SIZES,
  });
  return {
    src: sources.src,
    ...(sources.srcset ? { srcset: sources.srcset } : {}),
    ...(sources.sizes ? { sizes: sources.sizes } : {}),
    alt: product.name,
    // The product hero is the page's LCP candidate.
    priority: true,
  };
}

export async function loadProductDetail(
  db: D1Database,
  options: ProductDetailOptions,
): Promise<LoadedProductDetail> {
  const locale = options.locale ?? DEFAULT_LOCALE;
  const product = options.slug ? await getProductBySlug(db, options.slug, locale) : null;
  if (!product) return { status: 'not_found' };

  // Independent once the product is known. Run together so an uncached render
  // pays one concurrent wait instead of a serial chain.
  const [categories, storedRelated, variants, extras, gallery, rating, reviewRows] =
    await Promise.all([
      categoriesForProduct(db, product.id, locale),
      getRelatedStored(product, RELATED_TARGET, locale),
      listVariants(db, product.id),
      listExtras(db, product.id),
      listProductImages(db, product.id),
      // Approved-only: the aggregate and the latest reviews (ADR-002 §2).
      getRating(db, product.id),
      listApprovedReviews(db, product.id),
    ]);

  const semantic = storedRelated ?? [];
  let related = semantic;
  if (related.length < RELATED_TARGET) {
    const seen = new Set(related.map((p) => p.id));
    const byCategory = await relatedProducts(db, product.id, RELATED_TARGET + semantic.length, locale);
    related = [...related, ...byCategory.filter((p) => !seen.has(p.id))].slice(0, RELATED_TARGET);
  }

  // Related cards need the rating/sale columns the catalog gets from its JOIN:
  // one extra query for the (at most four) cards, not one per card.
  const relatedCards = await withCardExtras(db, related);

  const hasVariants = variants.length > 0;
  const state = stockState(product.stock);
  // With variants the inventory unit is the variant, so availability comes from
  // them; otherwise from the product's own stock.
  const soldOut = hasVariants ? variants.every((v) => v.stock <= 0) : state === 'out';

  const variantPrices = variants.map((v) => v.price_cents);
  const displayPriceCents = hasVariants ? Math.min(...variantPrices) : product.price_cents;
  const priceVaries = hasVariants && Math.min(...variantPrices) !== Math.max(...variantPrices);
  // Sale display: a product without variants has one price to strike through;
  // with variants each variant carries its own (below) and the header stays a range.
  const productSale = hasVariants
    ? null
    : saleDisplay(product.price_cents, product.compare_at_price, options.currency);
  const onSale = hasVariants
    ? variants.some((v) => saleDisplay(v.price_cents, v.compare_at_price, options.currency) !== null)
    : productSale !== null;

  // A variant's linked image reaches the markup as the gallery anchor — a pimg_
  // public ID, never the row FK and never the storage key. The old image_key
  // fallback published R2 object names into DOM ids and data-image-id, which is
  // the same boundary violation as leaking a row ID: a public page should say
  // nothing about how the store names its objects.
  const galleryAnchor = (imageId: number | null): string => {
    const image = imageId == null ? undefined : gallery.find((g) => g.id === imageId);
    return image ? requirePublicId(image.public_id, image.id, 'product image') : '';
  };
  const firstInStockIndex = variants.findIndex((v) => v.stock > 0);

  const images: StorefrontGalleryImage[] = gallery.map((image, index) => {
    const hero = productImageSources(image.image_key, {
      baseUrl: options.imageBaseUrl,
      delivery: options.delivery,
      usage: 'detail',
      sizes: HERO_SIZES,
    });
    const thumbnail = productImageSources(image.image_key, {
      baseUrl: options.imageBaseUrl,
      delivery: options.delivery,
      usage: 'thumbnail',
      sizes: THUMBNAIL_SIZES,
    });
    return {
      anchor: requirePublicId(image.public_id, image.id, 'product image'),
      // The first frame is what a shopper sees before scrolling, so it is the
      // page's LCP candidate. Saying so on the model keeps the rendered
      // attributes and the fade decision from drifting apart.
      hero: { ...hero, alt: image.alt || product.name, priority: index === 0 },
      thumbnail: { ...thumbnail, alt: '', priority: false },
    };
  });

  const offered = options.settings ? enabledMethods(options.settings) : [];
  const canCheckout = offered.length > 0;
  const cartEnabled = options.settings?.cartEnabled ?? true;
  const buyNowEnabled = options.settings?.buyNowEnabled ?? true;

  const imagePath = productImageUrl(product.image_key, options.imageBaseUrl);
  // Primary image first, then the rest of the gallery, deduplicated; every one
  // absolute so crawlers never resolve against the wrong host.
  const absoluteImage = (path: string) => new URL(path, options.origin).href;
  const imageUrls = [
    ...new Set([
      // The placeholder only stands in when the product has no image at all.
      ...(product.image_key || gallery.length === 0 ? [absoluteImage(imagePath)] : []),
      ...gallery.map((image) => absoluteImage(productImageUrl(image.image_key, options.imageBaseUrl))),
    ]),
  ];
  const productPath = `/products/${product.slug}`;
  const storeName = options.storeName ?? '';
  const jsonLd: JsonLd[] = [
    buildProductJsonLd({
      locale,
      origin: options.origin,
      storeName,
      path: productPath,
      name: product.name,
      // Structured data wants prose, not Markdown syntax characters.
      description: product.description ? markdownExcerpt(product.description, 5000) : null,
      // Products have no SKU column of their own; the stable public ID is the identifier.
      sku: requirePublicId(product.public_id, product.id, 'product'),
      images: imageUrls,
      // The SAME currency the page displays (see the header formatter).
      currency: options.currency,
      priceCents: product.price_cents,
      variantPricesCents: offerPricesCents(variants),
      inStock: !soldOut,
      // Real, approved verified-purchase reviews only (ADR-002 §2); a product
      // with none gets no aggregateRating at all.
      rating:
        options.rating ??
        (rating
          ? {
              value: rating.value,
              count: rating.count,
              reviews: reviewRows.map((row) => ({
                author: row.author_name,
                rating: row.rating,
                date: parseSqliteUtc(row.created_at)?.toISOString().slice(0, 10) ?? '',
                body: row.body,
              })),
            }
          : undefined),
    }),
    buildBreadcrumbList(
      [
        { name: t(locale, 'nav.home'), path: '/' },
        ...(categories[0]
          ? [{ name: categories[0].name, path: `/categories/${categories[0].slug}` }]
          : []),
        { name: product.name, path: productPath },
      ],
      options.origin,
      locale,
    ),
  ];

  return {
    status: 'ok',
    cacheTagIds: [product.public_id, ...related.map((candidate) => candidate.public_id)],
    backfillRelated:
      storedRelated === null ? () => storeRelatedIds(product.id, RELATED_TARGET) : null,
    seo: {
      title: product.name,
      // Meta/og description: plain text, truncated on a word boundary.
      description: product.description ? markdownExcerpt(product.description, 160) : null,
      imagePath,
      jsonLd,
    },
    model: {
      id: requirePublicId(product.public_id, product.id, 'product'),
      name: product.name,
      description: product.description,
      descriptionHtml: product.description
        ? renderMarkdown(product.description, { baseUrl: options.imageBaseUrl })
        : null,
      formattedPrice: formatMoney(displayPriceCents, options.currency),
      priceCents: product.price_cents,
      currency: options.currency,
      priceVaries,
      ...(productSale
        ? { compareAtPrice: productSale.compareAtPrice, savings: productSale.savings }
        : {}),
      ...(onSale ? { onSale: true } : {}),
      ...(rating ? { rating } : {}),
      reviews: buildReviewModels(reviewRows, locale),
      soldOut,
      // Deliberately never shown for a product with variants: the product-level
      // count means nothing when the variant is the inventory unit.
      lowStock: !hasVariants && state === 'low',
      digitalDelivery: Boolean(product.file_key),
      categories: categories.map((category) => ({
        text: category.name,
        href: `/categories/${category.slug}`,
      })),
      images,
      heroImage: heroImage(product, options),
      related: relatedCards.map((candidate) =>
        buildProductCard(candidate, {
          baseUrl: options.imageBaseUrl,
          delivery: options.delivery,
          currency: options.currency,
          sizes: RELATED_CARD_SIZES,
        }),
      ),
      backHref: catalogPath(options.settings?.homePage),
      error: options.searchParams.get('error'),
    },
    purchase: {
      productId: requirePublicId(product.public_id, product.id, 'product'),
      cartAction: '/api/cart',
      expressAction: '/express',
      hasOptions: hasVariants || extras.length > 0,
      soldOut,
      showAddToCart: cartEnabled,
      // Buy now is express (it skips the cart), so it survives the cart being
      // switched off — but not the absence of any rail that can take money.
      showBuyNow: buyNowEnabled && canCheckout,
      variantLabel: product.variant_label,
      variants: variants.map((variant, index) => {
        const sale = saleDisplay(variant.price_cents, variant.compare_at_price, options.currency);
        return {
          id: requirePublicId(variant.public_id, variant.id, 'variant'),
          label: variant.label,
          formattedPrice: formatMoney(variant.price_cents, options.currency),
          priceCents: variant.price_cents,
          soldOut: variant.stock <= 0,
          defaultSelected: index === firstInStockIndex,
          imageAnchor: galleryAnchor(variant.image_id),
          ...(sale && variant.compare_at_price != null
            ? {
                formattedCompareAtPrice: sale.compareAtPrice,
                compareAtPriceCents: variant.compare_at_price,
                savings: sale.savings,
              }
            : {}),
        };
      }),
      extras: extras.map((extra) => ({
        id: requirePublicId(extra.public_id, extra.id, 'extra'),
        label: extra.label,
        formattedPriceDelta: formatMoney(extra.price_delta_cents, options.currency),
        priceDeltaCents: extra.price_delta_cents,
      })),
      maxQty: CART_QTY_LIMIT,
    },
  };
}
