# QA 无障碍验收报告 · v1-gouache · 第 2 轮复验

验收对象：`components.html`（主），`index.html`、`product.html`（抽查）
规格依据：`/home/user/mockups/V1-SPEC.md` 第 3 节，以及第 4 节新增规则（第 1 轮后增补）
工具：axe-core（WCAG 2.0/2.1 A + AA）、Playwright (Chromium) 计算样式脚本、Tab 键序列
脚本与数据：`/tmp/claude-0/s/038409992456/scratchpad/qa/run.js`、`results.json`（第 1 轮数据：`results_r1.json`）
第 1 轮报告：`/home/user/mockups/v1-gouache/QA-REPORT-round1.md`

## 总结论：有条件通过

第 1 轮的不通过项已全部修复：axe 零违规，触控命中区全部 ≥ 48，启用态对比度全部达标。
有两项条件需要确认（见「条件」）：文本框焦点指示依靠边框而非 outline；禁用按钮的非颜色提示是否足够。

### 条件（不阻塞，需设计代理或总指挥确认）
1. 文本框焦点：`.tf input:focus-visible{outline:0}`，焦点改为 2px 主色边框（rgb(27,58,107)）。脚本按 outline/box-shadow 判定时把这 10 个文本框标为不可见，属于误判。边框 2px 主色与底色对比远超 3:1，视觉上可见，但需确认是否接受边框作为焦点指示。
2. 禁用态提示：17 个禁用对比度失败项全部带 `disabled` 属性，并在 `.is-disabled` 上有样式。其中 6 个有视觉非颜色提示（「已售罄」文字 4 个、划线 2 个）；其余 11 个（禁用按钮、禁用复选项、禁用文本框）视觉上只靠填充与颜色变化。第 4 节的「aria-disabled」要求可由原生 `disabled` 属性满足，但视觉上是否足够，需要设计确认。

## 检查项表

| 检查项 | 第 1 轮 | 第 2 轮 | 第 1 轮 → 第 2 轮 | 证据 |
|---|---|---|---|---|
| axe：全部 WCAG A/AA 规则（components） | 2 类 14 节点（color-contrast 2，label critical 12） | 0 | 已修复 | 文本框标签已关联 |
| axe：全部 WCAG A/AA 规则（index） | 1 节点（aria-prohibited-attr） | 0 | 已修复 | `a[aria-label="账户"]` 已改掉 |
| axe：全部 WCAG A/AA 规则（product） | 3 节点（progressbar 无名称 1，aria-prohibited 2） | 0 | 已修复 | 进度条 `aria-label="免运费进度"` |
| 触控 ≥ 48（getBoundingClientRect） | components 23 不通过 + 1 警告；index 5 + 3；product 4 + 10 | components 0；index 0；product 0 | 已修复 | chip 高 48、清除按钮 48×48、导航链接高 59.2 |
| 输入 chip（规格第 4 节） | 不符（24×24 × 按钮） | 整颗 chip 为 `button.chip.input`，高 48，aria-label「移除 筛选：…」，× 为 aria-hidden | 已修复 | components.html 中 6 个输入 chip |
| 进度条名称（规格第 4 节） | 缺失 | `aria-label="免运费进度"` | 已修复 | product.html |
| 说明性标注「scrim」（规格第 4 节） | 4 处，对比 1.07–1.11:1 | 0 处（已删除） | 已修复 | `span.ghost` 不再存在 |
| 对比度：启用态文字（components，浅色） | 0（scrim 除外） | 0 | 保持 | 602 个文本节点检查 |
| 对比度：启用态文字（components，dark 区） | 0（scrim 除外） | 0 | 保持 | dark 区启用文字全部达标 |
| 对比度：禁用态（豁免，需非颜色提示） | 18 处，记为备查 | 17 处，全部带 disabled；6 处有视觉提示，11 处仅靠颜色与填充 | 减少 1；见条件 2 | 见明细 |
| 对比度：index / product 启用态 | 0 | 0 | 保持 | 节点背景含纹理图，见下方「不确定项」 |
| 键盘：焦点可见（前 40 次 Tab） | 40/40 可见 | 40/40 可见 | 保持 | outline 2px 主色 |
| 键盘：到达 dark 区 | 未到达（前 40 次） | 第 175 次 Tab 到达，dark 区 21 个停靠点全部可见 | 已补测 | `keyboardDarkEntered = 175` |
| 键盘：脚本判为不可见的焦点 | 0（前 40 次） | 10 个文本框（见条件 1） | 新增；为误判 | 焦点为边框指示 |

## 不确定项（脚本无法判定，已记录）

- index.html 6 个、product.html 5 个：导航与链接文字所在的父级带 `background-image`（纹理）。按纯色底估算为 10.26:1（rgb(27,58,107) 于 rgb(251,244,225)），远超 4.5:1。纹理本身是否干扰阅读，需目视确认，但对比度余量足够。

## 不通过项明细

本轮无不通过项。第 1 轮各项的修复情况见上表。

## 复现方法

1. `cd /tmp/claude-0/s/038409992456/scratchpad/qa && node run.js`（约 100 秒）
2. 键盘检查从页面顶部 Tab 最多 400 次，到达 `#dark` 后再 Tab 20 次，共记录 195 个停靠点。
3. 触控判定：`getBoundingClientRect()` 的宽或高 < 48 即不通过。
4. 对比度：跳过 `opacity:0` 的悬停显示按钮（共 5 个，手动复核悬停后达标）；禁用态按 `disabled` / `.is-disabled` 标记。

## 未覆盖范围

- 未做屏幕阅读器实测，未检查 reduced-motion 行为。
- 对比度脚本按纯色底计算；带纹理的父级（index、product 导航）未做像素级采样。
- 未检查文本框的非焦点状态（错误态的图标与文字提示）是否满足「非颜色提示」。
