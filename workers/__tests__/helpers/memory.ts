// An in-memory stand-in for the database and file store the pipeline writes to. It applies
// filters the way the real one does (every filter must match), so a missing user_id filter shows.
import type { Db, Filter, Row } from '../../src/pipeline/types';

const matches = (row: Row, filter: Filter) =>
  Object.entries(filter).every(([column, wanted]) => {
    const value = row[column] ?? null;
    if (Array.isArray(wanted)) return wanted.includes(value as string);
    if (wanted !== null && typeof wanted === 'object' && 'not' in wanted) return value !== null;
    if (wanted !== null && typeof wanted === 'object') return value !== null && ('gt' in wanted ? String(value) > (wanted as { gt: string }).gt : String(value) < (wanted as { lt: string }).lt);
    return value === wanted;
  });

export type Memory = ReturnType<typeof memory>;

/** A database function the stand-in should answer: its arguments, and the tables to read. */
export type Rpc = (args: Row, table: (name: string) => Row[]) => unknown;

export function memory(seed: Record<string, Row[]> = {}, files: Record<string, Uint8Array> = {}, rpcs: Record<string, Rpc> = {}) {
  const tables: Record<string, Row[]> = {};
  for (const [name, rows] of Object.entries(seed)) tables[name] = rows.map((row) => ({ ...row }));
  const table = (name: string) => (tables[name] ??= []);
  const log: { op: string; table: string; filter?: Filter; patch?: Row }[] = [];
  let nextId = 1;
  /** People whose accounts were deleted, in order. */
  const removed: string[] = [];

  const db: Db = {
    async select(name, filter, options = {}) {
      log.push({ op: 'select', table: name, filter });
      const rows = table(name).filter((row) => matches(row, filter));
      const by = options.order;
      if (by) rows.sort((a, b) => (typeof a[by] === 'number' && typeof b[by] === 'number' ? (a[by] as number) - (b[by] as number) : String(a[by]).localeCompare(String(b[by]))));
      return rows.slice(0, options.limit ?? rows.length).map((row) => ({ ...row })) as never;
    },
    async insert(name, rows, options = {}) {
      const list = Array.isArray(rows) ? rows : [rows];
      log.push({ op: 'insert', table: name });
      // As the real API has it: rows sent together must all carry the same columns.
      const columns = (row: object) => Object.keys(row).sort().join(',');
      if (list.some((row) => columns(row) !== columns(list[0]))) throw new Error(`insert into ${name} failed with 400: All object keys must match`);
      for (const row of list) {
        const keys = options.onConflict?.split(',');
        if (keys && table(name).some((existing) => keys.every((key) => existing[key] === row[key]))) continue;
        const unique = name === 'areas' && table(name).some((a) => a.user_id === row.user_id && !a.deleted_at && String(a.name).toLowerCase() === String(row.name).toLowerCase());
        if (unique) throw new Error('insert into areas failed with 409');
        table(name).push({ ...(name === 'item_areas' || name === 'item_goals' ? {} : { id: row.id ?? `gen-${nextId++}` }), ...row });
      }
    },
    async update(name, filter, patch) {
      log.push({ op: 'update', table: name, filter, patch });
      const rows = table(name).filter((row) => matches(row, filter));
      for (const row of rows) Object.assign(row, patch);
      return rows.length;
    },
    async remove(name, filter) {
      log.push({ op: 'remove', table: name, filter });
      tables[name] = table(name).filter((row) => !matches(row, filter));
    },
    async download(bucket, path) {
      const file = files[`${bucket}/${path}`];
      if (!file) throw new Error(`download of ${bucket} failed with 404`);
      return file;
    },
    async upload(bucket, path, bytes) {
      log.push({ op: 'upload', table: `${bucket}/${path}` });
      files[`${bucket}/${path}`] = bytes;
    },
    async discard(bucket, paths) {
      log.push({ op: 'discard', table: bucket });
      for (const path of paths) delete files[`${bucket}/${path}`];
    },
    async rpc(name, args) {
      log.push({ op: 'rpc', table: name });
      if (rpcs[name]) return rpcs[name](args, table) as never;
      if (name !== 'claim_cover_generation') throw new Error(`the stand-in database has no function ${name}`);
      const { p_user_id, p_day, p_limit } = args as { p_user_id: string; p_day: string; p_limit: number };
      const row = table('usage_daily').find((entry) => entry.user_id === p_user_id && entry.day === p_day);
      if (!row) {
        table('usage_daily').push({ user_id: p_user_id, day: p_day, cover_generations: 1 });
        return true as never;
      }
      if (((row.cover_generations as number) ?? 0) >= p_limit) return false as never;
      row.cover_generations = ((row.cover_generations as number) ?? 0) + 1;
      return true as never;
    },
    async list(bucket, prefix) {
      log.push({ op: 'list', table: `${bucket}/${prefix}` });
      const head = `${bucket}/${prefix ? `${prefix}/` : ''}`;
      const seen = new Map<string, boolean>();
      for (const key of Object.keys(files)) {
        if (!key.startsWith(head)) continue;
        const [name, ...rest] = key.slice(head.length).split('/');
        seen.set(name, (seen.get(name) ?? false) || rest.length > 0);
      }
      return [...seen].map(([name, folder]) => ({ name, folder }));
    },
    async removeUser(userId) {
      log.push({ op: 'removeUser', table: userId });
      // What the database's cascade does: every row that names the person goes with them.
      for (const name of Object.keys(tables)) tables[name] = tables[name].filter((row) => row.user_id !== userId && !(name === 'profiles' && row.id === userId));
      removed.push(userId);
    },
  };

  return { db, tables, table, log, files, removed };
}
