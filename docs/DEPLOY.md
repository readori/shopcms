# 一键部署（栖物 QIWU）

部署由 `.github/workflows/deploy.yml` 完成。配置一次，之后每次需要上线时手动点一次运行即可。工作流**不会**在推送或合并时自动运行，校验（Verify）也一样，都由你手动触发。
D1 数据库、R2 存储桶和 Worker 密钥都由工作流自动创建，不需要手动建资源，也不需要填 ID。

## 一次性准备（约 5 分钟）

1. **Cloudflare 账号**
   - 打开 Cloudflare 控制台的 **Workers & Pages**，系统会自动分配 `*.workers.dev` 子域。
   - 在 **R2** 页面启用 R2，免费额度即可。
2. **创建 API Token**（My Profile → API Tokens → Create Token）
   - 选模板 **Edit Cloudflare Workers**，再加一项权限：**Account → D1 → Edit**。
   - Account Resources 选你的账号，然后创建并复制 Token。
3. **复制 Account ID**：在控制台首页右侧，或 Workers & Pages 概览页。
4. **在 GitHub 仓库添加 Secrets**（Settings → Secrets and variables → Actions → New repository secret）：

   | 名称 | 必填 | 说明 |
   | --- | --- | --- |
   | `CLOUDFLARE_API_TOKEN` | 是 | 第 2 步的 Token |
   | `CLOUDFLARE_ACCOUNT_ID` | 是 | 第 3 步的 ID |
   | `QIWU_ADMIN_PASSWORD` | 强烈建议 | 后台管理员密码，至少 12 位。设置后商店上线时后台已锁定 |

## 部署

- 在 **Actions → Deploy → Run workflow** 选择 `main` 后运行（只有 `main` 会上线；合并 PR 本身不会触发部署）。
- 只想跑校验时：**Actions → Verify → Run workflow**，可以选任意分支。
- 工作流依次执行：
  1. 完整校验（`npm run verify`）。
  2. 创建或复用 D1 与 R2。
  3. 数据库迁移。
  4. 写入管理员密码。
  5. 构建并部署。
  6. 首次运行时生成 `AUTH_SECRET` 与 `SECRETS_KEK`。
- 完成后，该次运行的 **Summary** 会显示店面地址，例如 `https://qiwu-shop.<子域>.workers.dev`。中文站在 `/zh`，后台在 `/admin`。

重复部署是安全的：不会重建资源，不会覆盖你在后台改过的密码，也不会轮换已有密钥。

## 上线后在后台完成（Admin）

1. 用 `QIWU_ADMIN_PASSWORD` 登录 `/admin`；没设这个 Secret 的话，**立刻**打开 `/admin/setup` 创建密码。
2. **Settings**：设置店名、时区、公告栏、支付，以及邮件、人机验证等可选功能。
   - 收款方式：银行卡、Apple Pay、Google Pay（Stripe）、PayPal、支付宝、微信支付、闪电网络。每种方式的开通步骤见 `docs/PAYMENTS.md`。
   - 密钥会加密保存在 D1，不要放进仓库。
   - 还没有配置任何真实收款方式时，结账页只有「演示结账」，生成的是不扣款的测试单。配置好任意一种真实方式后，演示结账会自动对顾客隐藏。
3. **Products / Categories / Pages**：录入商品、分类和页面。每项都有 *Chinese* 字段，填了中文站就显示中文，不填则回退到英文。
4. 绑定自己的域名：Workers & Pages → 你的 Worker → Settings → Domains & Routes。

## 可选的仓库变量（Variables）

| 名称 | 默认值 |
| --- | --- |
| `CF_WORKER_NAME` | `qiwu-shop` |
| `CF_D1_NAME` | `<worker>-db` |
| `CF_R2_BUCKET` / `CF_R2_FILES_BUCKET` | `<worker>-images` / `<worker>-files` |
| `CF_STORE_NAME` | `栖物 QIWU`（后台设置的店名优先） |
| `CF_TIME_ZONE` | `UTC`，例如 `Asia/Shanghai` |
| `CF_D1_LOCATION` | 不设，由 Cloudflare 决定；首次创建时生效，例如 `apac` |

改名会创建**新的**资源，旧数据不会迁移，所以首次部署前定好名字。

## 常见问题

- **Deploy skipped**：缺 `CLOUDFLARE_API_TOKEN` 或 `CLOUDFLARE_ACCOUNT_ID`。
- **创建 R2 存储桶失败**：账号还没启用 R2，或 Token 缺少 R2 编辑权限。
- **D1 相关 403**：Token 缺少 **D1 → Edit**。
- **workers.dev 子域未注册**：先在控制台打开一次 Workers & Pages。
- 本地开发见 [README.zh-CN.md](../README.zh-CN.md)；更多配置与架构说明见 [REFERENCE.md](REFERENCE.md)、`CUSTOMIZING.md`、`AGENTS.md`。
