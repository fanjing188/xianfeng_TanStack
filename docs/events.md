# 用户时间线与产品事件

### Product events (admin user timeline)

The admin user detail page shows a timeline of everything a user did. Orders,
subscriptions, credits, AI tasks and tickets appear automatically. For
anything else:

- **Nothing records it yet** (paywall hit, plan picked, risk flag): register
  the kind in `src/product/events.ts`, then record it.
  - Server: `await recordEvent({ userId, kind, detail })` from
    `@/modules/events/service`. It never throws. Call it from the API route,
    not from another module's service, because modules don't import each
    other.
  - Browser: `track(kind, detail)` from `@/lib/track`, only for kinds marked
    `client: true`. Never mark money, risk or permission events `client`,
    because anyone can send those.
  - `detail` is flat: at most 10 keys of short strings, numbers or booleans.
    Never put secrets or personal data in it.
- **Already a row in your own table**: add a source to
  `src/server/admin/timeline-sources.ts` instead of recording it twice.
- Label each kind with `admin.user_detail.timeline_<kind>` in both
  `messages/en.json` and `messages/zh.json`.
