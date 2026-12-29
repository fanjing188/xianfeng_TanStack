# 服务商配置操作手册

按[自主配置流程](agent-configuration.md)执行。只查命中行，沿用[验证记录](configuration-guide.md#一张表贯穿建站和交付)。下表的名称是模板字段或代码入口。供应商后台路径、当前价格、地区和权限在操作时查官方资料，按项目实际配置复核。若账号、套餐或模板不支持，写明需授权、待决定或需开发。

Google 和 GitHub 登录分别需要开启渠道并填写完整客户端 ID 和密钥。One Tap 还需要开启 Google 登录及 One Tap。邮箱验证要求邮箱登录已开启且选定发件服务配置完整。数据库的 `email_verification_enabled` 覆盖服务端环境变量 `EMAIL_VERIFICATION_ENABLED`，未设置时默认关闭。更改后核对公开配置与实际登录方式。

先从[站点字段](../src/modules/config/settings.ts)、[服务端环境](../src/config/index.ts)及实际读取位置确定参数去向。后台默认路径为 `/admin/settings`，有自定义管理路径时使用实际入口。带密钥、口令、令牌、签名或私有 Webhook 地址的字段仅使用受控传递，不能安全传递时让用户在已定位的目标框中直接填入。已存在的掩码保持不动。

## 先确定域名、运行环境和身份

| 服务        | 自行发现与核对                                                                                                               | 授权后填写与验收                                                                                                                                                  |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 域名与 DNS  | 从部署项目确认目标地址、环境、证书和绑定状态。在域名管理区核对相同主机名及类型的现有记录。验证或邮件记录从本次服务商提示获取 | 对照 `VITE_APP_URL` 和 `AUTH_URL`，仅补授权的记录。冲突、替换共享解析或影响收信时先给出影响。复核解析、HTTPS、跳转和控制台验证。等待传播时继续其他服务            |
| 数据库      | 在主机或托管项目核对实例、方言、库名、区域、连接方式和网络限制。确认实际构建与目标库一致                                     | 服务端 `DATABASE_PROVIDER`、`DATABASE_URL` 或实际平台绑定，按[数据库规则](database.md)处理。授权只读连通性与表检查不包含建库或迁移。出现结构差异先保留工作副本    |
| Google 登录 | 进入目标云项目的 OAuth 客户端和同意设置，核对应用类型、已登记来源与重定向。先查现有客户端                                    | 后台认证的 `google_client_id`、`google_client_secret`、`google_auth_enabled`。需要时启用 `google_one_tap_enabled`。核对测试用户、同意及回跳，失败查发布状态和域名 |
| GitHub 登录 | 核对目标个人或组织所有的 OAuth 应用及回调，不能改用其他产品的应用                                                            | 后台认证的 `github_client_id`、`github_client_secret`、`github_auth_enabled`。验证登录、身份归属、退出和重新登录                                                  |

OAuth 回调以[认证实例](../src/core/auth/index.ts)和产品实际发起请求中的 redirect_uri 为准。默认路径按 `/api/auth/callback/google` 或 `/api/auth/callback/github` 核对，不能照搬测试域名。仅提取所需回调路径，勿保存完整授权请求、code 或 state。若现有客户端不支持同时保留原生产和新测试地址，先评估独立测试客户端。登录验证码、授权同意和身份核验需本人操作时打开准确页面后交接。

## 媒体、生成与审核

| 服务             | 自行发现与核对                                                                                                                                              | 授权后填写与验收                                                                                                                                                                                                                                                      |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloudflare R2    | 核对账号、桶列表、归属、端点、用途与访问策略。没有合适的桶再按授权创建独立桶。默认保持私有                                                                  | 后台存储的 `r2_bucket_name`、`r2_endpoint`、`r2_upload_path`、`r2_access_key`、`r2_secret_key`。仅公开资源按需配置 `r2_domain`。检查权限范围、样本上传、本人读取与跨用户拒绝。只清理获准的测试对象                                                                    |
| AI 生成          | 从[渠道实现](../src/server/ai-tasks/image-providers.server.ts)定位实际 provider，再查目标项目可用模型、区域、余额、格式、回调与成本。分别核实文生图和图生图 | 后台 AI 按选定服务核对 `replicate_api_token`、`fal_api_key`、`apimart_api_key` 或 `kie_api_key` 等适用字段。模型由产品功能选择。授权后用无害样本跑真实任务，核对结果、积分、存储与下载                                                                                |
| NSFW 内容审核    | 查实际提交、回调和交付链路。核对渠道是否覆盖提示词、额外文本、参考图及每张输出，排除样例注入的模拟审核                                                      | 后台 AI 的 `moderation_provider`、`moderation_enabled`。OpenAI、APIMart、SeeAPI 对应 `moderation_openai_api_key`、`moderation_apimart_api_key`、`moderation_seeapi_api_key`。生成凭证已填写不能证明审核可用。按[AI 专项](ai-product.md)先查保存值，再测连接及完整链路 |
| Waffo 主审核     | 核实审核商户、私钥来源和授权。检查是否已选择支持图片与结果的第二渠道                                                                                        | 配置 `moderation_waffo_merchant_id`、`moderation_waffo_private_key`，或明确获准后使用 `moderation_waffo_reuse_payment`。另配 `moderation_secondary_provider` 和对应审核密钥。缺失第二渠道时无法视为完整审核                                                           |
| 免费额度与防滥用 | 读取产品价格、赠送策略、接口频率、并发及重试执行点，核对站点与部署平台现有措施                                                                              | `initial_credits_enabled`、`initial_credits_amount`、`initial_credits_valid_days` 管理初始赠送。每日额度、并发和人机验证须另查实际实现。隔离测试超限、重复请求和失败补偿，缺少控制点写需开发                                                                          |

## 支付与权益

先查服务端商品目录和[结算实现](../src/modules/payment/service.ts)，核对商户、环境、商品、币种和订阅周期。只选择产品启用的渠道。后台支付核对 `default_payment_provider`、对应渠道的启用开关及以下字段，先配置再按授权启用。新应用、商品、Webhook 和订单必须先查重。

| 渠道             | 控制台来源与字段                                                                                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Stripe           | 目标账户及模式的开发者密钥对应 `stripe_publishable_key`、`stripe_secret_key`。指定事件端点的签名密钥对应 `stripe_signing_secret`                                                                                                           |
| Creem            | 环境、API 凭证、事件签名和商品目录分别对应 `creem_environment`、`creem_api_key`、`creem_signing_secret`、`creem_product_ids_mapping`                                                                                                       |
| PayPal           | 应用的环境、客户端和已注册 Webhook 对应 `paypal_environment`、`paypal_client_id`、`paypal_client_secret`、`paypal_webhook_id`                                                                                                              |
| Waffo            | 依据商户及店铺资料核对 `waffo_environment`、`waffo_merchant_id`、`waffo_store_id`、`waffo_private_key`、`waffo_webhook_public_key`、`waffo_product_ids_mapping`                                                                            |
| 支付宝、微信支付 | 分别核对 `alipay_app_id`、`alipay_private_key`、`alipay_public_key`、`alipay_notify_url` 或 `wechat_app_id`、`wechat_mch_id`、`wechat_api_v3_key`、`wechat_private_key`、`wechat_serial_no`、`wechat_notify_url`。按商户证书与密钥用途区分 |

按实际渠道核对通知路径 `/api/payment/notify/<provider>` 和浏览器返回路径 `/api/payment/callback`，不可相互替换。核对已有订阅事件和签名配置，保留无关端点。沙盒测试获准后检查结账、服务端通知、订单、到账与权益。通知异常先查环境、订单和签名，不能靠重复付款排错。真实付款、退款和订阅另核对专项授权。

积分发放、消耗、补偿和有效期以服务端规则为准。检查新用户、余额不足与失败后的实际流水，异常时按脱敏订单标识核对，避免重复发放。

## 邮件、通知与发现

| 服务                  | 自行发现与核对                                                                                   | 授权后填写与验收                                                                                                                                                                                                                   |
| --------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 邮件                  | 从发件域列表查验证状态和发件人。按要求核对 DNS 记录，不覆盖已有邮件策略                          | 后台邮件的 `email_provider`，Resend 对应 `resend_sender_email`、`resend_api_key`。Cloudflare 对应 `cloudflare_email_account_id`、`cloudflare_email_api_token`、`cloudflare_email_sender_email`。只向获准收件人试发，核对投递及链接 |
| Microsoft Clarity     | 核对项目域名、严格遮蔽和 Cookie 同意                                                             | 后台 Analytics 的 `clarity_enabled` 与 `clarity_project_id`，见[埋点工作流](analytics-tracking.md)                                                                                                                                 |
| GA4 与其他统计        | 查现有网站属性和 Web 数据流，确认域名、环境、同意策略和已有埋点                                  | 后台统计的 `google_analytics_id` 或 `plausible_domain`、`plausible_src`。无后台时查实际产品支持的统计配置。验证授权环境单次操作只上报一次，避免跨站、重复和敏感参数                                                                |
| Google Search Console | 查匹配的域名或网址前缀资源、所有权状态、验证方式及已提交站点地图                                 | 未验证时取对应验证要求，通过授权 DNS 或站点文件完成。先查正式 Sitemap 是否可读，再按授权验证或提交。登录、资源归属不明确时交接                                                                                                     |
| Bing Webmaster Tools  | 核对目标站点、归属和已有验证记录。若可导入，先核对授权账号、导入范围和是否重复                   | 选择授权的验证方式，核对提交记录和错误原因。Google 与 Bing 各自记证据。已提交不等于已收录                                                                                                                                          |
| 运营通知              | 从通知设置确认事件和接收目标，仅检查当前项目机器人或 Webhook。核对订单、工单、投稿等实际发送逻辑 | 后台通知按渠道配置 `telegram_chat_id` 与 `telegram_bot_token`、`feishu_webhook_url` 与 `feishu_secret`、`wecom_webhook_url` 或 `notify_webhook_url` 与 `notify_webhook_token`。先核对接收方，再经授权试发并查真正触发条件          |

广告与客服按实际需求核对账号、投放域名、隐私披露及接收目标。投放和真实发送须获授权，禁止向真实用户试发。

## 一次联调的完成条件

按依赖顺序复用已验证的环境、账号和域名。对照[内置测试清单](../src/modules/config/settings-test-specs.ts)，只执行获准的项目。后台保存、服务连接、真实业务分别核对并记录。配置改动后核实缓存与重启要求。任何失败回到[排错与恢复](agent-configuration.md#自主排错)，不要另开一份配置清单。
