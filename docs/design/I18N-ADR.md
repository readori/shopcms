# ADR-001 中英双语（i18n）

状态：已采纳（总指挥，2026-12-05）。背景：用户选定「中英双语」。minshop 上游没有 i18n 层，`<html lang="en">` 写死，界面文案散落在上游页面与控件里。

## 决定

1. **语言与 URL**
   - `en` 是默认语言，留在根路径，现有 URL 一个都不变（AGENTS.md 不变量 9）。
   - `zh` 用 `/zh` 前缀，例如 `/zh/products/<slug>`。html `lang` 与 hreflang 都用 `zh-Hans`。
   - 不按 Accept-Language 自动跳转，那样会破坏缓存与抓取。改为页头放语言切换链接。
2. **路由：中间件剥前缀，只对白名单生效**
   - `src/middleware.ts` 先判断 `/zh` 前缀，设 `locals.locale = 'zh'`，再把请求改写到去掉前缀的路径。
   - 白名单只含店面页面：`/`、`/products*`、`/categories*`、`/pages/*`、`/search`、`/cart`、`/checkout*`、`/account*`、`/order/*`、`/pay/*`、购物车抽屉用的 `/partials/*`，以及 404。
   - `/zh/admin*`、`/zh/api/*`、`/zh/images/*` 等一律返回 404。
   - 后台鉴权、跨站表单检查、缓存头与缓存标签全部按**剥离后的路径**判断，所以前缀不可能绕过后台鉴权。必须有单元测试钉住这一点。
3. **站内链接加前缀**
   - 中文 HTML 响应在中间件里用 Workers 原生 `HTMLRewriter` 给站内 `a[href]` 和 `form[action]` 加 `/zh`。
   - 重定向的 `Location` 头同样处理。
   - 判断逻辑是纯函数 `localizeHref()`，有单测。排除外链、`#`、`/_astro`、`/images`、`/api`、`/admin`、`/cdn-cgi`、`/licenses` 和静态文件。
   - 这样就不用改动几十处构造 href 的代码。
4. **文案**
   - 新增 `src/features/i18n/`：`locales.ts`（定义与 `getLocale`）、`messages/en.ts`、`messages/zh.ts`（类型上必须覆盖 en 的全部键）、`t()`。都是纯模块，不导入 `cloudflare:workers`。
   - 上游控件若有标签 prop，就由主题传译文；没有的才在控件内读 locale。
   - 价格仍是全店单一币种，只按 locale 格式化（不变量 7）。
5. **SEO**（Layout 一次改到位）
   - `<html lang>`。
   - `link rel=alternate`：en、zh-Hans、x-default（指向 en）。
   - `og:locale` 与 `og:locale:alternate`。
   - 按语言给出 canonical。
   - 新增 `noindex` prop，用于 search、cart、checkout、account、order、pay、404。
   - 新增 head 插槽，供后续把 JSON-LD 移进 `<head>`。
6. **缓存**：中文页按自己的 URL 缓存，缓存标签与英文页相同，所以一次清除同时作废两种语言。
7. **分期**
   - 2a（本里程碑）：上述基础设施、界面文案双语、语言切换、SEO head。商品、品类、页面**内容**暂时单语言，中文页显示商家录入的原文。
   - 2b：内容翻译（新增迁移 `*_translations` 表、后台录入、搜索按语言分词、sitemap 加 hreflang 备选）。
   - 不做：按语言切换币种。

## 后果

- 本仓库在 `Layout.astro`、`middleware.ts`、店面页面和控件上与上游 minshop 分叉。所有分叉记录在 `docs/UPSTREAM-DIVERGENCE.md`，合并上游时逐条核对。
- 改上游代码的工作由新代理 `fullstack-dev` 负责。主题仍归 `frontend-dev`。
