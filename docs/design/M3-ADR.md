# ADR-002 M3：延期的 V1 组件与 SEO 增强

状态：已采纳（总指挥，2026-12-06）。前置：ADR-001（双语）2a/2b 已完成。
范围（用户确认）：
1. 商品卡上的评分与促销价。
2. 筛选侧栏。
3. 数量步进器。
4. FAQ。
5. SEO 增强（结构化数据补全、面包屑、品类列表、首页站点信息、sitemap 更新日期与语言备选）。

上游 minshop 没有评价、原价或店面筛选，所以本 ADR 同时扩展数据模型。所有上游改动记入 `docs/UPSTREAM-DIVERGENCE.md`。

## 1. 促销价（原价划线）

- **迁移**：
  - `products.compare_at_price INTEGER`，可空，最小货币单位（不变量 7）。
  - `product_variants.compare_at_price INTEGER`，可空。
- **规则**：只有 `compare_at_price > 当前价` 才算促销，否则视为没有原价。后台保存时，若填了原价且不大于现价，返回表单错误。
- **模型**：
  - `ProductCardModel` 加可选 `compareAtPrice`（已格式化）和 `savings`（已格式化差额）。两者都在 model 构造处用 `formatPrice()` 计算，模板不算钱。
  - 有规格的商品：卡片价格区间沿用现有逻辑；只要任一规格在促销，卡片就显示「促销」徽章，但不划线区间。
  - 详情页切换规格时显示该规格的原价。
- **SEO**：`Offer.price` 永远是实际售价。不输出虚构的「原价」字段。

## 2. 评价与评分（只收真实购买者）

**原则**：评分只来自真实订单的买家，并由店主审核后公开。不允许后台手工新建评价，也不导入，以免与 Google 结构化数据政策冲突。

- **迁移** `reviews`：
  - 字段：`id`、`product_id`、`order_id`、`rating`（1–5 的 CHECK 约束）、`author_name`（≤ 60）、`body`（≤ 2000，可空）、`locale`、`status`（`pending|approved|hidden`，默认 `pending`）、`created_at`、`moderated_at`。
  - 约束：`UNIQUE(order_id, product_id)`。
  - 索引：`(product_id, status)`。
- **提交**：
  - 入口只在已付款订单的确认页 `/order/<token>`（持有 token 即买家，不变量 9 的单数路径）。每个已购、尚未评价的商品显示一个表单：星级单选（原生 radio，无 JS 可用）、昵称、内容。
  - 提交到 `POST /api/reviews`。服务端校验：
    - token 有效且订单已付款（不变量 2）。
    - 该商品在订单行里。
    - 评分是整数 1–5，长度在上限内。
    - 配置了 Turnstile 时校验 Turnstile。
  - 用 `INSERT … ON CONFLICT DO NOTHING` 防止重复提交。整条写入是一条 SQL，不允许先查后写。
  - 不记录也不展示邮箱。正文按纯文本输出，转义，不渲染 Markdown 或 HTML。
- **审核**：
  - 新增 `/admin/reviews`：列表（状态筛选），可通过、隐藏；在 AdminLayout 加导航项。
  - 变更走 `/api/admin/reviews/*`，受后台鉴权保护。
  - 通过与隐藏都要清除该商品的缓存标签。
- **展示**：
  - 聚合只统计 `approved`。
  - 列表与目录用一次 `LEFT JOIN (SELECT product_id, AVG(rating), COUNT(*) … GROUP BY product_id)` 取聚合，不能 N+1。
  - `ProductCardModel.rating?: { value: number; count: number }` 只在 count ≥ 1 时存在。
  - 详情页显示评分摘要，以及最新的 10 条已通过评价（昵称、星级、日期、正文）。
  - 只读星级组件的无障碍名称为「4.8 分，共 12 条评价」，en 为 "Rated 4.8 out of 5 from 12 reviews"。
- **SEO**：只有在已通过评价 ≥ 1 时，才输出 `aggregateRating` 与最多 10 条 `review`，数值全部来自数据库。

## 3. 店面筛选侧栏

- **适用页面**：`/products` 与 `/categories/<slug>`。
- **参数**（GET，白名单）：
  - `min`、`max`：主单位整数，服务端用 `minorUnitsPerMajor()` 换算。
  - `stock=in`。
  - `cat`：只在 `/products`，可多值，取品类 slug。
- **安全**：SQL 片段固定、值全部绑定。参照 `features/products/filter.ts` 的写法，新建 `features/storefront/filters.ts` 纯模块并附单测。列表与计数共用同一子句。
- **组合**：排序与分页链接保留筛选参数，改变筛选时回到第 1 页。
- **模型**：`CatalogPageModel.filters`，包括：
  - 可选项：品类列表与当前价格范围。
  - 已选条件 chips，每个附带「去掉此条件的 URL」。
  - 「清除全部」URL。
  - 结果数。
- **UI**：
  - 桌面左侧栏是一个 GET `<form>`。
  - 手机上同一个表单放进 `<dialog>` 底部表单，由「筛选」按钮打开；无 JS 时用 `<details>` 兜底。
  - 已选条件用 Input chip：是链接，命中区 ≥ 48，`aria-label`「移除 筛选：X」。
- **SEO 与缓存**：有筛选参数时 `noindex, follow`，canonical 去掉筛选参数。确认缓存键包含查询串；若不包含，筛选页不进共享缓存。

## 4. 数量步进器

- **详情页**：购买表单加 `qty`（input type=number，1..min(库存, CART_QTY_MAX)）。`/api/cart` 的 add 动作接受 `qty`，并按库存与上限钳制。
- **购物车页与抽屉**：每行一个步进器。
  - 「−」与「+」都是同一个更新表单里的 submit 按钮（`name="qty" value="n±1"`），无 JS 也能用。
  - 到 1 时「−」改为移除确认，或者禁用（由 design-lead 定，默认禁用，另有删除按钮）。
  - 到上限时「+」禁用，并显示「最多 N 件」。
  - 中间的输入框保留原有的手动输入加更新。
- **规格**：总高 48，左右按钮 48×48，见 V1-SPEC §2-7。

## 5. FAQ 手风琴

- 新增页面版式 `faq`：在 `PAGE_LAYOUTS` 加一项。
- 渲染时，在同一个服务端 `renderMarkdown()` 之后做 token 级变换：每个 `##` 标题及其后的内容，直到下一个 `##`，变成 `<details><summary>`。`html: false` 不变（不变量 11），店面与后台预览共用同一份结果。
- 样式：摘要行高 56，chevron 旋转 200ms，`interpolate-size` 展开，并尊重 reduced-motion。
- 不输出 FAQPage 结构化数据：Google 自 2023 年起只对政府与医疗站点展示 FAQ 富结果，对本店没有收益。

## 6. SEO 增强（seo-engineer）

- **商品 JSON-LD**，按语言输出，`inLanguage` 用 en 或 zh-Hans，url 用带语言的 canonical：
  - `brand`（店名）。
  - `sku`。
  - `image`：全部图片的绝对 URL。
  - 价格：有规格时用 `AggregateOffer`（lowPrice、highPrice、offerCount），否则用 `Offer`。
  - `availability`。
  - `aggregateRating` 与 `review`：仅按 §2 的条件输出。
  - 构建函数是纯函数，带单测。评分作为可选输入，没有就不输出。
- **其他结构化数据**：
  - 商品页、品类页、内容页输出 `BreadcrumbList`。
  - 品类页输出 `ItemList`（当前页商品）。
  - 首页输出 `Organization`（name、url、logo）与 `WebSite` + `SearchAction`（指向本语言的 `/search?q=`）。
- **sitemap**：
  - 加 `lastmod`，取 `updated_at`，没有就省略，不伪造。
  - 每个 URL 加 `xhtml:link` 的 en、zh-Hans、x-default 备选，同时列出中文 URL。
  - 只收白名单内的可索引页面。
- 所有 JSON-LD 都用 `<script type="application/ld+json">` 放进 Layout 的 head 插槽，并转义 `</`。

## 分工与顺序

1. **并行**：
   - fullstack-dev：§1–5 的数据、路由、后台与模型。
   - seo-engineer：§6，在独立 worktree 中进行。它的评分输入先以可选参数留口。
2. frontend-dev：qiwu 主题中的卡片评分与促销、价格块、筛选栏与底部表单、chips、步进器、评价区、FAQ 样式。
3. 并行验收：
   - code-reviewer：重点是评价提交接口、筛选 SQL、缓存。
   - qa-a11y：中英文 × 桌面与手机。
   - 每个新纯模块都要有单测。
4. 总指挥：整合，跑 `npm run verify` 与双语 QA，合并。
