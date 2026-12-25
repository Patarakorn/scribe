// A small Data API client bound to one identity: the caller, or the server.
//
// With the caller's token every read and write goes through row-level security, the same as
// from the app. The server key is for the few things the app has no right to write.

export type Row = Record<string, unknown>;
export type RestResult = { ok: boolean; status: number; rows: Row[]; data: unknown };
export type RestKeys = { supabaseUrl: string; serverKey: string; publishableKey: string };

export function restClient(keys: RestKeys, fetchImpl: typeof fetch, identity: { token: string } | 'server') {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (identity === 'server') {
    headers.apikey = keys.serverKey;
    // New keys (sb_secret_...) are not JWTs and go on apikey only; the legacy key is also the Bearer token.
    if (!keys.serverKey.startsWith('sb_')) headers.Authorization = `Bearer ${keys.serverKey}`;
  } else {
    headers.apikey = keys.publishableKey;
    headers.Authorization = `Bearer ${identity.token}`;
  }
  const base = `${keys.supabaseUrl}/rest/v1/`;

  const send = (method: string, path: string, body?: unknown, prefer?: string) =>
    fetchImpl(base + path, { method, headers: prefer ? { ...headers, Prefer: prefer } : headers, body: body === undefined ? undefined : JSON.stringify(body) });

  const call = async (method: string, path: string, body?: unknown, prefer?: string): Promise<RestResult> => {
    const response = await send(method, path, body, prefer);
    let rows: Row[] = [];
    let data: unknown = null;
    if (response.ok && response.status !== 204) {
      try {
        const parsed = await response.json();
        data = parsed;
        if (Array.isArray(parsed)) rows = parsed as Row[];
      } catch {
        // An empty body on success is fine.
      }
    } else {
      await response.body?.cancel();
    }
    return { ok: response.ok, status: response.status, rows, data };
  };

  return {
    select: (path: string) => call('GET', path),
    /** How many rows match, without reading them. Null when the count could not be read. */
    count: async (path: string): Promise<number | null> => {
      const response = await send('GET', `${path}${path.includes('?') ? '&' : '?'}limit=1`, undefined, 'count=exact');
      await response.body?.cancel();
      const total = Number(response.headers.get('content-range')?.split('/')[1]);
      return response.ok && Number.isFinite(total) ? total : null;
    },
    insert: (table: string, rows: Row | Row[]) => call('POST', table, rows, 'return=minimal'),
    update: (path: string, patch: Row, returning = false) => call('PATCH', path, patch, returning ? 'return=representation' : 'return=minimal'),
    remove: (path: string) => call('DELETE', path, undefined, 'return=minimal'),
    rpc: (name: string, args: Row) => call('POST', `rpc/${name}`, args),
  };
}

export type Rest = ReturnType<typeof restClient>;
