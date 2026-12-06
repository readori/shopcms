-- Chinese content translations (I18N-ADR, 2b). The storefront has exactly two
-- languages, so translations are nullable *_zh columns beside the English
-- originals rather than a generic translations table. NULL or '' means "no
-- Chinese version": reads fall back to the English column, so existing rows and
-- English-only merchants are unaffected. Purely additive.
ALTER TABLE products ADD COLUMN name_zh TEXT;
ALTER TABLE products ADD COLUMN description_zh TEXT;
ALTER TABLE categories ADD COLUMN name_zh TEXT;
ALTER TABLE pages ADD COLUMN title_zh TEXT;
ALTER TABLE pages ADD COLUMN body_zh TEXT;
ALTER TABLE menu_items ADD COLUMN label_zh TEXT;
