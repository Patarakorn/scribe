// The pipeline's database, over HTTPS with the server key (PRD 3.5). No SDK: PostgREST and
// Storage are a handful of plain requests. The server key bypasses row-level security, so the
// pipeline itself names the owner in every filter (see stages.ts).
//
// Errors name the operation, the table and the status. Response bodies are not passed on: they
// can quote row contents.
import type { SupabaseConfig } from '../job-log';
import type { Db, Filter, Row } from './types';

function query(filter: Filter): URLSearchParams {
  const params = new URLSearchParams();
  for (const [column, value] of Object.entries(filter)) {
    if (value === null) params.set(column, 'is.null');
    else if (typeof value === 'object' && !Array.isArray(value) && 'not' in value) params.set(column, 'not.is.null');
    else if (typeof value === 'object' && !Array.isArray(value)) params.set(column, 'gt' in value ? `gt.${(value as { gt: string }).gt}` : `lt.${(value as { lt: string }).lt}`);
    else if (typeof value === 'object') params.set(column, `in.(${(value as readonly string[]).map((entry) => `"${entry.replace(/"/g, '')}"`).join(',')})`);
    else params.set(column, `eq.${value}`);
  }
  return params;
}

const LIST_PAGE = 1000;

export function createRestDb(config: SupabaseConfig, fetchImpl: typeof fetch = fetch): Db {
  const headers: Record<string, string> = { apikey: config.serviceKey, 'Content-Type': 'application/json' };
  // New keys (sb_secret_...) are not JWTs and go on apikey only; the legacy key is also the Bearer token.
  if (!config.serviceKey.startsWith('sb_')) headers.Authorization = `Bearer ${config.serviceKey}`;
  const rest = `${config.supabaseUrl}/rest/v1`;

  const guarded = (filter: Filter, action: string, table: string) => {
    if (Object.keys(filter).length === 0) throw new Error(`${action} ${table} needs a filter`);
  };

  return {
    async select(table, filter, options = {}) {
      const params = query(filter);
      if (options.columns) params.set('select', options.columns);
      if (options.limit) params.set('limit', String(options.limit));
      if (options.order) params.set('order', `${options.order}.asc`);
      const response = await fetchImpl(`${rest}/${table}?${params}`, { headers });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`select from ${table} failed with ${response.status}`);
      }
      return (await response.json()) as never;
    },

    async insert(table, rows, options = {}) {
      const list = Array.isArray(rows) ? rows : [rows];
      if (list.length === 0) return;
      const url = options.onConflict ? `${rest}/${table}?on_conflict=${options.onConflict}` : `${rest}/${table}`;
      const prefer = options.onConflict ? 'resolution=ignore-duplicates,return=minimal' : 'return=minimal';
      const response = await fetchImpl(url, { method: 'POST', headers: { ...headers, Prefer: prefer }, body: JSON.stringify(list) });
      await response.body?.cancel();
      if (!response.ok) throw new Error(`insert into ${table} failed with ${response.status}`);
    },

    async update(table, filter, patch) {
      guarded(filter, 'update', table);
      const params = query(filter);
      // Every table the pipeline writes has user_id; asking for it back is how the changed rows are counted.
      params.set('select', 'user_id');
      const response = await fetchImpl(`${rest}/${table}?${params}`, {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify(patch),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`update ${table} failed with ${response.status}`);
      }
      return ((await response.json()) as Row[]).length;
    },

    async remove(table, filter) {
      guarded(filter, 'delete from', table);
      const response = await fetchImpl(`${rest}/${table}?${query(filter)}`, { method: 'DELETE', headers: { ...headers, Prefer: 'return=minimal' } });
      await response.body?.cancel();
      if (!response.ok) throw new Error(`delete from ${table} failed with ${response.status}`);
    },

    async download(bucket, path) {
      const encoded = path.split('/').map(encodeURIComponent).join('/');
      const response = await fetchImpl(`${config.supabaseUrl}/storage/v1/object/${bucket}/${encoded}`, { headers });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`download of ${bucket} failed with ${response.status}`);
      }
      return new Uint8Array(await response.arrayBuffer());
    },

    async upload(bucket, path, bytes, contentType) {
      const encoded = path.split('/').map(encodeURIComponent).join('/');
      const response = await fetchImpl(`${config.supabaseUrl}/storage/v1/object/${bucket}/${encoded}`, {
        method: 'POST',
        // Paths are new each time (a fresh id per picture); a retried step may send the same one again.
        headers: { ...headers, 'Content-Type': contentType, 'x-upsert': 'true', 'cache-control': 'max-age=31536000' },
        body: bytes as unknown as RequestInit['body'],
      });
      await response.body?.cancel();
      if (!response.ok) throw new Error(`upload to ${bucket} failed with ${response.status}`);
    },

    async discard(bucket, paths) {
      // Storage deletes up to a thousand files a call. Asking for one that is gone is fine.
      for (let at = 0; at < paths.length; at += 500) {
        const response = await fetchImpl(`${config.supabaseUrl}/storage/v1/object/${bucket}`, { method: 'DELETE', headers, body: JSON.stringify({ prefixes: paths.slice(at, at + 500) }) });
        await response.body?.cancel();
        if (!response.ok) throw new Error(`delete from ${bucket} failed with ${response.status}`);
      }
    },

    async list(bucket, prefix) {
      // Storage lists a folder a page at a time. A sub-folder comes back with no id.
      const found: { name: string; folder: boolean; created_at?: string }[] = [];
      for (let offset = 0; ; offset += LIST_PAGE) {
        const response = await fetchImpl(`${config.supabaseUrl}/storage/v1/object/list/${bucket}`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ prefix: prefix ? `${prefix}/` : '', limit: LIST_PAGE, offset, sortBy: { column: 'name', order: 'asc' } }),
        });
        if (!response.ok) {
          await response.body?.cancel();
          throw new Error(`list of ${bucket} failed with ${response.status}`);
        }
        const page = (await response.json()) as { name: string; id: string | null; created_at?: string | null }[];
        for (const entry of page) found.push({ name: entry.name, folder: entry.id === null, ...(entry.created_at ? { created_at: entry.created_at } : {}) });
        if (page.length < LIST_PAGE) return found;
      }
    },

    async removeUser(userId) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) throw new Error('delete of a person needs their id');
      // Auth's admin API reads the server key as a Bearer token, whichever kind of key it is.
      const response = await fetchImpl(`${config.supabaseUrl}/auth/v1/admin/users/${userId}`, { method: 'DELETE', headers: { ...headers, Authorization: `Bearer ${config.serviceKey}` } });
      await response.body?.cancel();
      // Gone already: a second run of the same job, or the sweeper coming after it.
      if (!response.ok && response.status !== 404) throw new Error(`delete of a person failed with ${response.status}`);
    },

    async rpc(name, args) {
      const response = await fetchImpl(`${rest}/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(args) });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`call to ${name} failed with ${response.status}`);
      }
      return (await response.json()) as never;
    },
  };
}
