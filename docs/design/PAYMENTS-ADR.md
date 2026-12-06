# ADR-003 更多收款方式：Apple Pay、Google Pay、PayPal、支付宝、微信支付

状态：已采纳（总指挥，2026-12-06）。用户要求：加上 Apple Pay、PayPal、Google Pay、支付宝、微信支付，管理员在后台填好密钥就能用。

## 现状

- 上游已有支付端口 `PaymentProvider`（`features/payments/provider.ts`）、工厂 `payments/index.ts` 和加密密钥库 `features/secrets/store.ts`。
- 已有通道：stripe、lightning、opennode、demo。
- Webhook 路由是 `/api/webhook/[provider]`。
- 已付款才写订单（不变量 2）。在途支付放在 `pending_payments`。
- Lightning 的原则是「通知不可信，重新查询为准」。新通道照此办理。

## 决定

### 1. 通道与按钮

结账页按钮如下，未配置的通道沿用现有的「去设置」逻辑：

| 按钮（en / zh） | 通道 `PaymentMethod` | 实现 |
| --- | --- | --- |
| Card · Apple Pay · Google Pay / 银行卡 · Apple Pay · Google Pay | `stripe` | Stripe Checkout。`card` 类型在支持的浏览器与设备上自动显示 Apple Pay 与 Google Pay 钱包。托管页无需域名验证。 |
| PayPal | `paypal` | PayPal Orders v2 REST |
| Alipay / 支付宝 | `alipay` | 后台二选一：**Stripe**（`allowed_payment_method_types=['alipay']`；2026-11-18 起 Stripe 用它取代 `payment_method_types`）或**支付宝开放平台直连** |
| WeChat Pay / 微信支付 | `wechatpay` | 后台二选一：**Stripe**（`['wechat_pay']`，`payment_method_options.wechat_pay.client='web'`）或**微信支付 APIv3 直连** |

- 卡、Apple Pay、Google Pay 保持一个 Stripe Checkout 会话，由 Stripe 判断设备是否支持钱包。
- 设置里加一个开关「Stripe 结账页显示 Apple Pay / Google Pay」（默认开），关掉时传 `wallet_options`/`allowed_payment_method_types=['card']` 等价配置。
- 现有的 `disabledPaymentMethods`、默认通道、`enabledMethods`/`offeredMethods` 扩展到新通道。机器可读的结账接口 `/api/checkout` 只接受已配置且启用的通道。

### 2. 后台（Admin → Settings → Payments）

- 每个通道一张卡片：启用开关、模式（沙箱或正式）、凭据字段。
- 所有凭据走现有加密密钥库（新增 `SecretName`），永远不放进环境变量或仓库。凭据字段只显示「已设置」，不回显内容。
- 每张卡显示该通道要填到服务商后台的回调地址，例如 `https://<店铺>/api/webhook/paypal`，并提供「测试连接」按钮：
  - PayPal：取 access token。
  - 支付宝：调用 `alipay.trade.query` 查询一个不存在的单号，期望返回业务错误而不是签名错误。
  - 微信：下载证书或查询订单，期望返回业务错误。
- 通道可用性的判断（`isMethodAvailable`）只看「凭据齐全加币种受支持」。不可用时，后台写明原因，例如「微信支付直连仅支持 CNY 店铺」。
- 字段：
  - **PayPal**：`paypal_client_id`、`paypal_client_secret`（密钥库），`paypal_webhook_id`（用于签名校验），模式 sandbox/live。
  - **支付宝直连**：`alipay_app_id`、`alipay_private_key`（应用私钥，PKCS#8 或 PKCS#1 PEM，都接受）、`alipay_public_key`（支付宝公钥），模式 sandbox/live（网关分别是 `openapi-sandbox.dl.alipaydev.com` 与 `openapi.alipay.com`）。
  - **微信支付直连**：`wechat_mchid`、`wechat_appid`、`wechat_serial_no`（商户证书序列号）、`wechat_private_key`（商户 API 私钥 PEM）、`wechat_apiv3_key`（32 字节）、`wechat_platform_public_key` 与 `wechat_platform_public_key_id`（「微信支付公钥」模式），另有可选的「H5 支付已开通」开关。
- 凭据都可以随时修改，修改后下一笔支付立即生效，不用重新部署。

### 3. 支付流程（每条都遵守「通知不可信，重新查询为准」）

- **PayPal**：
  1. `POST /v2/checkout/orders`（intent CAPTURE，金额与币种来自服务端购物车快照），写入 `pending_payments`。
  2. 跳转到 approve 链接。
  3. 买家回到 `/api/payments/paypal/return?token=`，服务端执行 capture，状态为 COMPLETED 才写订单。
  4. Webhook `PAYMENT.CAPTURE.COMPLETED` 用 verify-webhook-signature API 校验，再按订单号查 PayPal 确认，作为兜底（买家关掉页面时也能入账）。
  5. 两条路径对同一 pending 行幂等。
  6. 退款：`POST /v2/payments/captures/{id}/refund`。
- **支付宝直连**：
  1. 桌面用 `alipay.trade.page.pay`，手机（按 UA 判断）用 `alipay.trade.wap.pay`，RSA2 签名，GET 跳转到网关。
  2. 异步通知 `POST /api/webhook/alipay`：验 RSA2 签名，校验 app_id，再调 `alipay.trade.query` 确认 `TRADE_SUCCESS/TRADE_FINISHED` 且金额一致，然后写订单，并回复纯文本 `success`。
  3. 同步跳回的 return_url 只用于展示，到确认页轮询。
  4. 退款：`alipay.trade.refund`。
- **微信支付直连**：
  - 桌面用 Native 下单（`/v3/pay/transactions/native`），在 `/pay/<publicId>` 上服务端渲染二维码（复用 `uqr`，与 Lightning 页一致），页面轮询状态，零 JS 也能手动刷新。
  - 手机在开通 H5 时用 `/v3/pay/transactions/h5` 跳转，未开通时同样显示二维码，并提示「请用微信扫码」。
  - 请求签名：`WECHATPAY2-SHA256-RSA2048`。
  - 通知：用平台公钥验 `Wechatpay-Signature`，检查时间戳在 ±5 分钟内，用 APIv3 key 做 AES-256-GCM 解密，再按商户订单号查单确认 `SUCCESS` 且金额一致，然后写订单。
  - 退款：`/v3/refund/domestic/refunds`。
  - 不做 JSAPI（微信内公众号支付）：需要 openid 授权与公众号，不在本期范围。
- **Stripe 支付宝与微信**：沿用现有 Stripe webhook（`checkout.session.completed` 与 `async_payment_succeeded`），只是会话的 `allowed_payment_method_types` 不同。

**订单号与金额**：商户订单号用 pending 行的 public id；金额一律用服务端计算的最小单位，按币种换算主单位字符串（`toMajorUnits`）。入账前必须比对服务商返回的金额与币种，不一致就拒绝，并写日志。

### 4. 币种

- 店铺币种是构建时、全店唯一的（不变量 3、7）。
- 支付宝直连与微信直连（境内产品）只支持 CNY。店铺不是 CNY 时，这两种直连判为不可用，后台写明原因，并建议改走 Stripe 模式。
- PayPal 与 Stripe 通道各自校验支持的币种（PayPal 用一份支持币种清单）。

### 5. 加密实现

- 全部使用 Web Crypto（Workers 原生），不引入 SDK，也不新增 npm 包：
  - RSA-SHA256：RSASSA-PKCS1-v1_5。
  - AES-256-GCM。
  - PKCS#1 私钥需要包一层 PKCS#8 头再 importKey，这一步有单测。
- 签名串构造、验签、解密都写成纯函数，放在 `features/payments/{paypal,alipay,wechatpay}/` 下，用测试内生成的密钥对和官方文档中的示例做单测。测试不导入 `cloudflare:workers`（不变量 8）。

### 6. 安全

- 回调路由不经后台鉴权，但签名校验失败的一律 401 或 400，不泄露原因细节。
- 金额与币种比对失败时拒绝入账。
- 所有出站请求带超时。
- 不在日志中输出密钥、签名原文或买家个人信息。

## 验收

1. `npm run verify` 全绿。新纯模块单测覆盖签名、验签、解密、金额换算、可用性判断。
2. 本地 demo 路径不受影响。未配置新通道时，结账页显示「去设置」，不会报错。
3. code-reviewer 专项审查回调验签、幂等、金额比对与密钥处理。
4. **说明**：本环境无法连接 PayPal、支付宝、微信的真实或沙箱网关，也没有商户凭据，所以端到端只能由店主在沙箱模式下自测。`docs/PAYMENTS.md` 写明每个通道的开通步骤与沙箱测试方法。

## 补充决定：退款与争议自动同步（总指挥，2026-12-06）

用户要求：在 PayPal 后台发起的退款要自动同步回本店，同时确认买家发起的退款能否同步。

**现状**
- Stripe 通道（银行卡、Apple Pay、Google Pay，以及 Stripe 模式的支付宝和微信）已经通过 `charge.refunded` 同步：按累计已退款额绝对对账，见 `features/refunds/sync.ts`。
- 买家不能自己退款。他们走的是**拒付/争议**：卡组织的 chargeback、PayPal 的 dispute。上游对争议完全不处理。

**决定**
1. **PayPal 退款同步**
   - 处理 webhook `PAYMENT.CAPTURE.REFUNDED`。为了节省额度，只在通过签名校验之后，才对订单做权威查询。
   - 以 `GET /v2/checkout/orders/{id}` 为准：把 `purchase_units[].payments.refunds[]` 中状态为 COMPLETED 的金额相加，得到累计退款额。
   - 结果交给现有的 `RefundSyncInput`，沿用同一套幂等、未匹配暂存、超额进入人工复核的流程。
   - `PAYMENT.CAPTURE.REVERSED`（资金因争议被冲回）按「全额退回」同步，同时标记争议。
2. **争议同步**（Stripe 与 PayPal）
   - 加法迁移：`order_disputes` 表，字段为 provider、provider_dispute_id（UNIQUE）、order_id、status（`open|won|lost|closed`）、reason、amount、currency、evidence_due_by、时间戳。
   - Stripe 事件：`charge.dispute.created`、`charge.dispute.updated`、`charge.dispute.closed`（`won`/`lost`）、`charge.dispute.funds_withdrawn`、`charge.dispute.funds_reinstated`。
   - PayPal 事件：`CUSTOMER.DISPUTE.CREATED`、`CUSTOMER.DISPUTE.UPDATED`、`CUSTOMER.DISPUTE.RESOLVED`。处理前都按 dispute id 回查 PayPal 确认（`GET /v1/customer/disputes/{id}`）。
   - 每条事件都用一条语句 upsert，按事件时间单调推进，旧事件不能覆盖新状态。
   - **后台展示**：订单列表加「争议」筛选与徽标；订单详情显示状态、原因、金额和举证截止日期，并附「去 Stripe/PayPal 处理」的链接（应诉在服务商后台完成，本店不代办）。
   - **订单状态**：争议输掉、资金被扣回时，订单的已退款额按扣回金额同步，与退款共用对账逻辑。库存不自动回补，与现有退款的处理一致。
   - 争议打开时，如果配置了邮件，给店主发一封通知。
   - Stripe 和 PayPal 的 webhook 订阅中需要加入上述事件。`docs/PAYMENTS.md` 写明要勾选哪些事件。
3. **不在本期**：支付宝和微信直连在服务商后台发起的退款（支付宝退款通知、微信 `REFUND.SUCCESS` 通知）。它们的格式与支付通知不同，作为下一步。
