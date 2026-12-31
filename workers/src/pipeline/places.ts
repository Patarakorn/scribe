// The places of a save, as the pipeline keeps them (M11): which of the person's places the model
// is told about, how a save's places are stored so that one real place is one merge_id, and the
// one-off clean-up of places saved before that. Every read and write names the owner.
import { knownPlaces, mergePlan, placeLocation, sameSavedPlace, type KnownPlace, type PlaceMerge, type StoredPlace } from '@scribe/shared/places';
import type { Place } from '@scribe/shared/understand';

import type { Db, Row } from './types';

type Mine = { item_id: string; user_id: string };

const COLUMNS = 'id,item_id,merge_id,name,neighborhood,city,lat,lng,geocode_status,user_edited,removed_at,created_at';
/** As many as one person is expected to have, several times over. */
const MOST_PLACES = 1000;
/** As many ids as go into one question (they travel in the address). */
const IDS_AT_ONCE = 100;

export type SaveOfPlace = { id: string; title: string | null; status: string | null; deleted_at: string | null };

/** The saves with these ids, the person's own, asked for a hundred at a time. */
export async function savesOf(db: Db, userId: string, itemIds: readonly string[]): Promise<SaveOfPlace[]> {
  const ids = [...new Set(itemIds)];
  const asked: Promise<SaveOfPlace[]>[] = [];
  for (let from = 0; from < ids.length; from += IDS_AT_ONCE) {
    asked.push(db.select<SaveOfPlace>('items', { user_id: userId, id: ids.slice(from, from + IDS_AT_ONCE) }, { columns: 'id,title,status,deleted_at', limit: IDS_AT_ONCE }));
  }
  return (await Promise.all(asked)).flat();
}

/**
 * The places of the person's other saves that a place of this save may be the same as: not ones
 * they removed, and not those of a save in the trash or of a save that failed. A save that is
 * still being read counts: its places are as real as this one's.
 */
async function placesElsewhere(db: Db, mine: Mine): Promise<StoredPlace[]> {
  const rows = (await db.select<StoredPlace>('places', { user_id: mine.user_id, removed_at: null }, { columns: COLUMNS, limit: MOST_PLACES })).filter((row) => row.item_id !== mine.item_id);
  if (rows.length === 0) return rows;
  const saves = await savesOf(db, mine.user_id, rows.map((row) => row.item_id));
  const live = new Set(saves.filter((save) => !save.deleted_at && save.status !== 'failed').map((save) => save.id));
  return rows.filter((row) => live.has(row.item_id));
}

/**
 * The places the model is shown when it reads this save, so it can say "this is p1": those of
 * saves in the same Areas first. `areaIds` are the save's Areas, or where triage thought it goes
 * while it is not filed yet.
 */
export async function loadKnownPlaces(db: Db, mine: Mine, areaIds: readonly string[]): Promise<KnownPlace[]> {
  const rows = await placesElsewhere(db, mine);
  if (rows.length === 0) return [];
  const near = areaIds.length > 0 ? await db.select<{ item_id: string }>('item_areas', { user_id: mine.user_id, area_id: [...areaIds] }, { columns: 'item_id', limit: 5000 }) : [];
  return knownPlaces(rows, { itemId: mine.item_id, nearItemIds: new Set(near.map((link) => link.item_id)) });
}

const made = (row: Pick<StoredPlace, 'created_at' | 'id'>) => `${row.created_at ?? ''} ${row.id}`;
/** The row written first. */
const firstOf = <T extends Pick<StoredPlace, 'created_at' | 'id'>>(rows: readonly T[]): T | undefined => [...rows].sort((a, b) => made(a).localeCompare(made(b)))[0];

/**
 * Writes what the model found. A save with a place the person renamed, moved or removed keeps
 * its places exactly as they are (as its list does). Otherwise they are replaced, and each one
 *   - is the real place the model named (`merge_id`), or the one a place of this name was before
 *     the rewrite, or the one another save has under the same name in the same neighbourhood
 *     (the model is not shown a save that was being read at the same moment), or a new one;
 *   - takes the position that real place already has under another save, or keeps what the phone
 *     found out about it before the rewrite, or waits to be found.
 */
export async function storePlaces(db: Db, mine: Mine, found: readonly Place[]): Promise<void> {
  const before = await db.select<StoredPlace>('places', mine, { columns: COLUMNS });
  if (before.some((row) => row.user_edited || row.removed_at)) return;

  // The other saves' places as they are now, not as they were when the model was asked.
  const others = found.length > 0 ? await placesElsewhere(db, mine) : [];
  const key = (name: string) => name.trim().toLowerCase();
  const was = new Map(before.map((row) => [key(row.name), row]));
  const used = new Set<string>();
  const planned = found.map((entry) => {
    const old = was.get(key(entry.name));
    const twin = entry.merge_id || old ? undefined : firstOf(others.filter((row) => sameSavedPlace(entry, row)));
    // Two places of one save are never the same real place: the second keeps to itself.
    const wanted = [entry.merge_id, old?.merge_id, twin?.merge_id].find((id): id is string => typeof id === 'string' && id !== '' && !used.has(id));
    const merge_id = wanted ?? crypto.randomUUID();
    used.add(merge_id);
    return { entry, old, merge_id, fresh: wanted === undefined };
  });

  // Only rows nobody edited go. One the person renamed or removed since they were read stays,
  // and is not written a second time under the name the model knows it by.
  await db.remove('places', { ...mine, user_edited: false, removed_at: null });
  const kept = planned.length > 0 ? await db.select<StoredPlace>('places', mine, { columns: COLUMNS }) : [];
  const theirs = new Set(kept.map((row) => row.merge_id));
  const writing = planned.filter((row) => !theirs.has(row.merge_id));

  // Every row carries the same columns (rows sent together must), so a place nobody has found yet says so.
  const waiting = { lat: null, lng: null, geocode_status: 'pending' };
  const rows: Row[] = writing.map(({ entry, old, merge_id }) => {
    const shared = placeLocation([...others.filter((row) => row.merge_id === merge_id), ...(old ? [old] : [])]);
    // A place that was looked for and not found is not looked for again after every rewrite.
    const own = old?.geocode_status && old.geocode_status !== 'pending' ? { lat: old.lat, lng: old.lng, geocode_status: old.geocode_status } : null;
    return { ...mine, ord: planned.findIndex((row) => row.merge_id === merge_id), ...entry, merge_id, user_edited: false, ...(shared ?? own ?? waiting) };
  });
  await db.insert('places', rows);

  if (writing.some((row) => row.fresh)) await settle(db, mine, new Set(writing.filter((row) => row.fresh).map((row) => row.merge_id)));
}

/**
 * Two saves of one place stored at the same moment each looked before the other wrote, and each
 * made a new place. So after writing, a place this save made new is looked for once more: if
 * another save has the same place by now, the row written later joins the one written first.
 * Both jobs apply the same rule, so they agree whichever runs this last.
 */
async function settle(db: Db, mine: Mine, fresh: ReadonlySet<string>): Promise<void> {
  const own = (await db.select<StoredPlace>('places', { ...mine, removed_at: null }, { columns: COLUMNS })).filter((row) => fresh.has(row.merge_id) && !row.user_edited);
  if (own.length === 0) return;
  const others = await placesElsewhere(db, mine);
  for (const row of own) {
    const first = firstOf(others.filter((other) => other.merge_id !== row.merge_id && sameSavedPlace(row, other)));
    if (!first || made(row) <= made(first)) continue;
    const at = placeLocation(others.filter((other) => other.merge_id === first.merge_id));
    await db.update('places', { id: row.id, user_id: mine.user_id, user_edited: false, removed_at: null }, { merge_id: first.merge_id, ...(at && row.geocode_status === 'pending' ? at : {}) });
  }
}

/**
 * The one-off clean-up for one person: places with the same tidied name and neighbourhood become
 * one real place with one position (`mergePlan`). Returns the plan; nothing is written unless
 * `write` is set.
 */
export async function mergeSavedPlaces(db: Db, userId: string, options: { write: boolean }): Promise<PlaceMerge[]> {
  const plan = mergePlan(await placesToClean(db, userId));
  if (options.write) {
    for (const merge of plan) for (const change of merge.changes) await db.update('places', { id: change.id, user_id: userId }, change.patch);
  }
  return plan;
}

/** The rows the clean-up looks at: every place of the person that they have not removed. */
export const placesToClean = (db: Db, userId: string): Promise<StoredPlace[]> => db.select<StoredPlace>('places', { user_id: userId, removed_at: null }, { columns: COLUMNS, limit: MOST_PLACES });
