import type { Locale } from './locales';

/**
 * Content translations (I18N-ADR 2b). Merchant content carries an optional
 * `*_zh` column beside the English original; a blank/NULL zh value falls back
 * to English, so rows and shops with only one language keep working.
 *
 * Pure: no bindings, safe for unit tests. Two equivalent forms exist on purpose:
 *  - `localizedColumn` for queries that build their own SELECT list (menus), and
 *  - `localizeRow` for rows already loaded with `SELECT *`, which overlays the
 *    zh value onto the English-named field in one pass (no extra query, no N+1).
 * Either way the English locale is untouched, so English output is byte-identical.
 */

/** The fields (English name → zh column) that carry a translation, per entity. */
export const PRODUCT_FIELDS = { name: 'name_zh', description: 'description_zh' } as const;
export const CATEGORY_FIELDS = { name: 'name_zh' } as const;
export const PAGE_FIELDS = { title: 'title_zh', body_markdown: 'body_zh' } as const;

/** SQL expression: the zh column when it has text, else the English one. */
export function localizedColumn(column: string, locale: Locale, alias = ''): string {
  const prefix = alias ? `${alias}.` : '';
  return locale === 'zh'
    ? `COALESCE(NULLIF(${prefix}${column}_zh, ''), ${prefix}${column})`
    : `${prefix}${column}`;
}

/** zh text when non-blank, otherwise the English fallback. */
export function pickLocalized<T extends string | null>(
  base: T,
  zh: string | null | undefined,
  locale: Locale,
): T | string {
  if (locale !== 'zh') return base;
  return typeof zh === 'string' && zh.trim() !== '' ? zh : base;
}

/**
 * Overlay translations onto a row loaded with `SELECT *`. English returns the
 * very same object; zh returns a shallow copy with the fields replaced.
 */
export function localizeRow<T extends object>(
  row: T,
  locale: Locale,
  fields: Record<string, string>,
): T {
  if (locale !== 'zh') return row;
  const source = row as Record<string, unknown>;
  const out: Record<string, unknown> = { ...source };
  for (const [base, zhColumn] of Object.entries(fields)) {
    const zh = source[zhColumn];
    if (typeof zh === 'string' && zh.trim() !== '') out[base] = zh;
  }
  return out as T;
}

export function localizeRows<T extends object>(
  rows: T[],
  locale: Locale,
  fields: Record<string, string>,
): T[] {
  return locale === 'zh' ? rows.map((row) => localizeRow(row, locale, fields)) : rows;
}

export const localizeProduct = <T extends object>(row: T, locale: Locale): T =>
  localizeRow(row, locale, PRODUCT_FIELDS);
export const localizeProducts = <T extends object>(rows: T[], locale: Locale): T[] =>
  localizeRows(rows, locale, PRODUCT_FIELDS);
export const localizeCategory = <T extends object>(row: T, locale: Locale): T =>
  localizeRow(row, locale, CATEGORY_FIELDS);
export const localizeCategories = <T extends object>(rows: T[], locale: Locale): T[] =>
  localizeRows(rows, locale, CATEGORY_FIELDS);
export const localizePage = <T extends object>(row: T, locale: Locale): T =>
  localizeRow(row, locale, PAGE_FIELDS);

/**
 * Normalize an admin-form translation field: trimmed, blank → NULL, and bounded
 * by the same limit as its English counterpart.
 */
export function parseTranslationField(
  raw: FormDataEntryValue | null,
  maxLength?: number,
): { value: string | null } | { tooLong: true } {
  const text = String(raw ?? '').trim();
  if (text === '') return { value: null };
  if (maxLength !== undefined && text.length > maxLength) return { tooLong: true };
  return { value: text };
}
