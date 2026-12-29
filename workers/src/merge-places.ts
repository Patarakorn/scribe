// The one-off clean-up after M11 (`scripts/merge-places.mjs`): rows written before places were
// matched across saves are joined where they are the same place. Not part of the deployed worker;
// the script bundles this file and runs it on this machine.
import type { PlaceMerge } from '@scribe/shared/places';

import { mergeSavedPlaces } from './pipeline/places';
import { createRestDb } from './pipeline/rest-db';

export type MergeRun = { supabaseUrl: string; serviceKey: string; /** One person, or everyone who has a place. */ userId?: string; write: boolean };

/** As many rows as are read to learn who has places. */
const OWNER_ROWS = 20_000;

/** What would be merged (or, with `write`, what was), person by person. People with nothing to merge are left out. */
export async function mergePlaces(run: MergeRun): Promise<{ userId: string; merges: PlaceMerge[] }[]> {
  const db = createRestDb({ supabaseUrl: run.supabaseUrl.replace(/\/+$/, ''), serviceKey: run.serviceKey });
  const owners = run.userId ? [run.userId] : [...new Set((await db.select<{ user_id: string }>('places', { removed_at: null }, { columns: 'user_id', limit: OWNER_ROWS })).map((row) => row.user_id))].sort();
  const done: { userId: string; merges: PlaceMerge[] }[] = [];
  for (const userId of owners) {
    const merges = await mergeSavedPlaces(db, userId, { write: run.write });
    if (merges.length > 0) done.push({ userId, merges });
  }
  return done;
}
