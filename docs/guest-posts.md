# 付费投稿

### Guest posts (paid articles)

Off until an admin turns on Settings → Users → Guest Posts. Outside authors
write at `/settings/guest-posts` and pay to submit; an admin reviews at
`/admin/guest-posts` and approves (publishes to `/blog`), requests changes
(the author resubmits free) or rejects, which refunds the order. `/guest-post` is the public pitch page. Packages and prices
live in `src/product/pricing.ts` (like the main plans): edit the
`kind: 'guest_post'` entries, or add one in the same shape.

- The article is a `post` row with `type = 'guest'`, kept `draft` until
  approved; `guest_post` tracks the submission. Its checkout orders carry
  `order.reference = 'guest_post:<id>'`: settlement reads it to submit the
  paid draft, and a refund of that order rejects the submission (or takes a
  published one down) in the same atomic write.
  The generic posts admin/API refuses `guest` posts.
- `order.reference` is the generic hook for any product tied to a specific
  record (`<kind>:<id>`): pass `reference` to `createCheckout()`, then
  fulfill from `existingOrder.reference` in `settleCheckoutOrder`.
- Packages are `pricingCatalog` entries with `kind: 'guest_post'` (price and
  `maxLinks`). They're sold only by `/api/guest-posts/$id/checkout`; the
  generic checkout refuses them.
- Rejecting refunds, so it has its own permission (`admin.guest-posts.reject`)
  that seeds never grant through a wildcard. No admin action marks one paid. Every
  external link in a guest post renders `rel="sponsored nofollow"` and the
  page shows a Sponsored label. Keep both: search engines require them for
  paid links.
- On the published page, its external links also get
  `utm_source=<site host>&utm_medium=guest_post` (render time only; links
  the author already tagged with any `utm_` parameter are left alone).
- Authors pick the slug (`normalizeSlug`: 3–80 chars of `a-z0-9-`); an empty
  one comes from the title. `?preview=1` on `/blog/<slug>` shows an unpublished
  post to its author and to admins only (noindex).
- Word/link limits are counted by `src/lib/guest-post-rules.ts`, shared by the
  server and the editor so a submit that would fail never saves.
- A paid submit or a resubmit calls `notifyGuestPostSubmitted` (bot message,
  `notify_guest_post_enabled`, on by default). No emails: authors read the
  review result on their list page. Keep it that way unless the project adds
  a mail flow for everything.
