import { describe, it, expect } from 'vitest';
import {
  localizedColumn,
  pickLocalized,
  localizeRow,
  localizeProduct,
  localizeProducts,
  localizePage,
  parseTranslationField,
} from './content';

describe('localizedColumn', () => {
  it('is the bare column for English', () => {
    expect(localizedColumn('name', 'en')).toBe('name');
    expect(localizedColumn('name', 'en', 'p')).toBe('p.name');
  });
  it('coalesces the zh column for zh', () => {
    expect(localizedColumn('name', 'zh', 'p')).toBe("COALESCE(NULLIF(p.name_zh, ''), p.name)");
    expect(localizedColumn('label', 'zh')).toBe("COALESCE(NULLIF(label_zh, ''), label)");
  });
});

describe('pickLocalized', () => {
  it('keeps English regardless of zh', () => {
    expect(pickLocalized('Tee', '圆领T恤', 'en')).toBe('Tee');
  });
  it('falls back when zh is missing or blank', () => {
    expect(pickLocalized('Tee', null, 'zh')).toBe('Tee');
    expect(pickLocalized('Tee', '   ', 'zh')).toBe('Tee');
    expect(pickLocalized('Tee', undefined, 'zh')).toBe('Tee');
  });
  it('uses zh when present', () => {
    expect(pickLocalized('Tee', '圆领T恤', 'zh')).toBe('圆领T恤');
  });
});

describe('localizeRow', () => {
  const row = { id: 1, name: 'Tee', description: null, name_zh: '圆领T恤', description_zh: '' };
  it('returns the same object for English', () => {
    expect(localizeProduct(row, 'en')).toBe(row);
  });
  it('overlays non-blank zh fields and keeps the rest', () => {
    const out = localizeProduct(row, 'zh');
    expect(out.name).toBe('圆领T恤');
    expect(out.description).toBeNull(); // blank zh → English fallback
    expect(out.id).toBe(1);
    expect(row.name).toBe('Tee'); // input not mutated
  });
  it('maps pages (title + body)', () => {
    const page = { title: 'About', body_markdown: 'Hi', title_zh: '关于', body_zh: '你好' };
    expect(localizePage(page, 'zh')).toMatchObject({ title: '关于', body_markdown: '你好' });
  });
  it('handles lists and custom field maps', () => {
    expect(localizeProducts([row], 'en')[0]).toBe(row);
    expect(localizeProducts([row], 'zh')[0].name).toBe('圆领T恤');
    expect(localizeRow({ a: 'x', a_zh: 'y' }, 'zh', { a: 'a_zh' }).a).toBe('y');
  });
});

describe('parseTranslationField', () => {
  it('maps blank to null', () => {
    expect(parseTranslationField('  ')).toEqual({ value: null });
    expect(parseTranslationField(null)).toEqual({ value: null });
  });
  it('trims and bounds', () => {
    expect(parseTranslationField(' 你好 ', 5)).toEqual({ value: '你好' });
    expect(parseTranslationField('x'.repeat(6), 5)).toEqual({ tooLong: true });
  });
});
