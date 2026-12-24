// An in-memory stand-in for the database and file store the pipeline writes to. It applies
// filters the way the real one does (every filter must match), so a missing user_id filter shows.
import type { Db, Filter, Row } from '../../src/pipeline/types';

const matches = (row: Row, filter: Filter) =>
  Object.entries(filter).every(([column, wanted]) => {
    const value = row[column] ?? null;
    if (Array.isArray(wanted)) return wanted.includes(value as string);
    return value === wanted;
  });

export type Memory = ReturnType<typeof memory>;

export function memory(seed: Record<string, Row[]> = {}, files: Record<string, Uint8Array> = {}) {
  const tables: Record<string, Row[]> = {};
  for (const [name, rows] of Object.entries(seed)) tables[name] = rows.map((row) => ({ ...row }));
  const table = (name: string) => (tables[name] ??= []);
  const log: { op: string; table: string; filter?: Filter; patch?: Row }[] = [];
  let nextId = 1;

  const db: Db = {
    async select(name, filter, options = {}) {
      log.push({ op: 'select', table: name, filter });
      const rows = table(name).filter((row) => matches(row, filter));
      return rows.slice(0, options.limit ?? rows.length).map((row) => ({ ...row })) as never;
    },
    async insert(name, rows, options = {}) {
      const list = Array.isArray(rows) ? rows : [rows];
      log.push({ op: 'insert', table: name });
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
  };

  return { db, tables, table, log, files };
}
