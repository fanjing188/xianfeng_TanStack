import { createHmac, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';

import { db } from '@/core/db';
import { row } from '@/core/guest-ledger';
import { AUTH_SECRET_PLACEHOLDER, envConfigs } from '@/config';
import { riskEvent, riskRule } from '@/config/db/schema';
import { defaults, policySchema } from '@/lib/guest-policy';

export function digest(v: string) {
  if (
    !envConfigs.auth_secret ||
    envConfigs.auth_secret === AUTH_SECRET_PLACEHOLDER
  )
    throw Error('missing_secret');
  return createHmac('sha256', envConfigs.auth_secret).update(v).digest('hex');
}
export function trustedHeader() {
  const key = process.env.GUEST_IP_HEADER;
  return key === 'cf-connecting-ip' || key === 'x-real-ip' ? key : undefined;
}
export function requireNetwork(request: Request) {
  const ip = network(request);
  if (!ip) throw new GuestNetworkError('guest_network_unavailable');
  return ip;
}
export class GuestNetworkError extends Error {}
export function network(request: Request) {
  const key = trustedHeader();
  if (!key) return '';
  const ip = request.headers.get(key)?.trim() ?? '';
  if (!isIP(ip)) return '';
  if (isIP(ip) === 4) return digest('network:' + ip);
  if (ip.includes('%')) return '';
  const normal = new URL('http://[' + ip + ']/').hostname.slice(1, -1);
  if (normal.startsWith('::ffff:')) {
    const pair = normal
      .slice(7)
      .split(':')
      .map((x) => parseInt(x, 16));
    if (pair.length === 2)
      return digest(
        'network:' + pair.flatMap((x) => [x >> 8, x & 255]).join('.')
      );
  }
  const [a, b] = normal.split('::');
  const left = a ? a.split(':') : [],
    right = b ? b.split(':') : [];
  const parts = [
    ...left,
    ...Array(8 - left.length - right.length).fill('0'),
    ...right,
  ];
  return digest('network:' + parts.slice(0, 4).join(':'));
}
export async function policy() {
  const r = await row(riskRule, 'site');
  return {
    revision: r?.revision ?? 0,
    ...(r ? policySchema.parse(JSON.parse(r.data)) : defaults),
  };
}
export async function guestRecoveryEnabled() {
  return !!(await row(riskRule, 'recovery'));
}
export async function audit(owner: string, reason: string) {
  await db().insert(riskEvent).values({
    id: randomUUID(),
    owner,
    reason,
    created: new Date().toISOString(),
  });
}
export function sameOrigin(request: Request) {
  return (
    request.method === 'GET' ||
    request.headers.get('origin') === new URL(envConfigs.app_url).origin
  );
}
