# 收款方式配置手册

本店支持五类收款方式，全部在**后台 → 设置 → 支付（Payments）**里粘贴凭据即可启用，不需要重新部署：

| 买家看到的按钮 | 通道 | 说明 |
| --- | --- | --- |
| 银行卡 · Apple Pay · Google Pay | `stripe` | 一个 Stripe Checkout 会话，由 Stripe 判断设备是否支持钱包 |
| PayPal | `paypal` | PayPal Orders v2（REST，不用 SDK） |
| 支付宝 | `alipay` | 二选一：通过 Stripe，或支付宝开放平台直连 |
| 微信支付 | `wechatpay` | 二选一：通过 Stripe，或微信支付 APIv3 直连 |
| 闪电网络 / 比特币 | `lightning` / `opennode` | 原有，不变 |

设计依据见 `docs/design/PAYMENTS-ADR.md`。

## 通用规则

- **凭据只进加密密钥库**（AES-256-GCM，主密钥是 Worker 密钥 `SECRETS_KEK`），写入后页面只显示「Encrypted in D1」，不会回显。没有 `SECRETS_KEK` 时密钥输入框被禁用，只能用演示结账。
- **保存即生效**，下一笔支付就用新凭据。保存前会校验密钥格式（私钥/公钥能否解析、APIv3 密钥是否 32 位等），填错当场提示，不会等到第一位顾客付款时才发现。
- **每个通道卡片**都显示：当前状态与不可用原因、要填到服务商后台的回调地址、凭据字段、保存按钮、「Test connection（测试连接）」按钮。
- **测试连接**只发一次无害的、带身份验证的请求，不下单、不扣款，也不会把凭据或服务商返回内容显示出来。
- **通道可用条件**只看「凭据齐全 + 店铺币种受支持」。不可用时卡片会写明原因，例如「WeChat Pay direct requires a CNY store」。
- **未配置的通道不会出现在结账页**。买家点到未配置通道的链接（例如旧收藏夹）会看到「如何设置」说明页。
- **只有付款成功才写订单**。三个新通道都遵守「通知不可信，重新查询为准」：回调、返回页、轮询都只是触发一次向服务商的查询，只有服务商回答「已支付」，且金额与币种和服务端待付款记录完全一致，才会入账。重复通知是空操作。
- **收货地址**：PayPal、支付宝直连、微信直连无法在自己的页面收地址，所以结账前会先走站内的「地址 → 运费」步骤；Stripe 托管的通道（含 Stripe 模式的支付宝/微信）由 Stripe 页面收地址。
- **Stripe 模式的支付宝/微信**由 Stripe 的 webhook 入账，订单的「支付方式」记为 Card（Stripe）；退款也走 Stripe。直连模式的订单分别记为 Alipay / WeChat Pay。
- 在后台「默认通道」下拉里可以选任意可用通道作默认；每个通道有独立的启用/停用开关。
- **演示结账**：只要有任一真实通道可用且演示不是默认，演示就对买家隐藏；被隐藏或被停用的通道（演示、PayPal 等）**不能靠网址直达**——`/checkout?method=…`、`/pay` 的演示提交、`/api/checkout` 都会按「已启用通道」检查，被拒时回购物车并提示「该支付方式暂不可用」。
- **支付宝 / 微信的 Mode 默认「未启用」**：必须主动选择 Stripe 或直连才会开通，只保存卡片（例如已配好 Stripe 密钥）不会悄悄打开这个通道。**切换 Mode 会影响在途付款与退款**：通知只接受当前 Mode，退款也走当前 Mode，所以切换前请确认没有待付款订单，并在原服务商后台退掉旧订单。
- **回调保护**：回调正文最大 64 KiB，超出返回 413；伪造的回调只会得到 401（不说明原因）。
- **币种大小写**：订单表统一存小写币种（Stripe 本来如此，新通道原为大写，入库时已统一）；退款同步比较币种时本来就不区分大小写。

## 1. 银行卡 · Apple Pay · Google Pay（Stripe）

**获取凭据**：dashboard.stripe.com → Developers → API keys 取 Secret key；Developers → Webhooks 添加端点，得到 Signing secret。

**填写**：Secret key、Webhook signing secret。

**回调地址**：`https://<你的店铺域名>/api/webhook/stripe`，事件勾选 `checkout.session.completed`、`checkout.session.async_payment_succeeded`、`charge.refunded`，以及争议事件（见下文「退款与争议自动同步」）。Stripe 模式的支付宝与微信支付也用这一个 webhook。

**钱包开关**：「Show wallets on the Stripe checkout page」，默认开。
- Apple Pay 与 Google Pay 在 Checkout 里不是单独的支付方式，只要接受 `card`，Stripe 就在**支持的设备与浏览器**上自动显示（Apple Pay 需要 Safari / 已绑卡的 Apple 设备；Google Pay 需要 Chrome / 已绑卡的 Google 账号）。托管页不需要域名验证。不支持的设备上只会看到普通银行卡表单，这是正常的。
- 关闭开关时，会话用 `allowed_payment_method_types=['card']` 只保留银行卡 并通过 `wallet_options.link.display='never'` 隐藏 Link 钱包。**Stripe 的 Checkout 会话 API 没有单独关闭 Apple Pay / Google Pay 的参数**（已按所用 `stripe` 库 `23.2` / API `2026-11-18.endive` 的类型定义核对：`wallet_options` 里只有 `link`）。要彻底隐藏 Apple Pay / Google Pay，请在 Stripe 后台 Settings → Payment methods → Wallets 关闭。

**沙箱测试**：用 `sk_test_…` 密钥和测试模式的 webhook；测试卡 `4242 4242 4242 4242`，任意未来有效期与 CVC。

## 2. PayPal

**获取凭据**：developer.paypal.com → Apps & Credentials，先在 **Sandbox** 标签创建一个 REST 应用，复制 Client ID 与 Secret；上线时在 **Live** 标签再建一个。

**填写**（后台 → 设置 → 支付 → PayPal）：
- Environment：Sandbox 或 Live（决定调用 `api-m.sandbox.paypal.com` 还是 `api-m.paypal.com`）。**沙箱凭据必须配 Sandbox，正式凭据配 Live，混用会报认证失败。**
- Client ID、Client secret。
- Webhook ID（见下）。

**回调地址**：在应用的 Webhooks 里添加 `https://<你的店铺域名>/api/webhook/paypal`，订阅事件 `PAYMENT.CAPTURE.COMPLETED`、`CHECKOUT.ORDER.APPROVED`，以及退款与争议事件（见下文「退款与争议自动同步」），把生成的 Webhook ID 粘贴回后台。Webhook ID 可以先不填，PayPal 仍能收款；但买家在 PayPal 批准后关掉页面、没有回到本店时，只有 webhook 能完成扣款与入账。

**流程**：创建订单（金额、币种来自服务端购物车快照）→ 跳转 PayPal 批准 → 买家回到本店返回路由 → 服务端抓取（capture）→ 状态为 `COMPLETED` 才写订单。Webhook 先用 PayPal 的 `verify-webhook-signature` 接口校验，再向 PayPal 查订单确认，与返回路由对同一订单幂等。退款走 `captures/{id}/refund`（后台订单页的退款按钮）。

**币种**：支持 AUD、BRL、CAD、CZK、DKK、EUR、HKD、ILS、JPY、MYR、MXN、NZD、NOK、PHP、PLN、GBP、SGD、SEK、CHF、THB、USD。HUF 与 TWD 因 PayPal 只收整数而 ISO 为两位小数，无法精确表达，已排除。**CNY 也已排除**：PayPal 只允许中国大陆境内账户收人民币，普通商户账户下单会被拒，所以人民币店铺的 PayPal 通道显示不可用（请改用支付宝/微信，或换店铺币种）。店铺币种不在清单内时通道显示不可用。

**窗口过期与拒付**：待付款记录有一小时的库存保留期。买家在期限之后才回到本店（或 webhook 在期限之后才到），**不会再抓取（capture）**：买家被送回购物车，提示「付款窗口已过期，没有扣款」，PayPal 订单自然作废；期限之前已经抓取成功的钱仍会入账。抓取被拒（422 `INSTRUMENT_DECLINED` 等）时，若批准链接仍有效就把买家送回 PayPal 重新批准/换付款方式，否则回购物车并提示，绝不会让买家停在一个永远轮询的订单页。拒付后再次抓取使用新的 `PayPal-Request-Id`（`capture-<id>-<次数>`），成功路径仍保持幂等。Webhook 先在本地解析并核对事件类型，不相关或伪造的请求不会消耗 `verify-webhook-signature` 的调用额度。

**沙箱测试**：用 developer.paypal.com → Sandbox → Accounts 里的 Personal（买家）测试账号登录付款；点后台的「Test connection」应显示 Connected。

**限制**：下单时告诉 PayPal 不要收货地址（`NO_SHIPPING`），地址由本店站内步骤收集并保存在订单里；PayPal 的卖家保护是否适用请以你的 PayPal 账户政策为准。

## 3. 支付宝（Alipay）

后台 → 设置 → 支付 → 支付宝，先选 **Mode**：

### 3a. 通过 Stripe

需要先配好第 1 节的 Stripe。会话用 `allowed_payment_method_types=['alipay']` 只保留支付宝，沿用现有 Stripe webhook。这个参数是对「后台已启用且对当前币种可用」的方式做筛选，所以后台没启用支付宝时，结账会创建失败。要求在 Stripe 后台 Settings → Payment methods 启用 Alipay，且店铺币种在 Stripe 支持的支付宝币种内（CNY、AUD、CAD、EUR、GBP、HKD、JPY、MYR、NZD、SGD、USD；清单以 Stripe 当前文档为准）。

### 3b. 直连支付宝开放平台

**仅限店铺币种为 CNY。** 不是 CNY 时卡片显示「Alipay direct requires a CNY store」，请改走 Stripe 模式。

**获取凭据**：open.alipay.com → 控制台，创建「网页&移动应用」，开通「电脑网站支付」与「手机网站支付」；沙箱在 open.alipay.com → 开发者中心 → 沙箱环境。
1. 用支付宝的密钥工具（或 openssl）生成 RSA2（2048 位）应用密钥对，把**应用公钥**上传到支付宝控制台。
2. 上传后控制台会给出**支付宝公钥**（不是你的应用公钥）。

**填写**：
- Environment：Sandbox（网关 `openapi-sandbox.dl.alipaydev.com`）或 Live（`openapi.alipay.com`）。
- App ID。
- Application private key：应用私钥。**PKCS#8 与 PKCS#1 的 PEM 都接受**，也可粘贴去掉首尾行的纯 base64；单行输入框会吞掉换行，系统能容忍。
- Alipay public key：支付宝公钥（PEM 或纯 base64）。

**回调地址**：`https://<你的店铺域名>/api/webhook/alipay`。每笔支付都会随请求带上 `notify_url`，通常不必在控制台另行填写；卡片上显示它，方便你放行防火墙。

**流程**：桌面浏览器用 `alipay.trade.page.pay`，手机浏览器（按 User-Agent 判断）用 `alipay.trade.wap.pay`，RSA2 签名，GET 跳转到网关。异步通知到 `/api/webhook/alipay`：验 RSA2 签名与 `app_id`，再调用 `alipay.trade.query` 确认状态为 `TRADE_SUCCESS` / `TRADE_FINISHED` 且金额一致，才写订单，并回复纯文本 `success`。`return_url` 指向订单页：买家一回来，订单页就（按每笔每 12 秒最多一次）主动调用 `alipay.trade.query`，走与通知同一条幂等入账路径，所以通知晚到或打不通也能确认；返回的查询参数完全不信任。支付窗口用绝对时间 `time_expire`（北京时间，与待付款记录的到期时刻相同），不再用相对的 `timeout_express`。**通知处理规则**：已验签的通知声称 `TRADE_SUCCESS`/`TRADE_FINISHED`，但我们的查询没有确认已付（未付、查不到、查询失败、签名验不过）时，**回复非 `success`**（`fail`/500），让支付宝继续重发；只有已入账、金额不符（记日志告警）、没有对应待付款记录、非终态通知才回 `success`。订单页自动刷新有上限（约两分钟），之后显示「仍在确认，我们会发邮件通知你」和手动刷新链接。退款走 `alipay.trade.refund`。

**沙箱测试**：用沙箱买家账号（沙箱控制台里提供）付款；点后台「Test connection」：向网关查询一个不存在的订单号，期望得到「订单不存在」这个业务错误并且支付宝的签名验证通过，这同时验证了 App ID、应用私钥、支付宝公钥三项。出现签名错误则按提示检查私钥与控制台上传的公钥是否是一对。

## 4. 微信支付（WeChat Pay）

后台 → 设置 → 支付 → 微信支付，先选 **Mode**：

### 4a. 通过 Stripe

需要先配好 Stripe，并在 Stripe 后台启用 WeChat Pay。会话用 `allowed_payment_method_types=['wechat_pay']` 只保留微信支付（后台未启用时结账会创建失败），`payment_method_options.wechat_pay.client='web'`，沿用现有 Stripe webhook。币种须在 Stripe 支持范围内（CNY、AUD、CAD、CHF、DKK、EUR、GBP、HKD、JPY、NOK、SEK、SGD、USD；以 Stripe 当前文档为准）。

### 4b. 直连微信支付 APIv3

**仅限店铺币种为 CNY。** 不是 CNY 时卡片显示「WeChat Pay direct requires a CNY store」。

**获取凭据**：pay.weixin.qq.com 商户平台 → 账户中心 → API 安全。
- 商户号 `mchid`（商户平台首页）。
- AppID：与该商户号绑定的公众号/小程序/开放平台应用的 AppID。
- 商户 API 证书：申请后得到**证书序列号**与**商户私钥** `apiclient_key.pem`。
- **APIv3 密钥**：自己设置的 32 位字符串。
- **微信支付公钥**（`pub_key.pem`）与它的**公钥 ID**（形如 `PUB_KEY_ID_…`）：商户平台 API 安全里申请/启用「微信支付公钥」。本店只支持这个「微信支付公钥」模式验签，不使用平台证书下载。

**填写**：商户号、AppID、证书序列号、商户私钥（PKCS#8 / PKCS#1 PEM 都接受）、APIv3 密钥、微信支付公钥与公钥 ID；另有一个复选框「H5 payment is approved」。

**回调地址**：`https://<你的店铺域名>/api/webhook/wechatpay`。每笔下单都会带上 `notify_url`；卡片上显示它，用于核对与放行。

**流程**：
- 桌面：Native 下单（`/v3/pay/transactions/native`）拿到 `code_url`，在 `/pay/<令牌>` 页服务端渲染二维码（与闪电页同一个 `uqr`）。页面每几秒刷新一次向微信查单，零 JS 也能点「查看付款状态」手动刷新；微信返回 `SUCCESS` 后自动跳到订单页。
- 手机浏览器：微信内置浏览器里 H5 不可用（需要 JSAPI），一律显示二维码；其他手机浏览器只有勾选了「H5 payment is approved」才走 H5（`/v3/pay/transactions/h5`，直接跳进微信）；没有勾选或取不到买家 IP 时，同样显示二维码，并提示截图后用微信「扫一扫 → 相册」。
- 请求签名：`WECHATPAY2-SHA256-RSA2048`。
- 通知：校验 `Wechatpay-Signature`、`Wechatpay-Timestamp`（±5 分钟内）、`Wechatpay-Nonce`、`Wechatpay-Serial`（必须等于你填的公钥 ID），再用 APIv3 密钥做 AES-256-GCM 解密，随后用商户订单号向微信查单，确认 `SUCCESS` 且金额一致才写订单。
- 微信的**接口应答**（下单、查单、退款）同样要验签：用微信支付公钥校验 `Wechatpay-Signature/-Timestamp/-Nonce/-Serial`（序列号须等于公钥 ID），验不过的应答一律不信（不显示 `code_url`、不判已付、不记退款）。`code_url` 必须以 `weixin://` 开头，`h5_url` 必须是 `https://wx.tenpay.com`，否则拒绝下单。
- 通知声称 `TRANSACTION.SUCCESS` 但查单不是 `SUCCESS`（或查询失败）时回复非成功（500 + `FAIL`），让微信重发。
- 退款：`/v3/refund/domestic/refunds`，应答 `status` 为 `SUCCESS` / `PROCESSING` 才算受理，`ABNORMAL` / `CLOSED` 报错且不记为已退款。

**限制**：
- **不支持 JSAPI**（微信内公众号/小程序支付）：需要 openid 授权与公众号，不在本期范围。买家在微信内置浏览器里打开本店时，请让他们在微信里长按识别二维码，或用手机浏览器打开。
- **H5 支付需要微信先审核开通**，并且在商户平台里配置授权的支付域名；未开通就不要勾选复选框。
- 微信支付没有沙箱环境。建议用小额真实订单（例如 ¥0.01 的商品）加退款来验证全流程。后台「Test connection」查询一个不存在的商户订单号，期望 `ORDER_NOT_EXIST`，这证明商户号与请求签名可用；现在它还会验证这条 404 应答的签名：通过说明微信支付公钥与公钥 ID 配对正确。**APIv3 密钥无法靠查询验证**（它只用来解密通知），也不能验证通知验签，需要一笔真实支付来验证。

## 退款

后台订单页的「Refund」按钮对 Stripe、PayPal、支付宝直连、微信直连都是**全额退款**，调用各自的退款接口，成功后记入订单（Stripe 与 PayPal 的按钮之后还会收到服务商的退款通知，与按钮共用同一套「累计总额」对账，只计一次）。部分退款请在服务商后台操作：Stripe 与 PayPal 会自动同步回来（见下），支付宝与微信直连用订单页的「Sync refund / Record refund」手动记录。

## 退款与争议自动同步

所有通知都遵守「通知不可信，重新查询为准」：PayPal 的事件先通过 `verify-webhook-signature` 校验，再回查 PayPal 才入账；校验不过或伪造的请求得到 401（Stripe 为 400），不会触发任何查询。写库失败回 5xx，让服务商重发；其余情况（含无法对应订单）都回 2xx 并保留记录，不会无休止重发。

**Stripe**（Developers → Webhooks，地址 `/api/webhook/stripe`，在原有事件之外勾选）：

| 事件 | 本店的处理 |
| --- | --- |
| `charge.refunded` | 取 `amount_refunded`（累计已退总额）按绝对值对账，重复或乱序的事件不改变任何东西。 |
| `charge.dispute.created` | 新建争议记录（状态「open」、原因、金额、举证截止日），订单列表出现「Disputed」徽标，若配置了邮件则给店主发一封通知。 |
| `charge.dispute.updated` | 更新状态、原因、截止日。 |
| `charge.dispute.closed` | 记为 `won`、`lost`，或其他结果（`closed`）。 |
| `charge.dispute.funds_withdrawn` | 标记资金已被扣回。争议最终为 `lost` 且资金已扣回时，订单的已退款额同步为被扣回的金额。 |
| `charge.dispute.funds_reinstated` | 标记资金已退还。赢得争议不改动订单；若此前已把一次「输掉」计入退款，则打开人工复核（不会自动调低）。 |

**PayPal**（开发者后台 → 应用 → Webhooks，地址 `/api/webhook/paypal`，除 `PAYMENT.CAPTURE.COMPLETED`、`CHECKOUT.ORDER.APPROVED` 外再订阅）：

| 事件 | 本店的处理 |
| --- | --- |
| `PAYMENT.CAPTURE.REFUNDED` | 验签后 `GET /v2/checkout/orders/{id}`，累计 `refunds[]` 中状态为 `COMPLETED` 的金额（待处理的不算，币种必须与扣款一致，否则记日志并复核）。 |
| `PAYMENT.CAPTURE.REVERSED` | 资金被冲回：按「全额退回」同步，并生成一条「已输掉、资金已扣回」的争议记录（无争议编号，记为 `reversal:<capture id>`）。 |
| `CUSTOMER.DISPUTE.CREATED` / `.UPDATED` / `.RESOLVED` | 验签后 `GET /v1/customer/disputes/{id}` 取权威状态、结果、金额与原因，再按 `seller_transaction_id`（capture 编号）对应订单。买家胜诉（`RESOLVED_BUYER_FAVOUR`）记为 `lost` 并视为资金已扣回；卖家胜诉记为 `won`；其他结果记为 `closed`。 |

**所有争议规则**：
- 每条事件用一条 SQL upsert 写入，按服务商的事件时间单调推进，旧事件不会覆盖新状态；同一秒内终态优先于中间态。
- 找不到订单的争议会保留（订单列表顶部提示条数），之后同一争议再有事件时自动关联；退款事件找不到订单则进入原有的「未匹配退款」队列。
- 应诉在服务商后台完成：订单详情的「Disputes」面板显示状态、原因、金额、举证截止日，并带「Handle in Stripe/PayPal」链接（Stripe 指向该笔 PaymentIntent，PayPal 指向 Resolution Center）。本店不代办应诉。
- 输掉的争议与店主自己做的退款共用「绝对累计」对账：已退金额取较大者而不是相加，不会重复计算；与手动记录的退款相加超过订单总额时，打开人工复核。**不会自动回补库存**，与普通退款一致。
- 争议打开时给店主发邮件：收件人是后台 Settings → Email 里的「订单通知收件人」（未填则用 `store.config.ts` 的 `email.notifyTo`），需要先启用邮件；每个争议只发一次，发送失败不影响记账。
- **尚未同步**：在支付宝或微信直连的商户后台发起的退款**不会**自动同步回来（它们的通知格式与支付通知不同，是下一步工作），请用订单页的「Record refund」手动记录。

## 币种与汇总

| 通道 | 币种限制 |
| --- | --- |
| Stripe 银行卡/钱包 | Stripe 支持的币种 |
| PayPal | 见第 2 节的清单（21 种，不含 CNY） |
| 支付宝 · Stripe 模式 | Stripe 支持的支付宝币种 |
| 支付宝 · 直连 | **仅 CNY** |
| 微信支付 · Stripe 模式 | Stripe 支持的微信币种 |
| 微信支付 · 直连 | **仅 CNY** |

店铺币种是构建时、全店唯一的（`src/store.config.ts`），一个店铺不能同时按两种币种收款。

## 常见问题

- **Apple Pay / Google Pay 按钮没出现**：只在支持的设备与浏览器上显示，并且买家需要已绑定卡片；在桌面 Chrome 里通常只看到 Google Pay（需登录且有已保存的卡），Apple Pay 主要在 Safari。这与店铺配置无关。
- **测试连接成功，但付款后订单没有出现**：检查回调地址能否被公网访问（Cloudflare 的访问规则、WAF 不要拦截 `/api/webhook/*`），以及服务商后台里的回调记录。PayPal 与微信的订单页/二维码页本身也会主动查单，通常一次刷新即可入账。
- **支付宝提示签名错误**：最常见的原因是把「应用公钥」当成「支付宝公钥」粘贴，或沙箱与正式环境的密钥混用。
- **后台提示通道不可用**：按卡片上的原因处理；店铺币种不是 CNY 时直连模式不可用，请改用 Stripe 模式。
- **日志里看不到凭据或买家信息**：系统不会记录密钥、签名原文、回调正文与买家个人信息；日志只有事件名、通道名与订单编号。

## 店主必须在沙箱里验证的清单

本环境没有网络与凭据，以下都只在桩 `fetch` 下测过，上线前请逐条自测：

1. **PayPal**：①用一张会被拒的沙箱卡（买家账号里添加拒付测试卡）走完批准，确认返回路由把你送回 PayPal 批准页或购物车且提示清楚；②确认拒付后 `PayPal-Request-Id` 带新后缀的二次抓取能成功（`capture-<id>-1`），以及复用同一个 ID 时 PayPal 是否真的会重放拒付（代码按「会」处理，保险）；③等待超过一小时再回到返回地址，确认没有扣款并提示窗口已过期；④webhook：订阅两个事件，用「Webhooks simulator」发一个伪造/不相关事件应得到 401 / 200 且不消耗校验调用。
2. **支付宝直连**：①把支付宝沙箱的 `time_expire` 绝对时间调成很短，确认过期后买家无法再付款；②付款后买家回到订单页，确认无需等通知就能确认订单；③在服务端临时让 `alipay.trade.query` 失败（例如暂时填错公钥），确认通知回复 `fail`、支付宝随后重发；④`subject` 含 `/ = &` 的店名能正常下单。
3. **微信直连**：①点「Test connection」应显示「reply verified against your WeChat Pay public key and key ID」；若显示公钥不匹配，先确认微信的错误应答（404 `ORDER_NOT_EXIST`）是否带签名头——代码假定它带（官方文档如此），若实际不带，需要放宽这一条；②一笔 ¥0.01 的真实订单走完下单、通知、查单与退款，确认下单/查单/退款应答的验签都通过；③确认退款 `status` 为 `PROCESSING` 或 `SUCCESS` 时订单被正确记为已退；④APIv3 密钥只有在真实通知解密成功时才算验证过。
4. **订单页**：从各通道返回后订单页能自行确认，故意不让回调到达时，约两分钟后出现「仍在确认」并有手动刷新链接。
5. **演示与通道开关**：配好任一真实通道后访问 `/checkout?method=demo` 应被拒；停用某通道后访问其 `/checkout?method=…` 与表单 POST 都应被拒。
6. **退款与争议同步**（需要沙箱账号；下列事件格式与回查字段只在桩 `fetch` 下测过）：
   - PayPal：①在沙箱里对一笔订单做**部分**退款，确认收到 `PAYMENT.CAPTURE.REFUNDED`，订单页退款额等于已完成退款之和，再做第二次退款后累计更新；②确认事件里 `resource.links` 的 `rel=up` 指向 `.../v2/payments/captures/{id}`，且 `GET /v2/payments/captures/{id}` 返回 `supplementary_data.related_ids.order_id`（代码依赖这两点，找不到订单号时回 2xx 不入账）；③确认 `GET /v2/checkout/orders/{id}` 的 `purchase_units[].payments.refunds[]` 含 `status`、`amount`，且订单页「Refund」按钮之后到来的 webhook 不会重复计数；④用 Disputes 沙箱（在 PayPal 沙箱买家账号里对交易发起争议）确认 `CUSTOMER.DISPUTE.CREATED` → 订单出现徽标与面板，`GET /v1/customer/disputes/{id}` 返回 `disputed_transactions[].seller_transaction_id`、`dispute_amount`、`seller_response_due_date`、`dispute_outcome.outcome_code`（代码假设这些字段名）；⑤确认应用有 Disputes 权限（App → Features），否则回查 403 会让 webhook 一直重试；⑥`PAYMENT.CAPTURE.REVERSED` 的结算与「RESOLVED_BUYER_FAVOUR 即资金已扣回」这个假设是否符合你的账户实际（输掉后订单应显示已退全额）；⑦用 Webhooks simulator 发伪造事件应得到 401。
   - Stripe：①用 Stripe 测试文档里「触发争议」的测试卡（先核对当前文档里的卡号）确认依次收到 `charge.dispute.created`、`charge.dispute.funds_withdrawn`，订单出现「Disputed」；②在 Dashboard 里选择「接受争议」，或按测试文档提交示例证据让争议判输，确认 `charge.dispute.closed`（`lost`）后订单已退款额变为争议金额；③判为赢，确认 `funds_reinstated` 后订单不变；④确认 `evidence_details.due_by` 显示为「Evidence due」。
   - 邮件：配置好邮件与订单通知收件人后，争议打开时收到一封通知，且重复的 `updated` 事件不会再发。
   - 已知局限：Stripe 的争议对象没有 PaymentIntent 时无法对应订单（会保留并提示未匹配）；PayPal 的 `PAYMENT.CAPTURE.REVERSED` 生成的合成争议行与随后真实的 `CUSTOMER.DISPUTE` 行可能同时出现在订单页。
