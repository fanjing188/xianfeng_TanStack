let catalog: Readonly<Record<string, unknown>> | undefined;

export async function loadAdminMessages() {
  catalog ??= (await import('@/paraglide/messages.js')).m;
}

export function getAdminMessage(key: string) {
  return catalog && Object.hasOwn(catalog, key) ? catalog[key] : undefined;
}

// An eager route module may hold a function reference before hydration.
// Resolve the actual Paraglide function on invocation, preserving parameters.
export const m = new Proxy(Object.create(null) as Record<string, unknown>, {
  get(_target, key) {
    if (typeof key !== 'string') return undefined;
    return (
      getAdminMessage(key) ??
      ((...args: unknown[]) => {
        const message = getAdminMessage(key);
        return typeof message === 'function'
          ? Reflect.apply(message, undefined, args)
          : key;
      })
    );
  },
});
