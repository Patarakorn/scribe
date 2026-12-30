// The one-off clean-up after M11 (`scripts/merge-places.mjs`): rows written before places were
// matched across saves are joined where they are the same place. Not part of the deployed worker;
// the script bundles this file and runs it on this machine.
import { placesKeptApart, type MergeRow, type PlaceLocation, type PlaceMerge } from '@scribe/shared/places';

import { mergeSavedPlaces, placesToClean, savesOf, type SaveOfPlace } from './pipeline/places';
import { createRestDb } from './pipeline/rest-db';
import type { Db } from './pipeline/types';

export type MergeRun = { supabaseUrl: string; serviceKey: string; /** One person, or everyone who has a place. */ userId?: string; write: boolean };

/** As many rows as are read to learn who has places. */
const OWNER_ROWS = 20_000;

/** What would be merged (or, with `write`, what was), person by person, with the lines to show for it. People with nothing to show are left out. */
export async function mergePlaces(run: MergeRun): Promise<{ userId: string; merges: PlaceMerge[]; lines: string[] }[]> {
  const db = createRestDb({ supabaseUrl: run.supabaseUrl.replace(/\/+$/, ''), serviceKey: run.serviceKey });
  const owners = run.userId ? [run.userId] : [...new Set((await db.select<{ user_id: string }>('places', { removed_at: null }, { columns: 'user_id', limit: OWNER_ROWS })).map((row) => row.user_id))].sort();
  const done: { userId: string; merges: PlaceMerge[]; lines: string[] }[] = [];
  for (const userId of owners) {
    const merges = await mergeSavedPlaces(db, userId, { write: run.write });
    const lines = await describeMerges(db, userId, merges);
    if (lines.length > 0) done.push({ userId, merges, lines });
  }
  return done;
}

const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }): number => {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
};
const pinned = (at: PlaceLocation | null) => (at ? `${at.geocode_status} at ${at.lat.toFixed(4)}, ${at.lng.toFixed(4)}` : 'not on the map');
const oneLine = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim();

/**
 * The plan in words, for a person to read before `--write`: under each place that rows would
 * become, every row with its name, neighbourhood, city, where it is now (and how far it would
 * move), and the save it came from. Then the names that stay more than one place, so that a
 * namesake kept apart and a duplicate not joined both show. Titles and names are the person's
 * own data. Reads the person's saves by id, always with the owner named.
 */
export async function describeMerges(db: Db, userId: string, merges: readonly PlaceMerge[]): Promise<string[]> {
  const apart = placesKeptApart(await placesToClean(db, userId));
  const rows = [...merges.flatMap((merge) => merge.rows), ...apart.flatMap((name) => name.places.flat())];
  if (rows.length === 0) return [];
  const saves = new Map<string, SaveOfPlace>((await savesOf(db, userId, rows.map((row) => row.item_id))).map((save) => [save.id, save]));
  const from = (row: MergeRow) => {
    const save = saves.get(row.item_id);
    const title = oneLine(save?.title ?? null);
    return `in ${title ? `"${title}"` : 'an untitled save'}${save?.deleted_at ? ' (in the trash)' : ''}`;
  };
  const named = (row: Pick<MergeRow, 'name' | 'neighborhood' | 'city'>) => [oneLine(row.name), oneLine(row.neighborhood) || '(no neighbourhood)', oneLine(row.city) || '(no city)'].join(' · ');

  const lines: string[] = [];
  for (const merge of merges) {
    const lead = merge.rows.find((row) => row.merge_id === merge.merge_id) ?? merge.rows[0]!;
    lines.push(`  ${named(lead)}: ${merge.rows.length} rows become one place, ${pinned(merge.location)}`);
    for (const row of merge.rows) {
      const patch = merge.changes.find((change) => change.id === row.id)?.patch ?? {};
      const moved = row.location && typeof patch.lat === 'number' && typeof patch.lng === 'number' ? `, moves ${km(row.location, { lat: patch.lat, lng: patch.lng }).toFixed(1)} km` : '';
      lines.push(`    ${'merge_id' in patch ? 'joins' : 'stays'}    ${named(row)} · ${pinned(row.location)}${moved} · ${from(row)}`);
    }
  }
  if (apart.length > 0) lines.push('  Same name, kept apart:');
  for (const name of apart) {
    for (const place of name.places) {
      const [first, ...more] = place;
      lines.push(`    ${named(first!)} · ${pinned(first!.location)} · ${from(first!)}${more.length > 0 ? ` (and ${more.length} more of the same place)` : ''}`);
    }
  }
  return lines;
}
