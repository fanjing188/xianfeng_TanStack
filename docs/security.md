# 鉴权、资金与数据安全

## Security & Integrity Rules for New Features

同样适用于修改已有功能。对照 [AGENTS.md](../AGENTS.md) 和[提交审查清单](../.claude/skills/security-scan/references/checklist.md)，用实际请求路径验证服务端身份及字段白名单，测试跨账号读取、无权操作、重复回调和并发结算。自动门禁不能代替业务审查。

These come from real findings. Follow them for every feature that touches
money, credits, permissions, secrets, or user input:

1. **Money and credits** — see [atomic writes](database.md)
   - Never trust a price, amount, credits or plan from the request; look them
     up in the server catalog (`src/config/pricing.ts`).
   - Charge each provider in its own currency, and never reuse a USD amount as
     CNY.
   - Every write that grants or takes away value goes through `atomic()` with
     a claim guard, so retries and concurrent webhooks act exactly once.
   - Back the claim with a database unique key (e.g. `grant_<orderNo>`) so
     that a status edit can't make it run twice.
   - Money states (`paid`, `refunding`, `refunded`) change only through the
     payment flows. Admin edit endpoints must not set them or move an order
     out of them.
2. **Webhooks and callbacks**
   - A valid signature only proves the provider sent the message. Also check
     that it is for **this** merchant/app (`app_id`, `mchid`, account) and that
     the amount and currency match the order before settling.
   - Make every handler idempotent.
3. **Permissions**
   - Every new admin operation gets its own permission code.
   - Actions that move money or grant privileges (refunds, credits, roles,
     settings) get a **dedicated** code that is listed explicitly in seeds,
     never reached through a wildcard such as `admin.payments.*`.
   - Code that assigns roles or permissions must reject anything beyond the
     caller's own permissions (`beyondCeiling` in `src/server/admin/ceiling.ts`).
4. **Secrets**
   - Store secrets through `saveConfigs` (configure `CONFIG_ENCRYPTION_KEY` for encryption at rest) and return them
     only masked.
   - If a setting is a URL that a saved secret gets sent to, add it to
     `ENDPOINT_SECRETS` in `src/modules/config/service.ts`. Changing the URL
     then requires re-entering the secret.
   - Never log or echo keys. Agent keys are hash-only and shown once.
5. **Abuse limits**
   - Rate-limit with `enforceMinIntervalRateLimit`: by IP before auth, then
     again with `extraKey: session.user.id` after auth. Never key on cookies.
   - Uploads: allow-list MIME types (no SVG), and cap file count, per-file size
     and total size.
   - A setting that becomes a `<script src>` or other executable URL needs a
     host allow-list taken from deployment env, not from settings. "https"
     alone is not trust.
6. **Accounts**
   - Don't auto-link or auto-verify identities. Keep better-auth's
     `requireLocalEmailVerified`.
   - Agent and service accounts are `user.type = 'api'`. Exclude them from user
     lists and analytics.
7. **Tests**
   - Add a test under `tests/` for any change to money, credits or permissions,
     including the concurrent case.

When a change requires existing projects to act (schema, env, permission
codes, renamed exports, user-visible behavior), add an entry to
`UPGRADING.md` in the same change.
