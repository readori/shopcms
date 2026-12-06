# 与上游 minshop 的分叉记录

上游基线见 `.minshop-upstream`。合并上游时逐条核对；只记录对**上游拥有的文件**的修改（`src/themes/qiwu/`、`docs/`、`.claude/` 是本店自有，不记）。

| 文件 | 改了什么 | 为什么 |
| --- | --- | --- |
| `.github/workflows/publish-create-minshop.yml` | 删除 | 上游发布 npm 脚手架用，本店不需要 |
| `.github/workflows/deploy.yml` | 新增 | 推送 main 自动校验、迁移、部署 |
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
