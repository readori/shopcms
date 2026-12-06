# V1 暖调水粉 · 组件规格（定稿基线）

## 1. Token 增补（写入 tokens.css，全部 CSS 自定义属性）
颜色沿用现有 tokens.css，并补：
--md-sys-color-tertiary: light-dark(#B93D12,#FF9A78)（=promo-text，改名统一）
--md-sys-color-error: light-dark(#B3261E,#F2B8B5); --md-sys-color-on-error: light-dark(#FFFFFF,#601410)
--md-sys-color-error-container: light-dark(#F9DEDC,#8C1D18); --md-sys-color-on-error-container: light-dark(#410E0B,#F9DEDC)
--md-sys-color-success: light-dark(#2E6B3F,#9FD6AC)（库存充足/已加入）
--md-sys-color-surface-container-high: light-dark(#EFE4C8,#332B21)
--md-sys-color-inverse-surface: light-dark(#3A2C20,#F1E7D2); --md-sys-color-inverse-on-surface: light-dark(#FBF4E1,#2B1D14)（Snackbar）
状态层（叠加在内容色上的透明度）：hover .08，focus .10，pressed .10；禁用：容器 on-surface 12%，内容 on-surface 38%。
焦点环：2px solid primary，offset 2px（暗色同理），所有可交互元素 :focus-visible。

字体角色（--md-sys-typescale-*-font/size/line-height/weight）：
display-l 57/64 serif600；display-m 45/52 serif600；display-s 36/44 serif600
headline-l 32/40 serif600；headline-m 28/36 serif600；headline-s 24/32 serif600
title-l 22/28 sans500；title-m 16/24 sans500；title-s 14/20 sans500
body-l 16/24 sans400；body-m 14/20 sans400；body-s 12/16 sans400
label-l 14/20 sans500；label-m 12/16 sans500；label-s 11/16 sans500
价格专用：price-l 28/36 Inter600（详情页）；price-m 18/24 Inter600（卡片）

形状：--md-sys-shape-corner-none 0 / extra-small 4 / small 8 / medium 12 / large 16 / extra-large 28 / full 999px
用法：输入框 4（M3 outlined field 顶部 4）；徽章 6→统一改 small 8；商品图 medium 12；抽屉 large 16（贴边侧不圆）；底部表单 extra-large 28 顶角；按钮与 chip full（chip 用 small 8 ——M3 chip 为 8）。
间距：--space-1..10 = 4,8,12,16,24,32,40,48,64,96
动效：--md-sys-motion-easing-standard cubic-bezier(.2,0,0,1)；emphasized-decelerate cubic-bezier(.05,.7,.1,1)；emphasized-accelerate cubic-bezier(.3,0,.8,.15)
--md-sys-motion-duration-short2 100ms / short4 200ms / medium2 300ms / medium4 400ms / long2 500ms
prefers-reduced-motion: reduce 时所有过渡 ≤ 1ms 或改为淡入。

## 2. 组件（每个都要做全部状态：default / hover / focus-visible / pressed / disabled，适用时加 selected / error / loading）
1. 按钮 Button：Filled（primary，高 56 详情页主 CTA / 48 常规，padding 0 32/24，label-l，图标 20 间距 8）；Outlined（1px outline→品牌用 1.5px primary）；Text；Tonal（primary-container，用于「加入收藏」等次要）。loading：label 隐藏，显示 20px 环形进度，宽度不变，aria-busy。
2. 图标按钮 Icon button：视觉 40，触控 48；购物车图标带数量徽章（tertiary-container 底，on-tertiary-container 字，最小 18px，>99 显示 99+）。
3. 商品卡 Product card（非 M3 Card 包裹，平铺）：图 1:1 medium 圆角、surface-container-low 底；名称 title-m 两行截断；价格 price-m；原价划线 body-s on-surface-variant；评分星 14px primary + 评价数 label-m；促销徽章左上 12px；售罄：图片 60% 不透明 + 「已售罄」徽章（inverse-surface），按钮禁用。hover（仅指针设备）：切第二张图 + 浮出「加入购物车」Tonal 小按钮；整卡是一个链接，加购按钮独立焦点。
4. 价格块 Price：普通 / 促销（tertiary 色现价 + 划线原价 + 「省 ¥xx」徽章）/ 区间（¥68–¥128）。
5. 徽章 Badge：促销（tertiary-container）、新品（primary-container）、库存紧张「仅剩 3 件」（error-container）、售罄（inverse-surface）。全部带文字，不只靠色。
6. 规格选择 Variant chips：M3 Filter chip 语义但单选 → 用 role=radiogroup + 原生 radio + :has(:checked)。高 40（触控区 48），small 8 圆角，outline 1px outline（outline-variant 仅 1.4:1，只作装饰分割线）；选中 = secondary/primary-container 底 + 对勾图标 18；售罄 = 划线文字 + 「已售罄」小字 + disabled；带色板的规格用 24px 色点。
7. 数量步进器 Stepper：总高 48，左右 48×48 按钮（− / +），中间 input type=number 宽 56 居中 Inter600；到 1 时 − 禁用，到库存上限 + 禁用并提示。
8. 评分 Rating：只读星级 + 数字 + 评价数，aria-label「4.9 分，共 128 条评价」。
9. 搜索框 Search：高 48，full 圆角，surface-container 底，前置图标；focus 时 outline 2px primary；有内容显示清除按钮。
10. 文本框 Text field（M3 Outlined）：高 56，标签浮动；error：outline error + 辅助文字 + 图标；:user-invalid 触发；订阅框 = 文本框 + Filled 按钮同高。
11. 顶部导航 Top app bar（桌面）：高 72，Logo + 4 个导航 + 搜索 + 账户 + 购物车；滚动后背景变 surface-container + 底部 1px outline-variant；当前页导航下划线 2px primary。
12. 手机底部导航 Navigation bar：高 80，5 项（首页/分类/搜索/购物车/我的），active indicator 64×32 full 圆角 primary-container，图标 24 + label-m。
13. 购物车抽屉 Cart drawer：<dialog> 右侧 420px（手机全屏底部表单），surface-container-low 底，large 圆角（左侧），scrim；顶部标题 + 关闭；免运费进度条（4px 高，primary，轨道 outline-variant，文案「还差 ¥31 免运费」，达成后变 success + 对勾）；商品行（72 图 + 名称 + 规格 + 步进器 + 删除文字按钮）；底部固定：小计 + 「去结账」Filled 56 全宽。空状态：插画 + 文案 + 「继续逛逛」。进入 emphasized-decelerate 400ms 从右滑入。
14. Snackbar：inverse-surface，body-m，可带一个文字操作「查看购物车」，4s 自动消失，role=status。
15. 筛选：桌面左侧栏（标题 title-s + 复选列表 + 价格区间），手机底部表单 dialog；已选条件用 Input chip 可删除。
16. FAQ 手风琴：<details>，摘要行高 56，title-m，右侧 chevron 旋转 200ms；interpolate-size 展开。
17. 面包屑、分页（页码链接 48×48，当前页 primary-container）。
18. 骨架屏 Skeleton：surface-container 底 + 1.2s 微光（reduced-motion 时静止）。
19. 空状态 / 错误状态：插画（水粉风小图）+ title-m + body-m + 一个按钮（错误态必须给出恢复操作）。

## 3. 无障碍
正文对比 ≥4.5:1，大字与图标 ≥3:1；触控 ≥48；所有状态不只靠颜色；键盘可达，焦点可见；动效尊重 reduced-motion；图标按钮必须有 aria-label。

## 4. 验收补充规则（QA 第 1 轮后由总指挥增补）
- 禁用态文字按 WCAG 1.4.3 豁免对比度要求；通用禁用控件沿用 M3 标准（容器 12%、内容 38% + disabled 属性）即可。商品状态类（售罄、库存不足）必须带文字或划线等非颜色提示。
- Outlined 文本框焦点用 2px primary 边框（M3 标准）视为可见焦点。
- 视觉尺寸 < 48 的控件（chip 40、图标按钮 40、清除按钮）必须用 padding 或透明伪元素把**可点击盒**扩到 ≥ 48×48；验收以 getBoundingClientRect 为准。
- Input chip：整颗 chip 可点击删除（≥ 48 高的命中区），× 图标为装饰（aria-hidden），chip 自带 aria-label「移除 筛选：陶瓷器物」。
- 进度条必须有可访问名称（aria-label 或 aria-labelledby）。
- 样板页里的说明性标注（如 "scrim"）若不可读就加 aria-hidden 并提高对比度，或删除。

## 5. 主题实现阶段裁决（总指挥，QA 第 1 轮后）
- **上游无障碍缺陷可最小修补**：`src/features/storefront/controls/ProductGallery.astro` 的缩略图链接无可访问名称、滚动轨道不是具名可聚焦区域，default 主题同样不合格，主题 CSS 无法修复。裁决：只加属性（缩略图 `aria-label`，轨道 `role="region"` + `aria-label` + `tabindex="0"`），不改结构与样式，并建议回馈上游。其他上游文件仍不改。
- **上游页面里的控件**（品类页面包屑、`CatalogSort`、`/search` 搜索框）由主题 CSS 通过稳定钩子（`role="search"`、`aria-current`、`data-*`、`main > nav`）扩大可点击盒，不改上游页面。
- **延期项**（需要上游布局或数据模型）：手机底部导航、购物车抽屉样式与免运费进度条、Snackbar、骨架屏、首页 Hero/品类/故事/评价/订阅区块、卡片评分/促销价/悬停换图/快速加购、筛选侧栏、FAQ、规格表、数量步进器、按钮 loading、色板规格、面包屑完整路径。列入下一里程碑，届时决定是否改上游组件或扩展模型。
- 文案暂沿用上游英文（Sold out / Low stock / Sort 等），中文化单独排期。
- **QA 第 2 轮结论：通过。** 16 个页面×宽度 axe 无 serious/critical，焦点全部可见，可点击盒全部 ≥ 48。接受的残留：`/search` 桌面端 `landmark-unique`（moderate，页头与页面各有一个 role=search；`StoreSearch` 不接受命名属性，需上游改）；变体 radio 视觉 20×20 但由 48 高的 label 承担点击；购物车空状态「Continue shopping」为句内行内链接（WCAG 例外）。图标按钮的 `font-size:0` 隐藏文字保留（文字是上游控件里的裸文本节点），可访问名称仍在。
- **字体（用户决定采用霞鹜开源字体）**：展示/标题角色（display、headline、Logo、eyebrow）使用 **LXGW WenKai 霞鹜文楷 Bold**（SIL OFL 1.1），由固定版本的 `lxgw-wenkai-webfont@1.7.0` 自托管：97 个 unicode-range 分片（单片 ≤ 68 KB，`font-display: swap`，`/_astro/` 不可变缓存），只加载页面用到的字。只发 Bold 一个字重（V1 衬线角色都是 600 → 700），@font-face CSS 增加约 31 KB gzip。正文、标签、价格仍用系统无衬线栈。许可证随站点发布在 `/licenses/LXGW-WenKai-OFL.txt`。霞鹜新晰黑 / 新致宋为 IPA 许可，不采用。

## 6. 里程碑 2 验收（双语 + 底部导航 + 抽屉 + 首页）
- **QA（总指挥复核）**：9 个页面 × en/zh × 1440/390 = 36 次运行，axe 无 serious/critical，可点击盒全部 ≥ 48，Tab 焦点全部可见；`lang`、hreflang（en / zh-Hans / x-default）、按语言 canonical、noindex（search/cart/checkout/account/order/pay/404）正确；中文页站内链接全部带 `/zh`（唯一例外是指向英文的语言切换）。
- **实验室性能**（390px、4× CPU、约 1.6 Mbps / 150 ms、冷缓存、3 次中位数，本地预览）：LCP 0.78–1.03 s，CLS 0，客户端 JS 0 KB；中文页加载 4–7 个文楷分片（170–330 KB），因 `font-display: swap` 不影响 LCP。真实图片上线后需复测（真实 CDN 与商品图会改变结果）。
- **裁决**：商品/品类/订单/支付页找不到资源时改为渲染品牌化 404（随语言），不再是纯文本；`test:storefront-equivalence` 的快照只对应上游 default 主题，保持不变，不纳入本店门禁。
