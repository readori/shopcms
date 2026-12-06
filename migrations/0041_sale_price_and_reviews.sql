-- ADR-002 M3: sale price (compare-at) and verified-purchase reviews. Additive only.
--
-- compare_at_price: the "was" price in minor units. Only a value strictly greater
-- than the current price counts as a sale (enforced when saving in the admin and
-- re-checked on every read, see features/products/salePrice.ts). It is display
-- only: checkout and the cart always charge price_cents.
ALTER TABLE products ADD COLUMN compare_at_price INTEGER;
ALTER TABLE product_variants ADD COLUMN compare_at_price INTEGER;

-- reviews: one per (order, product), written only from the paid /order/<token>
-- page and shown only after the merchant approves it. There is deliberately no
-- admin "create review" path and no import: ratings come from real buyers only.
-- No email or other buyer identity is stored beside the nickname.
CREATE TABLE IF NOT EXISTS reviews (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id    TEXT    NOT NULL UNIQUE,
  product_id   INTEGER NOT NULL,
  order_id     INTEGER NOT NULL,
  rating       INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  author_name  TEXT    NOT NULL CHECK (length(author_name) <= 60),
  body         TEXT             CHECK (body IS NULL OR length(body) <= 2000),
  locale       TEXT    NOT NULL DEFAULT 'en',
  status       TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'hidden')),
  created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
  moderated_at TEXT,
  UNIQUE (order_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_reviews_product_status ON reviews(product_id, status);
CREATE INDEX IF NOT EXISTS idx_reviews_status_created ON reviews(status, created_at);
