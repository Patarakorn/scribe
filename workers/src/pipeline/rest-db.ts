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
    else if (typeof value === 'object') params.set(column, `in.(${(value as readonly string[]).map((entry) => `"${entry.replace(/"/g, '')}"`).join(',')})`);
    else params.set(column, `eq.${value}`);
  }
  return params;
}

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
  };
}
