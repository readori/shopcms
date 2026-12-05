# shopcms — 栖物 QIWU 独立站

基于 [minshop](https://github.com/ddyy/minshop)（MIT）的生活方式类 DTC 商城，运行在 Cloudflare Workers + D1 + R2。
上游导入的提交记录在 `.minshop-upstream`。

@AGENTS.md

## 项目约定

This project's Baseline target is Baseline 2024.

- **视觉与组件**：唯一依据是 `docs/design/V1-SPEC.md`（V1「暖调水粉」定稿）。效果图与组件样板见 `docs/design/mockups/`，参考 token 实现见 `docs/design/reference/v1-tokens.css`。
- **主题**：本店主题是 `src/themes/qiwu/`（`theme.config.json` 选中它）。不要修改 `src/themes/default|studio|market/`，它们属于上游。
- **字体**：标题用霞鹜文楷 Bold（`lxgw-wenkai-webfont`，OFL，见 V1-SPEC §5），正文用系统无衬线栈；不要再加字重或其他网络字体，除非总指挥同意。
- **颜色只走语义 token**，不在模板里写裸色值；正文对比度 ≥ 4.5:1，可点击盒 ≥ 48×48。
- **界面决策**使用 material-design-3-ui skill；**前端实现前**用 modern-web-guidance 检索指南。安装：
  - `claude plugin marketplace add GoogleChrome/modern-web-guidance && claude plugin install modern-web-guidance@googlechrome`
  - material-design-3-ui：按 https://github.com/readori/material-design-3-ui-skill 的 README 安装到 `~/.claude/skills/material-design-3-ui/`
- **与上游的分叉**：任何对 minshop 上游文件的修改都记入 `docs/UPSTREAM-DIVERGENCE.md`。双语方案见 `docs/design/I18N-ADR.md`。
- **门禁**：任何改动合并前 `npm run verify` 必须全绿；改主题后先跑 `npm run theme:check && npm run test:storefront-contract`。

## AI 团队与流程

总指挥是 Claude Code 主会话（Opus 5.5）。执行代理定义在 `.claude/agents/`：

| 代理 | 模型 | 职责 |
| --- | --- | --- |
| design-lead | Sonnet | 规格、token、效果图 |
| frontend-dev | Sonnet | 在 `src/themes/qiwu/` 实现页面与组件 |
| fullstack-dev | Sonnet | 主题以外的上游代码：中间件、布局、页面、features、迁移（按 ADR） |
| seo-engineer | Sonnet | 结构化数据、meta、sitemap、重定向 |
| code-reviewer | Sonnet | 正确性与安全审查（只读） |
| qa-a11y | Haiku | axe、对比度、触控、键盘、截图回归（只读） |
| perf-auditor | Haiku | Lighthouse、legacy-scan（只读） |

流程：总指挥拆任务（架构变更先写 `docs/design/*-ADR.md`）→ design-lead → fullstack-dev / frontend-dev → seo-engineer → code-reviewer + qa-a11y + perf-auditor 并行验收 → 总指挥终审合并。
验收代理只检查不改代码；「不通过」退回对应执行代理，最多 3 轮，仍不过由总指挥裁决并把裁决写进 V1-SPEC.md。

## 部署

推送到 `main` 后 `.github/workflows/deploy.yml` 先跑校验，再执行 D1 远程迁移并部署 Worker。需要仓库 Secrets：
`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`，以及 Variables：`CF_WORKER_NAME`、`CF_D1_NAME`、`CF_D1_ID`、`CF_R2_BUCKET`、`CF_R2_FILES_BUCKET`。这些必须配在**仓库级**（Settings → Secrets and variables → Actions），不是 `production` 环境级；未配置时部署作业自动跳过。手动触发只对 `main` 生效。生产 `wrangler.jsonc` 由 `wrangler.template.jsonc` 渲染，部署相关的绑定/变量改动要写进模板。
