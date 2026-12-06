import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import Catalog from '#theme/Catalog.astro';
import Header from '#theme/Header.astro';
import { buildPaginationModel, buildSortModel } from '../../src/features/storefront/catalog';
import { buildShellModel } from '../../src/features/storefront/shell';
import type { CatalogPageModel } from '../../src/features/storefront/models';
import { resolveTheme } from '../../scripts/themes.mjs';

// Translated storefront chrome (language switch, Chinese labels) is a feature of
// this store's qiwu theme. The shipped upstream themes (default, studio, market)
// stay English and must not be edited (CLAUDE.md), so the theme matrix in CI
// (`THEME=<id> npm run verify:theme`) runs this suite only for qiwu.
const themeId = resolveTheme().id;

const render = async (component: unknown, props: Record<string, unknown>) => {
  const container = await AstroContainer.create();
  return container.renderToString(component as never, { props });
};

const shell = (locale: 'en' | 'zh') =>
  buildShellModel({
    storeName: 'QIWU',
    logoImageKey: null,
    imageBaseUrl: '',
    announcement: '',
    announcementHref: '',
    headerItems: [],
    footerItems: [],
    searchQuery: '',
    cartEnabled: true,
    accountsEnabled: true,
    locale,
    localeSwitch:
      locale === 'en'
        ? { href: '/zh/products', label: '中文', hreflang: 'zh-Hans', lang: 'zh-Hans' }
        : { href: '/products', label: 'EN', hreflang: 'en', lang: 'en' },
  });

describe.skipIf(themeId !== 'qiwu')('translated storefront chrome (qiwu theme)', () => {
  it('renders the zh header with translated controls and the language switch', async () => {
    const html = await render(Header, { model: shell('zh') });

    expect(html).toContain('购物车');
    expect(html).toContain('账户');
    expect(html).toContain('placeholder="搜索"');
    expect(html).toContain('aria-label="搜索商品"');
    const link = html.match(/<a\b[^>]*class="qiwu-icon-btn qiwu-lang"[^>]*>/)?.[0] ?? '';
    expect(link).toContain('href="/products"');
    expect(link).toContain('hreflang="en"');
    expect(html).toContain('>EN</a>');
  });

  it('keeps the en header in English and offers 中文', async () => {
    const html = await render(Header, { model: shell('en') });

    expect(html).toContain('placeholder="Search"');
    expect(html).not.toContain('购物车');
    expect(html).toContain('>中文</a>');
  });

  it('renders the zh catalog sort and pagination labels', async () => {
    const model: CatalogPageModel = {
      locale: 'zh',
      eyebrow: '商店',
      heading: '全部商品',
      categories: [],
      products: [],
      sort: buildSortModel('/products', 'newest', 'desc', 'zh'),
      pagination: buildPaginationModel('/products', 2, 3, 'newest', 'desc'),
    };
    const html = await render(Catalog, { model });

    expect(html).toContain('排序');
    expect(html).toContain('最新');
    expect(html).toContain('价格');
    expect(html).toContain('名称');
    expect(html).toContain('上一页');
    expect(html).toContain('下一页');
    expect(html).toContain('暂时还没有商品');
  });
});
