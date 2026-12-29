// The places of a save, as the pipeline keeps them (M11): which of the person's places the model
// is told about, how a save's places are stored so that one real place is one merge_id, and the
// one-off clean-up of places saved before that. Every read and write names the owner.
import { knownPlaces, mergePlan, placeLocation, type KnownPlace, type PlaceMerge, type StoredPlace } from '@scribe/shared/places';
import type { Place } from '@scribe/shared/understand';

import type { Db, Row } from './types';

type Mine = { item_id: string; user_id: string };

const COLUMNS = 'id,item_id,merge_id,name,neighborhood,city,lat,lng,geocode_status,user_edited,removed_at,created_at';
/** As many as one person is expected to have, several times over. */
const MOST_PLACES = 1000;

/**
 * The places the model is shown when it reads this save, so it can say "this is p1": those of
 * saves in the same Areas first. `areaIds` are the save's Areas, or where triage thought it goes
 * while it is not filed yet.
 */
export async function loadKnownPlaces(db: Db, mine: Mine, areaIds: readonly string[]): Promise<KnownPlace[]> {
  const rows = await db.select<StoredPlace>('places', { user_id: mine.user_id, removed_at: null }, { columns: COLUMNS, limit: MOST_PLACES });
  if (rows.every((row) => row.item_id === mine.item_id)) return [];
  const near = areaIds.length > 0 ? await db.select<{ item_id: string }>('item_areas', { user_id: mine.user_id, area_id: [...areaIds] }, { columns: 'item_id', limit: 5000 }) : [];
  return knownPlaces(rows, { itemId: mine.item_id, nearItemIds: new Set(near.map((link) => link.item_id)) });
}

/**
 * Writes what the model found. A save with a place the person renamed, moved or removed keeps
 * its places exactly as they are (as its list does). Otherwise they are replaced, and each one
 *   - is the real place the model named (`merge_id`), or the one a place of this name was before
 *     the rewrite, or a new one;
 *   - takes the position that real place already has under another save, or keeps what the phone
 *     found out about it before the rewrite, or waits to be found.
 */
export async function storePlaces(db: Db, mine: Mine, found: readonly Place[]): Promise<void> {
  const before = await db.select<StoredPlace>('places', mine, { columns: COLUMNS });
  if (before.some((row) => row.user_edited || row.removed_at)) return;

  const key = (name: string) => name.trim().toLowerCase();
  const was = new Map(before.map((row) => [key(row.name), row]));
  const used = new Set<string>();
  const planned = found.map((entry) => {
    const old = was.get(key(entry.name));
    // Two places of one save are never the same real place: the second keeps to itself.
    const wanted = [entry.merge_id, old?.merge_id].find((id): id is string => typeof id === 'string' && id !== '' && !used.has(id));
    const merge_id = wanted ?? crypto.randomUUID();
    used.add(merge_id);
    return { entry, old, merge_id };
  });

  // The other saves' rows of the same real places: where they are is where these are.
  const others =
    planned.length > 0
      ? (await db.select<StoredPlace>('places', { user_id: mine.user_id, merge_id: planned.map((row) => row.merge_id), removed_at: null }, { columns: COLUMNS })).filter((row) => row.item_id !== mine.item_id)
      : [];

  await db.remove('places', mine);
  // Every row carries the same columns (rows sent together must), so a place nobody has found yet says so.
  const waiting = { lat: null, lng: null, geocode_status: 'pending' };
  const rows: Row[] = planned.map(({ entry, old, merge_id }, ord) => {
    const shared = placeLocation([...others.filter((row) => row.merge_id === merge_id), ...(old ? [old] : [])]);
    // A place that was looked for and not found is not looked for again after every rewrite.
    const kept = old?.geocode_status && old.geocode_status !== 'pending' ? { lat: old.lat, lng: old.lng, geocode_status: old.geocode_status } : null;
    return { ...mine, ord, ...entry, merge_id, ...(shared ?? kept ?? waiting) };
  });
  await db.insert('places', rows);
}

/**
 * The one-off clean-up for one person: rows with the same tidied name and neighbourhood become
 * one real place with one position (`mergePlan`). Returns the plan; nothing is written unless
 * `write` is set.
 */
export async function mergeSavedPlaces(db: Db, userId: string, options: { write: boolean }): Promise<PlaceMerge[]> {
  const rows = await db.select<StoredPlace>('places', { user_id: userId, removed_at: null }, { columns: COLUMNS, limit: MOST_PLACES });
  const plan = mergePlan(rows);
  if (options.write) {
    for (const merge of plan) for (const change of merge.changes) await db.update('places', { id: change.id, user_id: userId }, change.patch);
  }
  return plan;
}
