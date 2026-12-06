import { DEFAULT_LOCALE, type Locale } from './locales';
import { en, type MessageKey } from './messages/en';
import { zh } from './messages/zh';

export type { MessageKey };
export type MessageParams = Record<string, string | number>;

const CATALOGS: Record<Locale, Record<string, string>> = { en, zh };

function interpolate(template: string, params?: MessageParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in params ? String(params[name]) : whole,
  );
}

/**
 * Translate `key` for `locale`, falling back to English, then to the key
 * itself. `{name}` placeholders are filled from `params`.
 */
export function t(locale: Locale, key: MessageKey, params?: MessageParams): string {
  const template = CATALOGS[locale]?.[key] ?? CATALOGS[DEFAULT_LOCALE][key] ?? key;
  return interpolate(template, params);
}

/** Pick `<base>.one` or `<base>.other` by count (CJK uses the same text for both). */
export function tn(
  locale: Locale,
  base: string,
  count: number,
  params?: MessageParams,
): string {
  const key = `${base}.${count === 1 ? 'one' : 'other'}` as MessageKey;
  return t(locale, key, { n: count, ...params });
}

/** Translated order status ('paid', 'refunded'); an unknown status shows as stored. */
export function statusLabel(locale: Locale, status: string): string {
  const key = `status.${status}`;
  return key in CATALOGS[locale] ? t(locale, key as MessageKey) : status;
}
