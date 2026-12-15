import { createFileRoute } from '@tanstack/react-router';
import { capabilities } from '@/product/capabilities';
import { toTaskView } from '@/server/ai-tasks/moderation';
import { getPrivateTaskReadUrl } from '@/server/ai-tasks/private-preview';
import {
  businessSession,
  credential,
  guestCookie,
  initialize,
  linkAccount,
  logout,
  verify,
  visitor,
} from '@/server/guest/identity';
import { policy, sameOrigin } from '@/server/guest/shared';
import { eq } from 'drizzle-orm';
import { z } from 'zod';

import { getAuth } from '@/core/auth';
import { db } from '@/core/db';
import { row } from '@/core/guest-ledger';
import { guestSession, riskRule } from '@/config/db/schema';
import { getTasks } from '@/modules/ai-tasks/service';
import { getBalance } from '@/modules/credits/service';
import { findTaskRun } from '@/modules/tasks/service';
import { enforceMinIntervalRateLimit } from '@/lib/rate-limit';
import { respData, respErr } from '@/lib/resp';
import { readToolJson } from '@/components/tools/tool-api.server';

const headers = { 'Cache-Control': 'private, no-store' };
async function GET({ request }: { request: Request }) {
  try {
    const g = await visitor(request);
    const cfg = await policy();
    if (new URL(request.url).searchParams.has('history')) {
      if (
        !g ||
        !capabilities.tasks ||
        (await businessSession(request, 'read'))?.user.id !== g.owner
      )
        return respErr('Unauthorized', { status: 401, headers });
      const byOwner = enforceMinIntervalRateLimit(request, {
        keyPrefix: 'guest-history',
        intervalMs: 150,
        extraKey: g.owner,
      });
      if (byOwner) return byOwner;
      const page = z.coerce
        .number()
        .int()
        .min(1)
        .max(10000)
        .parse(new URL(request.url).searchParams.get('page') || 1);
      const list = await getTasks({ userId: g.owner, page, limit: 10 });
      return respData(
        await Promise.all(
          list.map(async (t) => {
            const run = await findTaskRun(t.id);
            const view = await toTaskView(
              {
                getReadUrl: async (k) =>
                  t.provider === 'tools_mock' && t.model === 'landscape_fixture'
                    ? '/api/tools/ai?id=' + t.id + '&image=1'
                    : getPrivateTaskReadUrl(run?.typeKey ?? 'ai', k),
              },
              t
            );
            return { ...view, created: t.createdAt, model: t.model };
          })
        ),
        { headers }
      );
    }
    const reply = new Headers(headers);
    const ttl = cfg.days * 86400;
    if (g && Date.parse(g.expires) < Date.now() + ttl * 750) {
      await db()
        .update(guestSession)
        .set({ expires: new Date(Date.now() + ttl * 1000).toISOString() })
        .where(eq(guestSession.id, g.id));
      reply.set('Set-Cookie', guestCookie(credential(request), ttl));
    }
    const account = g?.email
      ? await getAuth().api.getSession({ headers: request.headers })
      : null;
    const canLink = !!(
      account?.user.emailVerified &&
      account.user.email.trim().toLowerCase() === g?.email
    );
    const linked = canLink && g?.linkedUser === account?.user.id;
    return respData(
      {
        canLink,
        linked,
        active: !!g,
        verified: !!g?.email,
        submit: cfg.submit,
        purchase: cfg.purchase,
        login: cfg.login,
        challenge: cfg.challenge,
        siteKey: cfg.siteKey,
        balance: g && capabilities.credits ? await getBalance(g.owner) : 0,
        recoverable: cfg.purchase || !!(await row(riskRule, 'recovery')),
      },
      { headers: reply }
    );
  } catch {
    return respErr('unavailable', { status: 503, headers });
  }
}
const payload = z.discriminatedUnion('action', [
  z.object({
    action: z.enum(['initialize', 'logout', 'revoke', 'link', 'unlink']),
  }),
  z.object({
    action: z.literal('email'),
    email: z.string().max(254),
    purpose: z.enum(['recover', 'bind']),
    code: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
    owner: z.uuid().optional(),
    keepCurrent: z.boolean().optional(),
  }),
]);
async function POST({ request }: { request: Request }) {
  if (!sameOrigin(request))
    return respErr('Forbidden', { status: 403, headers });

  try {
    const data = payload.parse(await readToolJson(request, 2048));
    const limited = enforceMinIntervalRateLimit(request, {
      keyPrefix: 'guest-' + data.action,
      intervalMs: 200,
    });
    if (limited) return limited;
    let cookie: string | undefined;
    if (data.action === 'initialize') cookie = await initialize(request);
    else if (data.action === 'email') {
      if (data.purpose === 'recover' && !(await row(riskRule, 'recovery')))
        throw Error();
      const out = await verify(request, data);
      if (out.choices) return respData({ choices: out.choices }, { headers });
      cookie = out.cookie;
    } else {
      const g = await visitor(request);
      if (!g) throw Error();
      if (data.action === 'link' || data.action === 'unlink')
        await linkAccount(request, g, data.action === 'link');
      else cookie = await logout(g, data.action === 'revoke');
    }
    return respData(
      { ok: true },
      { headers: cookie ? { ...headers, 'Set-Cookie': cookie } : headers }
    );
  } catch {
    return respErr('guest_request_failed', { status: 400, headers });
  }
}
export const Route = createFileRoute('/api/guest')({
  server: { handlers: { GET, POST } },
});
