import { publicTools } from '@/product/tools';

import {
  readTaskEntry,
  taskPagePath,
  type PublicTaskEntry,
} from '@/lib/task-entry';

import { locales } from '../../project.inlang/settings.json';

export function ownerTaskEntry(
  parameters: string | null
): PublicTaskEntry | undefined {
  const entry = readTaskEntry(parameters);
  if (!entry || !publicTools.some(({ id }) => id === entry.tool)) return;
  return { tool: entry.tool, page: entry.page, guest: entry.guest };
}

// Referrer is a diagnostic hint only. Return a registered public path and
// never use it to choose an offer, price, account, or access rights.
export function toolTaskEntry(
  request: Request,
  tool: string,
  submissionPages: readonly string[] = []
): PublicTaskEntry {
  const referrer = request.headers.get('referer');
  if (!referrer) return { tool };
  try {
    const url = new URL(referrer);
    if (
      url.origin !== new URL(request.url).origin ||
      url.username ||
      url.password
    )
      return { tool };
    const path = url.pathname.replace(/\/$/, '') || '/';
    const prefix = path.split('/')[1];
    const unprefixed = locales.includes(prefix)
      ? path.slice(prefix.length + 1) || '/'
      : path;
    const registered = publicTools.find((item) => item.id === tool)?.path;
    const page = [registered, ...submissionPages].find(
      (p) => p === unprefixed && taskPagePath.safeParse(p).success
    );
    return { tool, page };
  } catch {
    return { tool };
  }
}
