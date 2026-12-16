import { randomInt, randomUUID } from 'node:crypto';
import { and, eq, gt, lt, ne, sql } from 'drizzle-orm';
import { z } from 'zod';

import { getAuth, getAuthCookiePrefix, getEmailProvider } from '@/core/auth';
import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { row, throttle } from '@/core/guest-ledger';
import { envConfigs } from '@/config';
import {
  guestVerification as codes,
  guestIdentity as identities,
  guestSession as sessions,
  user,
} from '@/config/db/schema';
import { getAllConfigs } from '@/modules/config/service';

import { audit, digest, network, policy, sameOrigin } from './shared';

const secure = envConfigs.app_url.startsWith('https:');
const name = (secure ? '__Host-' : '') + getAuthCookiePrefix() + '-guest';
export const guestCookie = (v: string, age: number) =>
  name +
  '=' +
  v +
  '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
  age +
  (secure ? '; Secure' : '');
function requireSecureTransport() {
  if (
    !secure &&
    process.env.NODE_ENV === 'production' &&
    !['localhost', '127.0.0.1', '[::1]'].includes(
      new URL(envConfigs.app_url).hostname
    )
  )
    throw Error('https_required');
}
const iso = (ms = 0) => new Date(Date.now() + ms).toISOString();
const token = () => randomUUID() + randomUUID();
function browserTicket(request: Request) {
  const [id, signature] = readCookie(request).split('.');
  return z.uuid().safeParse(id).success && signature === digest('device:' + id)
    ? id
    : randomUUID();
}
function readCookie(request: Request) {
  const v = request.headers
    .get('cookie')
    ?.split(';')
    .map((x) => x.trim())
    .find((x) => x.startsWith(name + '='))
    ?.slice(name.length + 1);
  return v ?? '';
}
export function credential(request: Request) {
  const v = readCookie(request);
  return v.length === 72 ? v : '';
}
export async function visitor(request: Request) {
  const raw = credential(request);
  if (!raw || !sameOrigin(request)) return null;
  const s: typeof sessions.$inferSelect = await row(sessions, digest(raw));
  if (!s || s.expires <= iso()) return null;
  const target = await row(user, s.owner);
  if (target?.type !== 'guest') return null;
  const i = await row(identities, s.owner);
  return { ...s, email: (i?.email ?? '') as string };
}
export async function businessSession(
  request: Request,
  mode: 'submit' | 'purchase' | 'read' | 'post'
) {
  const account = await getAuth().api.getSession({ headers: request.headers });
  if (account?.user && !credential(request)) return account;
  const guest = await visitor(request);
  if (
    account?.user &&
    (!guest ||
      guest.linkedUser !== account.user.id ||
      !account.user.emailVerified ||
      guest.email !== account.user.email.trim().toLowerCase())
  )
    return account;
  if (!guest) return null;
  const cfg = await policy();
  if (mode === 'purchase' && account?.user && !cfg.purchase) return account;
  if (mode === 'submit' && !cfg.submit && !account?.user) return null;
  if (!account?.user) guest.linkedUser = null;
  if (mode === 'post' && (!cfg.purchase || !guest.email)) return null;
  if (mode === 'purchase') {
    if (!cfg.purchase || !guest.email) return null;
    try {
      await throttle('checkout-burst:' + guest.owner, 1, 3000);
      await throttle('checkout:' + guest.owner, 6, 600000);
      await throttle(
        'checkout-ip:' + (network(request) || 'unknown'),
        40,
        600000
      );
    } catch {
      await audit(guest.owner, 'checkout_limit').catch(() => {});
      return null;
    }
  }
  return {
    guest,
    user: { id: guest.owner, email: guest.email, name: 'Guest', image: null },
  };
}
export type Visitor = NonNullable<Awaited<ReturnType<typeof visitor>>>;

async function renewSession(request: Request, guest: Visitor, age: number) {
  await db()
    .update(sessions)
    .set({ expires: iso(age * 1000) })
    .where(eq(sessions.id, guest.id));
  return guestCookie(credential(request), age);
}

export async function refreshGuestSession(
  request: Request,
  guest: Visitor,
  days: number
) {
  const age = days * 86400;
  if (Date.parse(guest.expires) < Date.now() + age * 750)
    return renewSession(request, guest, age);
}

// Link only this browser. Balances and ownership remain separate and reversible.
export async function linkAccount(request: Request, g: Visitor, link: boolean) {
  const account = await getAuth().api.getSession({ headers: request.headers });
  if (
    !account?.user ||
    !g.email ||
    !account.user.emailVerified ||
    account.user.email.trim().toLowerCase() !== g.email
  )
    throw Error('verification_required');
  await db()
    .update(sessions)
    .set({ linkedUser: link ? account.user.id : null })
    .where(eq(sessions.id, g.id));
}
export async function initialize(request: Request) {
  requireSecureTransport();
  const [cfg, g] = await Promise.all([policy(), visitor(request)]);
  const age = cfg.days * 86400;
  const expires = iso(age * 1000);
  if (g) return renewSession(request, g, age);
  if (!cfg.submit && !cfg.purchase) throw Error('disabled');
  await throttle('init:' + (network(request) || 'unknown'), 40, 3600000);
  const raw = token(),
    owner = randomUUID();
  await atomic((q) => [
    q.insert(user).values({
      id: owner,
      name: 'Guest',
      type: 'guest',
      email: owner + '@guest.invalid',
    }),
    q.insert(sessions).values({
      id: digest(raw),
      device: browserTicket(request),
      owner,
      expires,
    }),
  ]);
  return guestCookie(raw, age);
}
export async function logout(g: Visitor, others: boolean) {
  await db()
    .delete(sessions)
    .where(
      others
        ? and(eq(sessions.owner, g.owner), ne(sessions.id, g.id))
        : eq(sessions.id, g.id)
    );
  return others
    ? ''
    : guestCookie(g.device + '.' + digest('device:' + g.device), 365 * 86400);
}
const mail = z
  .email()
  .max(254)
  .refine((x) => !x.endsWith('.invalid'));
export async function verify(
  request: Request,
  input: {
    email: string;
    purpose: 'bind' | 'recover';
    code?: string;
    owner?: string;
    keepCurrent?: boolean;
  }
) {
  requireSecureTransport();
  const email = mail.parse(input.email.trim().toLowerCase());
  const g = await visitor(request);
  const bind = input.purpose === 'bind';
  const cfg = await policy();
  if (bind && (!cfg.purchase || !g || g.email)) throw Error('unavailable');
  const net = network(request) || 'unknown';
  if (g) await throttle('mail-owner:' + g.owner, 20, 600000);
  const id = digest(JSON.stringify([input.purpose, email, bind ? g?.id : '']));
  const where = eq(codes.id, id);
  if (input.code === undefined) {
    await throttle('mail:' + digest(email), 1, 60000);
    await throttle('send:' + net, 15, 3600000);
    const ctx = getEmailProvider(await getAllConfigs());
    if (!ctx) throw Error('unavailable');
    const code = String(randomInt(100000, 1000000));
    await atomic((q) => [
      q.delete(codes).where(where),
      q.insert(codes).values({
        id,
        digest: digest(id + code),
        attempts: 0,
        expires: iso(600000),
      }),
    ]);
    const text =
      (bind
        ? 'Confirm purchase email / 确认付款邮箱'
        : 'Restore purchases and private results / 找回订单和私有结果') +
      ' · ' +
      code +
      ' · 10 min';
    const result = await ctx.provider.sendEmail({
      to: email,
      subject: envConfigs.app_name + ' · Verification / 验证',
      text,
      html: '<p>' + text + '</p>',
    });
    if (!result.success) throw Error('unavailable');
    return {};
  }
  await throttle('verify:' + net, 40, 600000);
  const r = await row(codes, id);
  if (!r || r.expires <= iso() || r.attempts >= 5) throw Error('invalid');
  const expected = digest(id + input.code);
  if (expected !== r.digest) {
    await db()
      .update(codes)
      .set({ attempts: sql`${codes.attempts}+1` })
      .where(and(where, eq(codes.digest, r.digest)));
    throw Error('invalid');
  }
  // Guard against case/accent insensitive database collations returning other addresses.
  const records: (typeof identities.$inferSelect)[] = await db()
    .select()
    .from(identities)
    .where(eq(identities.email, email));
  const matches = records
    .filter((i) => i.email === email)
    .map(({ id, created }) => ({ id, created }));
  if (!bind && !matches.some((m) => m.id === input.owner)) {
    if (!matches.length) throw Error('invalid');
    return { choices: matches };
  }
  const raw = token(),
    age = cfg.days * 86400;
  const owner = bind ? g!.owner : input.owner!;
  // Consume with a guarded update, leaving a tombstone so concurrent checks cannot pass an empty guard.
  await atomic((q) => [
    guard({
      table: codes,
      column: 'attempts',
      where,
      require: and(
        eq(codes.digest, expected),
        lt(codes.attempts, 5),
        gt(codes.expires, iso())
      )!,
      message: 'expired',
    }),
    q.update(codes).set({ attempts: 5, digest: '' }).where(where),
    !bind &&
      input.keepCurrent &&
      g &&
      !g.email &&
      g.owner !== owner &&
      q.insert(identities).values({ id: g.owner, email, created: iso() }),
    bind && q.insert(identities).values({ id: owner, email, created: iso() }),
    g && q.delete(sessions).where(eq(sessions.id, g.id)),
    q.insert(sessions).values({
      id: digest(raw),
      owner,
      device: g?.device ?? browserTicket(request),
      expires: iso(age * 1000),
    }),
  ]);
  await audit(owner, bind ? 'email_bound' : 'recovered').catch(() => {});
  return { cookie: guestCookie(raw, age) };
}
