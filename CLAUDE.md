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

一键部署，完整步骤见 `docs/DEPLOY.md`。所有工作流都**只能手动触发**（`workflow_dispatch`），推送、合并、PR 都不会自动运行。在 Actions 手动 Run workflow（仅对 `main` 生效）后，`.github/workflows/deploy.yml` 依次执行：
1. 校验（无凭据）。
2. `scripts/ci-provision.sh`：按名称查找或创建 D1/R2，并从 `wrangler.template.jsonc` 渲染生产 `wrangler.jsonc`。
3. D1 远程迁移。
4. `scripts/ci-seed-admin.mjs`：写入管理员密码哈希，`ON CONFLICT DO NOTHING`。
5. 部署。
6. 首次运行时生成 `AUTH_SECRET`/`SECRETS_KEK`，之后**永不轮换**，因为轮换 KEK 会让加密保存的支付密钥失效。

- 仓库级 Secrets：必填 `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`；强烈建议 `QIWU_ADMIN_PASSWORD`（≥12 位，否则 `/admin/setup` 上线即开放）。缺必填项时部署作业自动跳过。
- 可选 Variables：`CF_WORKER_NAME`、`CF_D1_NAME`、`CF_R2_BUCKET`、`CF_R2_FILES_BUCKET`、`CF_STORE_NAME`、`CF_TIME_ZONE`、`CF_D1_LOCATION`。改名会创建新资源。
- 部署相关的绑定/变量改动写进 `wrangler.template.jsonc`。
- **集中 CI**：店主的 CI 与部署统一在公开仓库 `readori/test-env-setup` 中手动运行：`shopcms-ci.yml`（校验与主题矩阵）和 `shopcms-deploy.yml`（只部署 `main` 上的提交）。本仓库的 `verify.yml`/`deploy.yml` 保留，给开源用户自己使用。两边逻辑要同步：改了校验或部署步骤，两处都要改。
