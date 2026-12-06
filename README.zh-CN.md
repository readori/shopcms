# 栖物 QIWU · shopcms

[English](README.md) · **简体中文**

一家中英双语（English / 简体中文）的生活方式小店，完整运行在 Cloudflare Workers、D1 和 R2 上。
它基于开源的 [minshop](https://github.com/ddyy/minshop)（MIT），在此之上加了手绘「暖调水粉」主题、只收真实买家的评价、店面筛选和 7 种收款方式。
部署由 GitHub Actions 一键完成，不需要手动建任何资源。

![栖物 QIWU 首页（V1 设计稿）](docs/design/mockups/V1-hero.jpg)

## 目录

- [功能一览](#功能一览)
- [本地快速开始](#本地快速开始)
- [部署上线](#部署上线)
- [上线后的设置](#上线后的设置)
- [收款方式](#收款方式)
- [中英双语](#中英双语)
- [开发与测试](#开发与测试)
- [文档索引](#文档索引)
- [目录结构](#目录结构)
- [致谢与许可](#致谢与许可)

## 功能一览

| 方面 | 内容 |
| --- | --- |
| 店面 | 服务端渲染，几乎不发送前端 JS；关掉 JS 时购物车、搜索、结账照样能用 |
| 设计 | qiwu 主题：暖调水粉配色、霞鹜文楷标题、48 px 触控区、正文对比度符合 WCAG AA |
| 语言 | 英文在 `/`，简体中文在 `/zh`；商品、分类、页面、菜单都有中文字段 |
| 商品目录 | 多级分类、全文搜索（支持中文）、按价格 / 库存 / 分类筛选、促销价划线 |
| 评价 | 星级评分只来自真实买家，店主在后台审核后才公开 |
| 收款 | 银行卡、Apple Pay、Google Pay、PayPal、支付宝、微信支付、比特币闪电网络；密钥在后台填写，加密保存 |
| 退款 | Stripe 与 PayPal 的退款和争议（拒付）自动同步回订单 |
| SEO | 按语言输出商品、面包屑、品类列表、店铺信息结构化数据；sitemap 带语言备选与更新日期 |
| 后台 | 商品、分类、页面、媒体、订单、顾客、运费、评价、设置；支持 CSV 导出 |
| AI 代理 | 同一套目录与结账也通过 JSON（`/api/products`、`/api/checkout`）和可选的 MCP 服务开放 |
| 费用 | 起步可在 Cloudflare 免费额度内运行；支付服务商另收手续费 |

## 本地快速开始

需要 **Node ≥ 22.12**（推荐 Node 22，这是测试过的版本）和 Git。

```sh
npm install
npm ci --prefix mcp
npm run provision:local -- --seed   # 构建、迁移并填充本地数据库，生成 .dev.vars 密钥
npm run dev                         # http://localhost:4321
```

- 店面：`http://localhost:4321/`，中文站：`/zh`，后台：`/admin`。第一次打开后台会进入设置向导。
- 服务商密钥不写进任何文件：收款、邮件、人机验证的密钥都在 **Admin → Settings** 里粘贴，加密保存在 D1。
- `npm run destroy:local` 可以重置本地商店。

## 部署上线

一键部署由 **GitHub Actions** 完成，D1 数据库、R2 存储桶和 Worker 密钥都会自动创建。

1. 在 Cloudflare 创建 API Token（模板 *Edit Cloudflare Workers*，再加 **D1 → Edit**），并复制 Account ID。
2. 在 GitHub 仓库添加 Secrets：`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`，以及强烈建议的 `QIWU_ADMIN_PASSWORD`。
3. 打开 **Actions → Deploy → Run workflow**，选择 `main` 运行。

工作流不会自己启动：推送、合并、提 PR 都不会触发，只有 `main` 会上线。
重复运行是安全的：资源会复用，你改过的管理员密码会保留，密钥永不轮换。
完整步骤、可选变量和常见问题见 **[docs/DEPLOY.md](docs/DEPLOY.md)**。

## 上线后的设置

1. 用 `QIWU_ADMIN_PASSWORD` 登录 `/admin`。没设这个 Secret 的话，请**立刻**打开 `/admin/setup` 认领商店。
2. **Settings**：店名、时区、公告栏、收款、邮件、人机验证。
3. **Products / Categories / Pages**：录入内容；填写 *Chinese* 字段，中文站就显示中文，不填则回退到英文。
4. 可选：在 Workers & Pages → 你的 Worker → Domains & Routes 绑定自己的域名。

## 收款方式

| 结账按钮 | 服务商 | 说明 |
| --- | --- | --- |
| 银行卡 · Apple Pay · Google Pay | Stripe Checkout | 支持的设备上自动显示钱包 |
| PayPal | PayPal Orders v2 | 退款与争议自动同步 |
| 支付宝 | Stripe，或支付宝开放平台直连 | 直连要求店铺币种为 CNY |
| 微信支付 | Stripe，或微信支付 APIv3 直连 | 桌面显示二维码；开通 H5 后手机直接跳转 |
| 闪电网络 | phoenixd、LNbits 或 OpenNode | AI 代理可以无人值守付款 |

还没配置真实收款方式时，结账页只有「演示结账」，生成不扣款的测试单；配置好任意一种真实方式后，它会自动隐藏。
每种方式的开通步骤、回调地址和沙箱自测清单见 **[docs/PAYMENTS.md](docs/PAYMENTS.md)**。

## 中英双语

- 英文在 `/`，中文在 `/zh/…`；页头的语言切换会停留在同一页面。
- 界面文案在 `src/features/i18n/messages/{en,zh}.ts`；商家内容存在数据库的 `*_zh` 列。
- 搜索、sitemap 和结构化数据都按语言区分。方案与规则见 [docs/design/I18N-ADR.md](docs/design/I18N-ADR.md)。

## 开发与测试

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 本地开发服务器 |
| `npm test` | 单元测试（Vitest） |
| `npm run test:d1` | 用独立的本地 D1 运行构建后的 Worker，包含一次完整的演示结账 |
| `npm run theme:check && npm run test:storefront-contract` | 主题规则与店面契约；改主题后必跑 |
| `npm run verify` | 合并门禁：测试、类型检查、构建、D1 集成、MCP 与脚手架检查 |

任何改动合并前 `npm run verify` 必须全绿。CI 运行的是同一条命令（Actions → Verify，手动启动）。
贡献规则见 [AGENTS.md](AGENTS.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md)。

## 文档索引

| 文档 | 用途 |
| --- | --- |
| [docs/DEPLOY.md](docs/DEPLOY.md) | 一键部署、Secrets、变量、常见问题 |
| [docs/PAYMENTS.md](docs/PAYMENTS.md) | 开通各种收款方式，退款与争议同步 |
| [CUSTOMIZING.md](CUSTOMIZING.md) | 修改主题、页头、页脚、商品卡和设计 token（英文） |
| [docs/REFERENCE.md](docs/REFERENCE.md) | 引擎完整参考：后台鉴权、缓存、架构、设置、媒体、搜索、顾客账户、MCP、代理接口（英文） |
| [docs/design/V1-SPEC.md](docs/design/V1-SPEC.md) | qiwu 主题的视觉规范 |
| [docs/UPSTREAM-DIVERGENCE.md](docs/UPSTREAM-DIVERGENCE.md) | 对 minshop 上游文件的全部改动记录 |

## 目录结构

```text
src/themes/qiwu/     本店主题（在 theme.config.json 中选定）
src/features/        业务模块：payments、refunds、i18n、seo、storefront、products、orders…
src/pages/           路由：店面、/zh、/admin、/api
migrations/          D1 数据库结构，只做增量
mcp/                 可选的 MCP 服务
scripts/             资源准备、部署与检查脚本
docs/                部署、收款、参考、设计规范与 ADR
```

## 致谢与许可

基于 [minshop](https://github.com/ddyy/minshop)（MIT），导入的上游提交记录在 `.minshop-upstream`。
标题字体为[霞鹜文楷](https://github.com/lxgw/LxgwWenKai)（SIL OFL 1.1）。
本项目以 [MIT 许可证](LICENSE)发布。
