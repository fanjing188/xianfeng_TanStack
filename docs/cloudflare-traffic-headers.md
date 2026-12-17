# Cloudflare 流量分类请求头

Cloudflare Free 支持 Request Header Transform Rules。为正式域名在
**Rules → Overview → Create rule → Request Header Transform Rule**
新建规则，匹配 `http.host eq "example.com"`。同一规则覆盖设置三项请求头。

| 操作        | Cloudflare 请求头        | 值                         |
| ----------- | ------------------------ | -------------------------- |
| Set dynamic | `X-Traffic-Verified-Bot` | `to_string(cf.client.bot)` |
| Set dynamic | `X-Traffic-ASN`          | `to_string(ip.src.asnum)`  |
| Set static  | `X-Traffic-Edge-Secret`  | 运维在受控位置生成的随机值 |

Cloudflare 保留 `x-cf-*` 和 `cf-*` 前缀。应用所读的
`X-CF-Verified-Bot`、`X-CF-ASN` 由 1Panel 在真正执行
`proxy_pass` 的 Nginx location 中映射。保留该 location 原有的请求头配置，追加以下三行。

```nginx
proxy_set_header X-CF-Verified-Bot $http_x_traffic_verified_bot;
proxy_set_header X-CF-ASN $http_x_traffic_asn;
proxy_set_header X-Traffic-Edge-Secret $http_x_traffic_edge_secret;
```

[Cloudflare 规则额度](https://developers.cloudflare.com/rules/transform/#availability) ·
[Cloudflare 请求头限制](https://developers.cloudflare.com/rules/transform/request-header-modification/#important-remarks) ·
[表达式支持字段](https://developers.cloudflare.com/rules/transform/request-header-modification/reference/fields-functions/) ·
[Nginx 请求头覆盖与继承](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header)

1. 核对域名的橙云代理，确认实际源站流量经本站 Cloudflare 区域认证，或通过 Cloudflare Tunnel 到达。封闭可绕过该路径的应用端口。仅有 Cloudflare IP 白名单时，仍需验证区域级源站保护。
2. 核对 1Panel 的生效配置，确保 Nginx 总是覆盖传给应用的 `X-CF-Verified-Bot` 和 `X-CF-ASN`。核对当前 `GUEST_IP_HEADER` 对应的 `CF-Connecting-IP` 或 `X-Real-IP` 确实由可信代理提供或覆盖。
3. 用 `nginx -t` 校验配置，按批准的发布流程重载。在隔离环境验证经代理到达的正常浏览器及 UA 自称 Googlebot 的请求。相同客户端自带的 `X-CF-Verified-Bot` 值应被覆盖，可信的 `false` 或 `0` 将后者计为 `spoofed`。Cloudflare 的 `true` 表示已知爬虫，无法证明 UA 所声明的具体家族。
4. 核对日志和诊断输出没有打印认证头、原始 IP、Cookie 或查询参数。

[Cloudflare 源站保护](https://developers.cloudflare.com/fundamentals/security/protect-your-origin-server/) ·
[Cloudflare 已知爬虫字段](https://developers.cloudflare.com/ruleset-engine/rules-language/fields/reference/cf.client.bot/)

## 服务端环境与统计口径

在本站私有 `.env.production` 中可选配置 `TRAFFIC_EDGE_SECRET`，值与规则一致。
重启应用使配置生效。没有配置或值不一致时，忽略边缘地理信息、爬虫标记和 ASN。没有可信来源地址或有效 `AUTH_SECRET` 时，
页面仍计请求数，访客估算、采样及信标关联缺少网络标识。

明细写入经限流，保留最近七天。路径保留为允许的公开路由或分组，
来源仅存已知 UTM 来源名或外部域名。访客数按进程、小时和统计维度用
HMAC 网络标识估算。共享 IPv4 或 IPv6 /64、跨小时和跨页面会影响去重；
服务重启或拥塞期间可能丢失缓冲。风控滑动窗口按应用进程维护。

漏斗各阶段以同一 UTC 小时窗口统计。访客试用取预留账本中的
`held` 与 `success`，与仍占用的活动计数同口径。注册和订单采用已有
首触达来源及国家，订单排除续订，已付按支付时间统计历史成功转化。
现有访客试用无法按来源、国家或落地页归因，注册与订单也缺少落地页。
这些筛选下，相应阶段返回零作为无归因数据。各阶段无法连接成同一批访客的转化率。
