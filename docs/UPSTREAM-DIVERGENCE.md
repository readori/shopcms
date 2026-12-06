# 与上游 minshop 的分叉记录

上游基线见 `.minshop-upstream`。合并上游时逐条核对；只记录对**上游拥有的文件**的修改（`src/themes/qiwu/`、`docs/`、`.claude/` 是本店自有，不记）。

| 文件 | 改了什么 | 为什么 |
| --- | --- | --- |
| `.github/workflows/publish-create-minshop.yml` | 删除 | 上游发布 npm 脚手架用，本店不需要 |
| `.github/workflows/deploy.yml` | 新增 | 手动运行：校验、迁移、部署（仅 main） |
| `theme.config.json` | `default` → `qiwu` | 选中本店主题 |
| `package.json` / `package-lock.json` | 新增依赖 `lxgw-wenkai-webfont@1.7.0` | 霞鹜文楷自托管（V1-SPEC §5） |
| `public/licenses/LXGW-WenKai-OFL.txt` | 新增 | OFL 要求随字体分发许可证 |
| `src/features/storefront/controls/ProductGallery.astro` | 缩略图 `aria-label`；轨道 `role=region` + `aria-label` + `tabindex=0` | 上游在 axe 下不合格（V1-SPEC §5），建议回馈上游 |
| `src/middleware.ts` | 路由入口先解析 `/zh` 前缀（`resolveLocaleRequest`）：白名单内改写到剥离后的路径并设 `locals.locale`，白名单外直接 404（早于 gate）；`isForbiddenFormOrigin`、gate、限流、缓存头/标签全部改用剥离后的路径；中文 HTML 经 HTMLRewriter 给 `a[href]`/`form[action]`/`formaction` 加前缀，3xx `Location` 同样处理；`/api/cart`、`/api/checkout` 的 POST 按同源 Referer 判断语言（重定向保持中文） | ADR-001 §2/§3。`isProtected` 搬到 `src/features/auth/protectedPath.ts`（逻辑不变）以便纯函数测试 |
| `src/features/auth/protectedPath.ts` | 新增：从 `middleware.ts` 原样移出 `isProtected` | 让测试能证明任何前缀写法都到不了后台鉴权路径，且不导入 `cloudflare:workers` |
| `src/env.d.ts` | `App.Locals` 增加可选 `locale` | 中间件把语言传给页面与布局 |
| `src/layouts/Layout.astro` | `<html lang>` 随语言；hreflang（en / zh-Hans / x-default）、按语言的 canonical、`og:locale`/`og:locale:alternate`；新增 `noindex` prop 与 `head` 插槽；构造 `locale` 与 `localeSwitch` 交给 shell；抽屉文案走 `t()`；抽屉脚本按 `data-locale-prefix` 取中文 partial，`/cart` 判断带前缀；中文页在 `<html>` 上带 `data-locale-prefix`/`data-i18n-link-copied`；默认描述走 `t()` | ADR-001 §4/§5。英文页只多出 hreflang/og:locale 链接，其余字节不变 |
| `src/features/storefront/models.ts` | `StorefrontShellModel` 增加 `locale`、`localeSwitch`；`CatalogPageModel`、`ProductDetailModel` 增加可选 `locale` | 主题只能读 model（边界检查禁止读 `Astro.locals`），语言经 model 传入 |
| `src/features/storefront/shell.ts` | `ShellInput` 增加可选 `locale`/`localeSwitch`，写入 shell model | 同上 |
| `src/features/storefront/catalog.ts` | `buildSortModel` 增加可选 `locale`（排序标签走 `t()`）；`loadCatalogPage` 接收并回传 `locale` | 排序标签是 model 里的字符串，只能在构造处翻译 |
| `src/features/products/ProductList.astro` | 读取 locale；eyebrow/heading 默认值走 `t()` | 目录页文案双语 |
| `src/features/storefront/controls/*.astro`（CatalogPagination、CatalogSort、ProductGallery、ProductPurchaseForm、StoreAccountControl、StoreCartControl、StoreNav、StoreSearch） | 新增可选 `locale` prop（默认 en），内置英文文案改走 `t()` | 控件不能读请求上下文，由主题传入 locale。在 ProductGallery 的无障碍属性分叉之上叠加 |
| `src/components/Pagination.astro` | 新增可选 `locale` prop，Prev/Next/aria-label 走 `t()` | 店面分页（后台不传，保持英文） |
| `scripts/check-themes.mjs` | 模板允许导入 `src/features/i18n/`（纯翻译模块） | 主题需要调用 `t()`；该目录无绑定、无请求状态，不削弱边界检查 |
| `src/pages/404.astro` | 文案走 `t()`；`noindex` | ADR-001 §4/§5 |
| `src/pages/products/index.astro`、`src/pages/products/[slug].astro` | 标题走 `t()`；详情页把 `locale` 并入传给主题的 model；分享脚本的"链接已复制"取自 `<html data-i18n-link-copied>` | 同上 |
| `src/pages/categories/[slug].astro` | 面包屑、空状态、排序、分页、卡片传 locale | 同上 |
| `src/pages/search.astro` | 文案走 `t()`/`tn()`；`noindex` | 同上 |
| `src/pages/cart.astro`、`src/pages/partials/cart.astro` | 文案与支付方式标签走 `t()`；购物车页 `noindex` | 同上；抽屉 partial 在 `/zh/partials/cart` 下渲染中文 |
| `src/pages/checkout.astro`、`src/pages/express.astro` | 文案、表单标签、校验错误、重定向错误信息走 `t()`；`noindex`；站内支付通道的 successUrl/cancelUrl 带语言前缀 | 同上 |
| `src/pages/payment-setup.astro` | 指引与文案走 `t()`；`noindex` | 同上 |
| `src/pages/account/index.astro`、`src/pages/account/login.astro` | 文案、订单状态走 `t()`；`noindex` | 同上 |
| `src/pages/order/[token].astro`、`src/pages/pay/[publicId].astro` | 文案走 `t()`；`noindex`；pay 把 locale 传给两个支付视图 | 同上 |
| `src/features/payments/checkout/DemoCheckout.astro`、`LightningPay.astro` | 新增可选 `locale` prop，文案走 `t()`；复制按钮的"已复制"来自 `data-copied` | 同上 |
| `src/middleware.ts`（返工 1） | `isForbiddenFormOrigin` 改用剥离前缀后的 URL（`strippedUrl`），使 `/zh/pay/otk_…` 保留 `/pay/<token>` 免 Origin 例外；`/zh` 下白名单外的路径改写到 `/404` 渲染带品牌的中文 404（不经 gate，仍返回 404） | 代码审查：前缀不能改变任何按路径判断的安全决定 |
| `src/layouts/Layout.astro`（返工 1） | 语言切换：路径不在白名单或页面是 404 时指向另一语言首页，且不带 `error`/`canceled` 一次性参数；此时不输出 hreflang 备选 | 避免切换到不存在的页面、避免带上过期的提示参数 |
| `scripts/check-themes.mjs`（返工 1） | 模板可导入的 i18n 文件改为显式清单（t、locales、href、messages/*） | 收窄边界，`request.ts` 等不对模板开放 |
| `src/pages/{products/[slug],categories/[slug],order/[token],pay/[publicId]}.astro` | 未找到时改写到 `${localePrefix}/404`（代替纯文本 `Not found`） | 品牌化、可本地化的 404（有 lang/title，axe 合规）；状态码仍为 404 |
| `src/pages/404.astro` | 两个链接加 `inline-flex min-h-12 items-center` | 可点击盒 ≥ 48px（V1-SPEC §3） |
| `.github/workflows/deploy.yml` | 重写为一键部署：只需 2 个 Secrets；自动查找或创建 D1/R2；迁移先于部署；可选 `QIWU_ADMIN_PASSWORD` 预置管理员密码；首次运行生成 `AUTH_SECRET`/`SECRETS_KEK`（已存在则保留）；Summary 输出店面地址 | 用户要求「一键部署」；上游需要手工建资源并填 `CF_D1_ID`，且上线时 `/admin/setup` 处于开放窗口 |
| `scripts/ci-provision.sh`、`scripts/ci-seed-admin.mjs` | 新增：资源幂等创建与模板渲染；用应用自身的 `hashPassword()` 生成种子 SQL | 同上；只在 CI 中运行，不影响运行时 |
| `migrations/0040_content_translations.sql`（新增） | `products.name_zh/description_zh`、`categories.name_zh`、`pages.title_zh/body_zh`、`menu_items.label_zh`，可空 TEXT | ADR 2b：中文内容翻译，增量加列（不变量 6） |
| `src/features/i18n/content.ts`（新增，本店文件） | 按 locale 选择翻译字段的纯函数（`localizedColumn`、`localizeRow`…） | 数据层统一出口，英文输出不变 |
| `src/features/products/db.ts` | `Product`/`ProductFields` 加 zh 字段；`listProducts`、`getProductsByIds`、`getProductsByPublicIds`、`getProductBySlug`、`getProductByPublicId` 加可选 `locale`；`createProduct`/`updateProduct` 写 zh 列 | 2b 读写；默认 en，老调用方不变 |
| `src/features/categories/db.ts` | `Category` 加 `name_zh`；列表/详情/祖先/商品读取函数加可选 `locale`（`ancestors` 与 `categoriesForProducts` 的显式列加 `name_zh`）；创建/更新写 `name_zh` | 同上 |
| `src/features/pages/db.ts`、`src/features/pages/save.ts`、`src/features/pages/form.ts` | `Page` 加 zh 字段；`getPublishedPageBySlug` 加 `locale`；保存写 `title_zh/body_zh`（正文里的媒体引用与英文正文一并认领）；`parsePageForm` 返回 `title_zh/body_zh`（`form.test.ts` 期望对象相应加两个 null 字段） | 同上；不变量 10/11 |
| `src/features/navigation/db.ts` | `MENU_ITEMS_SQL` 改由 `menuItemsSql(locale)` 生成（en 与原语句仅多选 `label_zh`）；`MenuItem.labelZh`；`addMenuItem`/`setMenuItemLabel` 写 `label_zh` | 页头/页脚中文标签 |
| `src/middleware.ts` | 菜单查询用 `menuItemsSql(getLocale(locals))` | 菜单随请求语言 |
| `src/features/products/search.ts`、`src/features/search/fts.ts`、`src/features/search/cjk.ts`（新增） | 含 CJK 的查询走有上限的参数化 LIKE（name_zh/description_zh/name），拉丁查询仍走 FTS | FTS5 unicode61 不切分中文 |
| `src/features/storefront/catalog.ts`、`src/features/storefront/productDetail.ts`、`src/features/search/index.ts`（`getRelatedStored`）、`src/features/cart/cart.ts`（`resolveCart`） | 把 `locale` 传入数据层 | 目录、详情（含 JSON-LD）、相关商品、购物车按语言读名称 |
| `src/pages/products/[slug].astro`、`categories/[slug].astro`、`pages/[slug].astro`、`search.astro`、`cart.astro`、`partials/cart.astro`、`express.astro` | 传 `locale` 给读取函数；搜索结果叠加 zh 名称 | 同上；订单入库名称不变（checkout/api 不传 locale） |
| `src/features/products/ProductForm.astro`、`src/features/products/form.ts`、`src/features/categories/CategoryForm.astro`、`src/features/categories/form.ts`、`src/pages/api/admin/categories*.ts` | 后台「中文 / Chinese」字段组；解析与写入 | 2b 后台录入 |
| `src/pages/admin/pages/[id]/edit.astro`、`src/pages/admin/navigation.astro`、`src/pages/api/admin/navigation.ts` | 页面编辑器加中文标题/正文（预览走同一服务端渲染端点）；菜单项编辑与新增加中文标签 | 同上 |
| `scripts/seed-storefront-states.sh`、`scripts/seed-zh-content.sql`（新增） | 本地种子加中文内容（Sample Tee/Mug、Apparel、About、菜单标签） | 截图要能看到中文内容 |
| `migrations/0041_sale_price_and_reviews.sql`（新增） | `products.compare_at_price`、`product_variants.compare_at_price`（可空 INTEGER）；`reviews` 表（UNIQUE(order_id, product_id)、rating CHECK 1–5、status 默认 pending）及索引 | ADR-002 §1/§2，只增不改 |
| `src/features/ids/publicId.ts` | `PUBLIC_ID_PREFIXES` 增加 `review: 'rev'` | 评价的 `rev_` 公开 ID（后台接口不收数字行 ID） |
| `src/features/products/db.ts` | `Product`/`ProductFields` 加 `compare_at_price` 与卡片专用列；`createProduct`/`updateProduct` 写入；新增 `listCatalogProducts`/`countCatalogProducts`（LEFT JOIN 评分聚合 + 筛选子句），`listProducts`/`countProducts` 不变 | 促销价；店面卡片评分与筛选，批量读取方（sitemap/llms/API）不受影响 |
| `src/features/products/form.ts`、`src/features/products/ProductForm.astro`、`src/features/products/variants.ts`、`src/pages/admin/products/[id]/edit.astro`、`src/pages/api/admin/products/[id].ts` | 后台加「Compare-at price」字段（商品与规格行 `v_compare`），保存前校验必须高于现价；规格读写 `compare_at_price`；`validateVariantCompareAt` 在首次写入前运行 | ADR-002 §1 |
| `src/features/categories/db.ts` | `productsInCategory`/`countProductsInCategory` 接受可选筛选子句，列表带卡片列（LEFT JOIN 聚合）；占位符由 `?1..?3` 改为顺序 `?` | 品类页筛选与评分，不做 N+1 |
| `src/features/storefront/catalog.ts`、`models.ts`、`productCard.ts`、`productDetail.ts` | 目录用 `listCatalogProducts` 并解析筛选；排序/分页链接保留筛选；`CatalogPageModel.filters`；卡片 `compareAtPrice/savings/onSale/rating`；详情 `compareAtPrice/savings/onSale/rating/reviews`、规格原价、`purchase.maxQty`；相关商品用 `withCardExtras` | ADR-002 §1–4 |
| `src/features/storefront/controls/ProductPurchaseForm.astro` | 加数量输入 `qty`；规格行显示原价并带 `data-compare-at` | ADR-002 §1/§4 |
| `src/features/storefront/controls/{CatalogFilters,StoreRating,ProductReviews,CartQtyStepper}.astro`、`src/features/storefront/{filters,qty}.ts`、`src/features/reviews/*`、`src/features/pages/faq.ts`、`src/features/products/salePrice.ts`（新增，本店文件） | 筛选/评分/评价/步进器控件与纯模块 | ADR-002 |
| `src/features/products/ProductList.astro`、`src/pages/products/index.astro`、`src/pages/categories/[slug].astro` | `/products` 与品类页渲染筛选栏（`.catalog-layout` 包装）；有筛选时 `noindex,follow`（canonical 本就不含查询串）；排序/分页保留筛选 | ADR-002 §3 |
| `src/pages/search.astro` | 卡片用 `withCardExtras` 补评分/促销列（一次查询） | 搜索卡片评分 |
| `src/pages/products/[slug].astro` | 详情页下方渲染已通过评价；价格脚本更新所选规格的原价/省额（`[data-compare-at-display]`、`[data-savings-display]`） | ADR-002 §1/§2 |
| `src/pages/api/cart.ts`、`src/features/cart/cart.ts` | add 接受 `qty`，按库存与上限钳制（`addedQty`）；update 优先读 `step`（−/+ 按钮），否则 `qty`；上限常量取自 `storefront/qty.ts` | ADR-002 §4。按钮不能也叫 `qty`，否则与数字框冲突 |
| `src/pages/cart.astro`、`src/pages/partials/cart.astro` | 更新表单换成 `CartQtyStepper`（−/+ 提交按钮，到 1/上限时禁用，「最多 N 件」）。只动数量表单，不碰支付方式按钮 | ADR-002 §4 |
| `src/layouts/Layout.astro` | 抽屉脚本 `new FormData(form, e.submitter)`，让 −/+ 按钮的值随表单提交 | 否则抽屉里点 −/+ 不带目标数量 |
| `src/pages/api/reviews.ts`（新增）、`src/pages/order/[token].astro` | 评价提交接口（订单 token → 已付款 → 商品在订单中 → Turnstile → 单条 `INSERT … ON CONFLICT DO NOTHING`）；订单页末尾独立的评价区块 | ADR-002 §2 |
| `src/layouts/AdminLayout.astro`、`src/pages/admin/reviews/index.astro`、`src/pages/api/admin/reviews/[id].ts`（新增） | 后台「Reviews」导航与审核页；通过/隐藏都清除商品与目录缓存标签 | ADR-002 §2 |
| `src/features/auth/rateLimit.ts`、`src/features/i18n/request.ts` | `/api/reviews` 入 checkout 限流桶；按同源 Referer 判断语言（重定向与评价 locale） | 防刷评价；中文订单页保持中文 |
| `src/features/pages/layouts.ts`、`markdown.ts`、`src/pages/pages/[slug].astro`、`src/pages/api/admin/pages/preview.ts` | 新增 `faq` 版式；`renderMarkdown({ faq })` 在解析后对 token 流把 `##` 段落变为 `<details><summary>`；店面与后台预览共用 `layoutRenderOptions()`；`html:false` 不变 | ADR-002 §5 |
| `src/features/i18n/messages/en.ts`、`zh.ts` | 文件末尾新增一段 ADR-002 文案键（促销、评分、评价、筛选、数量） | 双语 |
| `test/storefront/productDetailLoader.test.ts`、`test/storefront/productDetail.test.ts` | 加载器测试 mock 评价读取；表单测试的「不得出现数字 value」断言排除新的 `qty` 输入 | 加载器多了评价读取；数量框默认 value=1 是 ADR 的新行为，其余数字值仍禁止 |
| `src/features/seo/jsonld.ts`、`src/features/seo/sitemap.ts`、`src/components/JsonLd.astro`（新增，本店文件） | 纯函数：Product/BreadcrumbList/ItemList/Organization/WebSite 的 JSON-LD 构建、`<` 转义序列化；sitemap 渲染（lastmod、xhtml 备选） | ADR-002 §6；带单测 |
| `src/features/storefront/productDetail.ts`、`src/features/storefront/models.ts` | JSON-LD 改由 `buildProductJsonLd` 生成（本地化 url/inLanguage、brand、sku、全部图片、AggregateOffer、可选 rating），`ProductSeoModel.jsonLd` 由字符串改为对象数组（含 BreadcrumbList）；选项加 `storeName`、`rating?` | ADR-002 §6；评分输入仅留口，不接线 |
| `src/pages/products/[slug].astro`、`categories/[slug].astro`、`pages/[slug].astro`、`index.astro` | 经 Layout `head` 插槽输出 JSON-LD：面包屑、品类 ItemList、首页 Organization + WebSite(SearchAction) | 同上 |
| `src/pages/sitemap.xml.ts`、`src/pages/sitemap.xml.test.ts`、`src/features/pages/db.ts` | `sitemapLocs` 改为 `sitemapEntries`（无前缀路径 + 可选 lastmod）；每个 URL 输出 en/zh-Hans 两条并带 xhtml 备选与 x-default；`listPublishedPageDates` 供页面 `updated_at`（商品/品类无该列，省略 lastmod） | 同上 |
| `src/features/auth/formOrigin.ts`、`formOrigin.test.ts` | `POST /api/reviews` 在 `Origin` 缺失或为 `null` 时放行（真实 Origin 不同仍 403） | 订单页 `Referrer-Policy: no-referrer`，浏览器提交表单发 `Origin: null`；隐藏字段 token 即凭证，路由不使用 cookie 权限 |
| `src/pages/api/reviews.ts`、`src/features/reviews/outcome.ts`、`ReviewForm.astro` | 表单带隐藏 `locale`（白名单，未知值为 en，缺省回退中间件语言）；重定向与存储的 locale 均取它，跳回 `/zh/order/<token>?review=…` | 无 Referer，原先按 Referer 判断语言失效 |
| `src/features/storefront/controls/ProductPurchaseForm.astro`、`src/pages/express.astro`、`src/pages/checkout.astro`、`src/pages/api/checkout.ts` | 立即购买带 `qty`（无规格时加购与立即购买合并为一个表单）；express、checkout 页与 `/api/checkout` 的 buy-now 用 `clampQty` 按库存与上限钳制，并一路携带到支付 | 立即购买原先写死数量 1 |
| `src/pages/api/cart.ts`、`src/features/storefront/qty.ts` | update/step 经 `updatedQty` 钳制到该行库存与上限；已不存在的行被移除 | 与「最多 N 件」提示一致，防止超卖数量 |
| `src/features/storefront/filters.ts`、`catalog.ts`、`src/pages/products/index.astro`、`categories/[slug].astro` | 价格/库存筛选按「有效价格/有效库存」（有效规格的最低价、任一规格有货，否则取商品自身列）；`min`/`max` 接受小数（受币种小数位限制）；`min=0` 视为无筛选；解析需传 `currency` | 变体商品的 `products.price_cents/stock` 不是卡片所示的值 |
| `src/features/reviews/sql.ts`、`db.ts`、`src/features/products/db.ts`、`src/features/storefront/productCard.ts` | 卡片额外列加 `variant_min_price`、`variant_in_stock_count`；有规格时卡片显示最低规格价、有货按规格判断 | 与详情页表头及筛选同一规则 |
| `src/features/seo/jsonld.ts`、`src/features/storefront/productDetail.ts` | AggregateOffer 的 low/high 价取有货规格，全部无货时回退全部有效规格（`offerPricesCents`） | 价格区间应反映当前可买的规格 |
| `src/features/i18n/messages/en.ts`、`zh.ts` | 新增键 `filter.close`（「关闭筛选」），供 qiwu 主题的筛选底部表单关闭按钮使用 | 主题模板只能通过 `t()` 取文案，现有键里没有「关闭筛选」 |
| `src/pages/partials/cart.astro` | 抽屉里商品缩略图链接加 `aria-label={l.product.name}` | 图片 alt 为空，链接没有可访问名称（axe `link-name`），主题 CSS 无法修复 |
| `src/features/products/sort.ts`、`src/features/storefront/catalog.ts`、`src/pages/categories/[slug].astro` | 新增 `storeOrderByClause`：店面按价格排序时用有效价格（有规格取最低有效规格价），其余排序沿用 `orderByClause` | 与卡片显示价、价格筛选一致（ADR-002 §3） |
| `migrations/0050_pending_pay_url.sql`（新增） | `pending_payments.pay_url TEXT`，可空 | ADR-003：微信支付 Native 的 `code_url` 要从下单保存到 /pay 页多次刷新；编号从 0050 起，避开并行的 0041+ |
| `src/features/payments/{methods,availability,money,device,redirectRails,clients,testConnection,secretValidation}.ts`、`paypal.ts`、`alipay.ts`、`wechatpay.ts`、`paypal/`、`alipay/`、`wechatpay/`、`crypto/`、`admin/PaymentRails.astro`、`checkout/WeChatPay.astro`（新增，本店文件） | PayPal Orders v2、支付宝开放平台、微信支付 APIv3 三个通道的适配器、纯签名/验签/解密/金额模块与单测、后台卡片、微信二维码页 | ADR-003；全部 Web Crypto，无新 npm 包 |
| `src/features/payments/index.ts` | `PaymentMethod` 移到 `methods.ts` 并扩展为 7 种；`isMethodAvailable` 委托纯函数 `methodAvailability`（按币种与凭据判断，新增 `methodStatus` 返回原因）；`enabledMethods`/`offeredMethods`/`hasRealMethod` 覆盖新通道；`getPaymentProvider` 加 paypal/alipay/wechatpay，并按模式选 Stripe 或直连 | ADR-003 通道接入点 |
| `src/features/payments/provider.ts` | `CreateCheckoutParams` 加 `userAgent`/`clientIp`；端口加可选 `confirmPayment(ref)`；新增三个通道的 TTL 常量 | 移动端判断、微信 H5 需要买家 IP；「通知不可信，重新查询为准」的统一入口 |
| `src/features/payments/stripe.ts` | `createStripeProvider` 加 `rail`/`wallets` 选项；新增纯函数 `stripeMethodParams`（钱包关闭时 `allowed_payment_method_types=['card']`（Stripe 23 起取代 `payment_method_types`） + `wallet_options.link.display='never'`；支付宝 `['alipay']`；微信 `['wechat_pay']` + `client='web'`） | ADR-003 §1：钱包开关与 Stripe 模式的支付宝/微信 |
| `src/features/payments/lightning/pending.ts` | `PendingPayment.pay_url`、`createPendingPayment` 写 `pay_url` | 配合迁移 0050 |
| `src/features/payments/checkout/settle.ts` | 新增 `settleRailOnLoad`：/pay 页加载时向服务商查询并走同一条幂等入账路径 | 微信支付二维码页的轮询与入账 |
| `src/features/secrets/store.ts` | `SecretName` 新增 13 个：`paypal_client_id/_client_secret/_webhook_id`、`alipay_app_id/_private_key/_public_key`、`wechat_mchid/_appid/_serial_no/_private_key/_apiv3_key/_platform_public_key/_platform_public_key_id` | ADR-003 §2：凭据进加密密钥库 |
| `src/features/settings/db.ts` | `SettingKey`/`StoreSettings` 加 `stripe_wallets`、`paypal_mode`、`alipay_mode`、`alipay_env`、`wechatpay_mode`、`wechatpay_h5`；`paymentProvider` 类型扩展为 `PaymentMethod`；支付宝/微信模式未选时为 null（该通道保持关闭，避免已有 Stripe 的店铺凭空多出按钮） | ADR-003 设置项 |
| `src/features/auth/formOrigin.ts`、`formOrigin.test.ts` | `POST /api/webhook` 与 `/api/webhook/<rail>` 不再受表单 Origin 检查（单测钉住范围） | 支付宝回调是 `application/x-www-form-urlencoded` 且无同源 Origin，原逻辑会 403（OpenNode 同理）；这些路由靠服务商签名认证，不用 cookie |
| `src/features/orders/filter.ts`、`filter.test.ts` | 订单筛选加 PayPal/Alipay/WeChat Pay；测试里「不在白名单的方法」示例从 `paypal` 改为 `bitcoin`（断言含义不变，PayPal 现在是合法方法） | ADR-003 |
| `src/features/orders/reservations.ts` | `reserveInventory` 的 `paymentMethod` 参数类型改为 `PaymentMethod` | 新通道的库存占用 |
| `src/features/shipping/destination.ts` | 收货国家预选器对所有「由 Stripe 托管」的通道（含 Stripe 模式的支付宝/微信）显示 | 这些通道共用 Stripe 托管页，需要同样的目的地选择 |
| `src/pages/api/checkout.ts` | 校验未配置通道用 `isPaymentMethod`；站内收货地址通道改用 `collectsShippingInApp`/`hostedByStripe`；新通道的预占库存 TTL；成功/取消 URL 带 `/zh` 前缀；向适配器传 UA 与 IP | ADR-003；ADR-001 §3 |
| `src/pages/api/webhook/[provider].ts` | `METHODS` 覆盖新通道；PayPal/支付宝/微信失败一律 401 且不带原因；支付宝成功回复纯文本 `success`，微信回复 JSON；Stripe 模式的支付宝/微信该路径返回 404 | ADR-003 §6：回调失败即关闭 |
| `src/pages/api/payments/paypal/return.ts`（新增） | PayPal 买家返回路由：校验 pending 行与访客令牌，经 `confirmPayment` 抓取并入账，幂等 | ADR-003 §3 PayPal |
| `src/pages/checkout.astro` | 站内收货步骤的通道集合加 paypal/alipay/wechatpay；Stripe 托管的支付宝/微信重定向回购物车；新通道库存 TTL；传 UA/IP | 这三个通道无法在自己的页面收地址 |
| `src/pages/cart.astro`、`src/pages/express.astro` | 按钮文案表加 3 个通道；express 的国家选择对 Stripe 托管通道显示 | ADR-003 §1 |
| `src/pages/pay/[publicId].astro` | 识别 `wechatpay` 待付款：加载时 `settleRailOnLoad`，渲染 `WeChatPay.astro` | 微信 Native 二维码页 |
| `src/pages/payment-setup.astro` | 加 PayPal/支付宝/微信的设置指南 | 未配置通道保持「去设置」 |
| `src/pages/order/[token].astro`、`src/pages/admin/orders/[id].astro` | 支付方式标签表加 3 项 | 显示渠道 |
| `src/pages/admin/settings.astro` | Payments 区：默认通道下拉与开关覆盖新通道；Stripe 卡片加钱包开关与 webhook 地址；新增 PayPal/支付宝/微信卡片（`PaymentRails.astro`）；`save_paypal/alipay/wechatpay`（保存前校验密钥格式）与 `test_payment`（测试连接）动作；一次性提示可显示测试结果 | ADR-003 §2 |
| `src/features/i18n/messages/en.ts`、`zh.ts` | 新增支付通道按钮、设置指南、微信二维码页、订单支付方式文案；Stripe 按钮改为「Card · Apple Pay · Google Pay / 银行卡 · Apple Pay · Google Pay」 | ADR-003 §1；ADR-001 §4 |
| `src/features/payments/index.ts`、`methods.ts`、`src/pages/admin/settings.astro` | 演示结账在任一真实通道可用后自动对买家隐藏（除非店主把演示设为默认）；策略抽成纯函数 `withDemoPolicy` 并有单测 | 上游「演示永远可用」会让正式店铺的顾客下免费测试单 |
| `src/features/payments/enabled.ts`、`index.ts` | `enabledMethods` 的纯逻辑抽到 `computeEnabledMethods`/`isMethodEnabled`（带单测）；`index.ts` 新增 `isMethodEnabled` | 结账页、`/pay`、`/api/checkout` 用同一条「已启用通道」规则，停用或被隐藏的通道（含演示）不能靠网址直达 |
| `src/pages/checkout.astro`、`src/pages/pay/[publicId].astro`、`src/features/payments/checkout/settle.ts`、`src/pages/api/checkout.ts` | 要求通道在 `enabledMethods` 内；演示 POST/`settleDemoCheckout` 在写订单前再校验；被拒回购物车并带本地化错误 | 安全审查 S1：`GET /checkout?method=demo` 会自动提交并记一笔无人付款的已付订单 |
| `src/pages/api/webhook/[provider].ts`、`src/features/payments/callbacks.ts` | 路由改为薄壳，判定逻辑移入纯模块：回调正文 64 KiB 上限（413）、已验签但查询未确认时回复非成功让服务商重发、金额不符告警 | 安全审查 B1：确认查询失败也回 `success` 会丢失已付订单；同时让路由逻辑可测 |
| `src/pages/order/[token].astro` | 未入账时对 PayPal/支付宝/微信按每行节流主动查单入账；自动刷新有上限，之后显示「仍在确认」与手动刷新链接 | 支付宝等直连通道缺少买家侧确认（S3）；避免永远轮询 |
| `src/pages/api/payments/paypal/return.ts` | 过期不抓取并提示；拒付（422）回 PayPal 批准页或购物车 | S2、S5 |
| `migrations/0051_pending_rail_state.sql`、`src/features/payments/lightning/pending.ts`、`checkout/settle.ts` | `pending_payments` 增加 `last_checked_at`、`capture_attempts`；`claimProviderCheck` 节流、`pendingExpired`、`bumpCaptureAttempts`；`settleRailOnLoad` 每行至多每 12 秒查询一次 | 4 秒轮询不应变成每次都打服务商接口；拒付后换新的 PayPal-Request-Id |
| `src/features/orders/db.ts` | 入库币种统一小写 | Stripe 小写、新通道大写，统一后任何币种比较/分组都不分大小写出错 |
| `src/features/payments/secretValidation.ts`、`src/pages/admin/settings.astro`、`src/features/payments/admin/PaymentRails.astro` | 保存时真正 `importKey` 校验 RSA 密钥并明确拒绝证书；支付宝/微信 Mode 增加默认「未启用」选项，保存卡片不再悄悄启用；切换 Mode 的警告与保存提示 | 审查：避免首位顾客付款时才发现密钥不可用，避免未选择的通道被误启用 |
| `src/features/payments/checkout/WeChatPay.astro` | 「返回购物车」链接显式加语言前缀 | 不依赖 HTMLRewriter 的隐式改写 |
| `src/features/i18n/messages/en.ts`、`zh.ts` | 新增 `checkout.err.methodUnavailable`、`pay.paypal.expired/declined`、`order.stillConfirmingTitle/Body`、`order.checkAgain` | 上述新提示，中英文齐备 |
| `.github/workflows/verify.yml`、`.github/workflows/deploy.yml` | 触发方式改为只有 `workflow_dispatch`：推送、合并、PR 都不再自动运行，校验与部署都由店主手动启动（deploy 仍只对 `main` 生效） | 用户要求「不要合并就自动执行 CI，所有执行都由用户手动执行」；店主的 CI 统一在 `readori/test-env-setup` 中手动运行，本仓库的工作流保留给开源用户 |
| `migrations/0052_order_disputes.sql` | 新增 `order_disputes` 表（UNIQUE `(provider, provider_dispute_id)`），纯加法 | ADR 补充决定：争议同步 |
| `src/features/disputes/*`（新增：`db`、`sync`、`normalize`、`email`、`notify`、`DisputePanel.astro` 及单测） | 争议单语句 upsert（按事件时间单调）、关联订单、输掉且资金被扣回时并入退款对账、店主邮件、后台面板 | 同上；上游完全不处理争议 |
| `src/features/payments/provider.ts` | `WebhookResult` 增加 `disputeSync`，新增 `DisputeSyncInput`/`DisputeStatus` 类型 | 争议事件走与 `refundSync` 同样的端口 |
| `src/features/payments/stripe.ts` | `verifyWebhook` 识别 `charge.dispute.*` 事件并归一化 | 争议同步 |
| `src/features/payments/paypal.ts`、`paypal/api.ts`、`paypal/client.ts` | 处理 `PAYMENT.CAPTURE.REFUNDED/REVERSED` 与 `CUSTOMER.DISPUTE.*`（验签后回查）；`ACTIONABLE_EVENTS` 扩充；纯函数 `computePayPalRefundTotal`、`captureIdFromEvent`、`captureAmountMinor`；客户端增加 `getCapture`、`getDispute`；`findSessionIdForPayment` 兜底旧订单 | PayPal 后台发起的退款与争议自动同步 |
| `src/features/payments/callbacks.ts` | Stripe 路径的 `record` 失败显式回 500；PayPal 路径注释说明 refund/dispute 复用同一条 record；其余不变 | 持久化失败让服务商重试 |
| `src/features/orders/recordWebhook.ts` | 退款事件后继续处理 `disputeSync`；会话查找抽成 `sessionLookup`；争议冲回（REVERSED）不发「已退款」客户邮件；争议打开通知店主 | 争议同步 |
| `src/features/orders/filter.ts`、`filter.test.ts` | 新增 `disputed` 筛选（`?dispute=disputed`，固定 EXISTS 子查询）；解析结果多一个字段，两条断言随之加上 `disputed` | 订单列表「Disputed」筛选 |
| `src/pages/admin/orders/index.astro`、`[id].astro` | 列表筛选项、争议徽标与「未匹配争议」提示；详情页加 `DisputePanel` | 后台可见争议 |
| `src/features/refunds/RefundPanel.astro` | PayPal 订单也显示 Refund 按钮；新增复核原因文案 `dispute_funds_reinstated` | PayPal 退款通知同步后，按钮与 webhook 共用绝对总额，只计一次 |
| `package.json`、`test/integration/disputes.mjs` | `test:integration` 加入争议与 PayPal 退款同步的集成测试 | 对真实 D1 验证 |
| `docs/PAYMENTS.md` | 退款与争议同步的事件清单、处理规则、沙箱验证项 | 店主配置依据 |
| `src/features/payments/admin/PaymentRails.astro`、`src/pages/admin/settings.astro` | PayPal/Stripe webhook 提示文字补上退款与争议事件 | 与 `docs/PAYMENTS.md` 一致 |
| `README.md`（重写）、`README.zh-CN.md`、`docs/REFERENCE.md`（新增） | README 改为本店的简短首页（目录内链、功能、快速开始、部署、收款、双语、开发、文档索引），另有中文版；上游 README 的技术参考原文（从 Scaffold a store 到 Cost）整体移到 `docs/REFERENCE.md` 并加目录。代码与配置注释中的「README → X」改指 `docs/REFERENCE.md → X`（`src/middleware.ts`、`src/config.ts`、`src/pages/admin/products/index.astro`、`wrangler.template.jsonc`、`wrangler.jsonc`、`AGENTS.md`） | 用户要求：README 太长影响体验，需要内链目录和中文版 |
| `package.json`、`package-lock.json` | `typescript` 退回 `^6.0.3`（Dependabot 已把它升到 7）；保留 Dependabot 升级后的 `stripe ^23.2.0` | `@astrojs/check` 的 peer 依赖只接受 `typescript ^5 \|\| ^6`，升到 7 后 `npm ci` 报 ERESOLVE，CI 与部署都会在安装这一步失败 |
| `.github/dependabot.yml` | `ignore` 掉 `typescript` 的大版本升级 | 同上；等 `@astrojs/check` 支持 TypeScript 7 后再去掉 |
| `src/pages/search.astro`、`src/pages/categories/[slug].astro` | `ProductCard` 的 `locale` 改用展开写法 `{...{ card, index: i, locale }}` 传入 | `locale` 只是 qiwu 主题声明的可选属性；上游主题的 Props 没有它，直接写属性会让 CI 主题矩阵（default/studio/market 的 `astro check`）报类型错误 |
| `test/storefront/i18n.test.ts` | 只在当前主题是 qiwu 时运行（`describe.skipIf`） | 翻译后的店面外框（语言切换、中文标签）是 qiwu 主题的功能；上游主题保持英文且不改动，主题矩阵不应要求它们 |
| `.github/dependabot.yml`（再次） | `open-pull-requests-limit: 0`：不再自动开版本升级 PR 和分支 | 用户要求仓库只保留 `main`，不要多余的分支与合并请求；依赖升级改为手动进行并先过 `npm run verify` |
