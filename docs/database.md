# 数据库与原子写入

## 积分消费与撤销

消费按过期时间、创建时间和 ID 分页，永不过期的发放记录排在最后。单次最多使用 12,000 笔。每组 31 笔通过 CASE 做相对扣减或恢复，存在性校验每组最多 90 个 ID。MySQL 使用 CHAR 游标及 SIGNED 金额，SQLite 和 PostgreSQL 使用 TEXT 游标及 INTEGER 金额。MySQL 超过 65,535 字节的明细与主流水在同一事务内分片保存。撤销前按所有者和分片序号读回并校验总额。隐藏的 `receipt_part` 记录是消费凭证的一部分，应随主流水保留。

### Schema change workflow

light 与 server 默认跳过建库。安装或构建按现有机制补齐缺失的工作副本，不代表库已迁移。任何环境先核对站点、方言、实际连接目标与授权。`pnpm db:setup` 会覆盖工作副本，切换方言前保护定制并对照迁移。`pnpm rbac:init` 仅用于获准的全新库，升级按[升级说明](../UPGRADING.md)补齐权限，不重置已有角色。

共享表同步修改 SQLite、PostgreSQL 和 MySQL 三份模板，执行 `pnpm check:contracts`。类型、默认值、索引、外键和真实迁移另行核查，保护站点私有工作副本。以下步骤仅限已授权的可处置开发库。

1. Edit `src/config/db/schema.ts`
2. `pnpm db:push`

**Production**

1. Edit `src/config/db/schema.ts`
2. `pnpm db:generate` — creates migration SQL in `/drizzle/`
3. Review the generated SQL — check for destructive operations (DROP COLUMN, etc.)
4. Review rollback options and obtain authorization before applying `pnpm db:migrate`.

## Database Schema

**`schema.ts` is gitignored** — it's the user's working copy generated from a template.

Three dialect templates are committed to git:

- `src/config/db/schema.sqlite.ts` — SQLite (default)
- `src/config/db/schema.postgres.ts` — PostgreSQL
- `src/config/db/schema.mysql.ts` — MySQL

**Setup:** Set `DATABASE_PROVIDER` in `.env.development` and follow the schema change workflow above. `drizzle.config.ts` reads the dialect automatically.

Each template exports **strong types** for all tables (`User`, `NewUser`, `Order`, `NewOrder`, etc.) via `$inferSelect` / `$inferInsert`. Use these in service functions instead of `any`.

**Auth:** `user`, `session`, `account`, `verification`
**Business:** `order`, `subscription`, `credit`, `apikey`, `inviteCode`, `userInvite`
**RBAC & Admin:** `role`, `permission`, `rolePermission`, `userRole`, `adminExecution`
**Content & Events:** `post`, `guestPost`, `taxonomy`, `config`, `userEvent`
**AI & Shared tasks:** `aiTask`, `chat`, `chatMessage`, `taskRun`, `taskEvent`, `taskRequest`
**Guest & Promotions:** `guestSession`, `guestIdentity`, `guestVerification`, `promotionCampaign`, `promotionUsage`, `promotionReservation`, `promotionBudget`, `riskEvent`, `riskRule`
**Support:** `ticket`, `ticketMessage`

### Database queries

```ts
import { eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { someTable } from '@/config/db/schema';

const rows = await db()
  .select()
  .from(someTable)
  .where(eq(someTable.userId, id));
```

### Atomic writes (money, credits, anything multi-statement)

**Never use `db().transaction()` for writes that must succeed together.** D1 has
no interactive transactions, and on D1 `transaction()` just runs the callback
statement by statement. A failure halfway leaves partial data, such as a paid
order with no credits. Use `atomic()` from `@/core/db/atomic` instead. It runs
the steps as one `batch()` on D1/SQLite/Turso and as a real transaction on
Postgres/MySQL:

```ts
import { atomic, AtomicGuardError, guard } from '@/core/db/atomic';

// 1. Read everything first, and decide in JS (no reads between writes).
// 2. Build every write up front from `q` (never `db()`), and state each
//    condition as a guard instead of an `if`.
try {
  await atomic((q) => [
    guard({
      table: order,
      column: 'userId', // any NOT NULL column of `table`
      where: eq(order.id, id),
      require: eq(order.status, 'created'), // must hold for every matched row
      message: 'Order already settled',
    }),
    q.update(order).set({ status: 'paid' }).where(eq(order.id, id)),
    credits > 0 && q.insert(credit).values(newCredit), // falsy steps are skipped
  ]);
} catch (e) {
  if (e instanceof AtomicGuardError) return; // lost the race: already handled
  throw e;
}
```

- Guards see the earlier steps' writes. Use them as preconditions (claim a
  row before updating it) or postconditions (`remaining_credits >= 0` after a
  relative decrement).
- Prefer relative updates (``sql`${col} - ${n}` ``) plus a guard over writing
  values computed from a stale read.
- Credits: `planConsume()` / `planDeductForRefund()` return steps you can
  bundle into your own `atomic()` call (see `ai-tasks/service.ts`).
- D1 limits: at most **100 bound parameters per statement**, so chunk large
  `inArray` lists (≤ 90) and multi-row inserts. Keep a batch to a modest number
  of statements.
- Test on the D1 path: `pnpm test:atomic` (SQLite batch),
  `pnpm test:atomic:d1` (real local D1 via wrangler), and
  `ATOMIC_PG_URL=… pnpm test:atomic:pg` (Postgres transaction).
