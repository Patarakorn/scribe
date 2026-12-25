// Small helpers every function uses to read its settings.

/** Hosts that can only be this machine: the local stack as functions and tools reach it. */
export const LOCAL_HOSTS = new Set(['kong', 'localhost', '127.0.0.1', 'host.docker.internal', '[::1]']);

/** True when the project address is the local stack. The stand-ins for the models and the queue exist for it only. */
export function isLocalUrl(url: string | undefined): boolean {
  try {
    return url !== undefined && LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** The platform hands keys over as a JSON object of named keys. This picks "default", or the first one. */
export function firstKey(raw: string | undefined): string | undefined {
  try {
    const named = JSON.parse(raw ?? '{}') as Record<string, unknown>;
    if (typeof named.default === 'string') return named.default;
    return Object.values(named).find((value): value is string => typeof value === 'string');
  } catch {
    return undefined;
  }
}
