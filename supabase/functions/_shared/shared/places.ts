// GENERATED from packages/shared/src/places.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// One pin per real place (M11). Rows of `places` that are the same real place share a `merge_id`.
// Here: how two rows are told to be the same place, what the model is told about the places a
// person already has, where a merged place is, and the plan the one-off clean-up follows.
// Pure, and with no imports, so the worker, the Edge Functions and the app all read the same rules.

/** A place the person already has, as the understand call is told about it (`p1`, `p2`, in this order). */
export type KnownPlace = { merge_id: string; name: string; neighborhood: string | null; city: string | null };

/** A row of `places`, with what is needed to join rows and to say where the place is. */
export type StoredPlace = {
  id: string;
  item_id: string;
  merge_id: string;
  name: string;
  neighborhood: string | null;
  city: string | null;
  lat: number | null;
  lng: number | null;
  geocode_status: string | null;
  user_edited?: boolean | null;
  removed_at?: string | null;
  created_at?: string | null;
};

/** How many places the prompt carries. A person with more has the nearest by Area and the most recent. */
export const MAX_KNOWN_PLACES = 60;

/** Lower case, no accents, "&" as "and", and one space between words. Letters of any script are kept. */
const tidy = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
    .join(' ');

/** A place's name as it is compared: "Ember & Oak Steakhouse." and "ember and oak steakhouse" are one. */
export const placeNameKey = (name: string): string => tidy(name);

/** Where a place is, as it is compared: the first part of its neighbourhood, or its city when none is named. */
export function placeWhereKey(place: { neighborhood: string | null; city?: string | null }): string {
  const area = tidy((place.neighborhood ?? '').split(',')[0] ?? '');
  return area || tidy(place.city ?? '');
}

type Named = { name: string; neighborhood: string | null; city?: string | null };

/** The same name in the same neighbourhood, once both are tidied. A name with nothing to compare is nobody's twin. */
export function samePlace(a: Named, b: Named): boolean {
  const name = placeNameKey(a.name);
  return name !== '' && name === placeNameKey(b.name) && placeWhereKey(a) === placeWhereKey(b);
}

/** Both name a city, and not the same one. A place that names none could be in either. */
export function citiesDiffer(a: { city?: string | null }, b: { city?: string | null }): boolean {
  const [one, two] = [tidy(a.city ?? ''), tidy(b.city ?? '')];
  return one !== '' && two !== '' && one !== two;
}

/**
 * Two saved rows are the same real place without the model having said so: the same name in the
 * same neighbourhood (or city, when no neighbourhood is named), and not in two different cities.
 * A name with neither a neighbourhood nor a city is not enough to go by: a chain has one name
 * everywhere.
 */
export function sameSavedPlace(a: Named, b: Named): boolean {
  return samePlace(a, b) && placeWhereKey(a) !== '' && !citiesDiffer(a, b);
}

/** "p1: Ember & Oak Steakhouse · Thonglor · Bangkok", one line for each place. */
export function knownPlaceLines(places: readonly Pick<KnownPlace, 'name' | 'neighborhood' | 'city'>[]): string {
  const clean = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  return places.map((place, index) => [`p${index + 1}: ${clean(place.name)}`, clean(place.neighborhood), clean(place.city)].filter(Boolean).join(' · ')).join('\n');
}

/** The place a key such as "p2" names, or null. */
export function knownPlaceForKey<T>(key: unknown, places: readonly T[]): T | null {
  const match = typeof key === 'string' ? key.trim().match(/^p(\d+)$/i) : null;
  return (match ? places[Number(match[1]) - 1] : undefined) ?? null;
}

export type PlaceLocation = { lat: number; lng: number; geocode_status: 'found' | 'approximate' };

/** Where a row says its place is, when it has been found or placed by its neighbourhood. */
function positionOf(row: Pick<StoredPlace, 'lat' | 'lng' | 'geocode_status'>): PlaceLocation | null {
  if (typeof row.lat !== 'number' || typeof row.lng !== 'number') return null;
  return row.geocode_status === 'found' || row.geocode_status === 'approximate' ? { lat: row.lat, lng: row.lng, geocode_status: row.geocode_status } : null;
}
const made = (row: Pick<StoredPlace, 'created_at'>) => row.created_at ?? '';
const oldestFirst = <T extends Pick<StoredPlace, 'created_at' | 'id'>>(rows: readonly T[]): T[] => [...rows].sort((a, b) => made(a).localeCompare(made(b)) || a.id.localeCompare(b.id));
const there = <T extends Pick<StoredPlace, 'removed_at'>>(rows: readonly T[]): T[] => rows.filter((row) => !row.removed_at);

/**
 * Where a real place is, from its rows: where the person put it, else where it was found, else
 * where its neighbourhood is. Rows that disagree are settled by how many say the same, then by
 * which was written first. Null while no row has a position.
 */
export function placeLocation(rows: readonly Pick<StoredPlace, 'id' | 'lat' | 'lng' | 'geocode_status' | 'user_edited' | 'created_at'>[]): PlaceLocation | null {
  const placed = oldestFirst(rows).flatMap((row) => {
    const at = positionOf(row);
    return at ? [{ at, edited: row.user_edited === true }] : [];
  });
  if (placed.length === 0) return null;
  const spot = (at: PlaceLocation) => `${at.lat.toFixed(4)},${at.lng.toFixed(4)}`;
  const votes = new Map<string, number>();
  for (const { at } of placed) votes.set(spot(at), (votes.get(spot(at)) ?? 0) + 1);
  const rank = (entry: (typeof placed)[number]) => (entry.edited ? 2 : 0) + (entry.at.geocode_status === 'found' ? 1 : 0);
  // The sort is stable, so of rows that rank and agree the same, the one written first stays first.
  const [best] = [...placed].sort((a, b) => rank(b) - rank(a) || (votes.get(spot(b.at)) ?? 0) - (votes.get(spot(a.at)) ?? 0));
  return best!.at;
}

/** The row a real place is named after: the one the person edited, else the one written first. */
function leadRow<T extends Pick<StoredPlace, 'id' | 'user_edited' | 'created_at'>>(rows: readonly T[]): T {
  const ordered = oldestFirst(rows);
  return ordered.find((row) => row.user_edited) ?? ordered[0]!;
}

/**
 * The places the model is told about when it reads a save: one for each real place the person has,
 * without the save's own rows and without places they removed. Places of saves in the same Areas
 * come first (`nearItemIds`), then the most recently saved, up to `max`.
 */
export function knownPlaces(rows: readonly StoredPlace[], options: { itemId: string; nearItemIds: ReadonlySet<string>; max?: number }): KnownPlace[] {
  const groups = new Map<string, StoredPlace[]>();
  for (const row of there(rows)) {
    if (row.item_id === options.itemId || !placeNameKey(row.name)) continue;
    groups.set(row.merge_id, [...(groups.get(row.merge_id) ?? []), row]);
  }
  const entries = [...groups.entries()].map(([merge_id, group]) => {
    const lead = leadRow(group);
    return {
      place: { merge_id, name: lead.name, neighborhood: lead.neighborhood ?? null, city: lead.city ?? null },
      near: group.some((row) => options.nearItemIds.has(row.item_id)),
      newest: group.reduce((latest, row) => (made(row) > latest ? made(row) : latest), ''),
    };
  });
  entries.sort((a, b) => Number(b.near) - Number(a.near) || b.newest.localeCompare(a.newest) || a.place.merge_id.localeCompare(b.place.merge_id));
  return entries.slice(0, options.max ?? MAX_KNOWN_PLACES).map((entry) => entry.place);
}

// ---------------------------------------------------------------- the clean-up

/** Two located rows of one name further apart than this are two places (a chain, a namesake). */
const TOO_FAR_KM = 100;
/** Rows that name neither a neighbourhood nor a city are one place only when they are pinned this close. */
const SAME_SPOT_KM = 1;

function apartKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A row as the clean-up shows it to a person, before anything is written. */
export type MergeRow = { id: string; item_id: string; merge_id: string; name: string; neighborhood: string | null; city: string | null; location: PlaceLocation | null };

export type PlaceMerge = {
  /** The name and the place the rows share, as they are compared. */
  name: string;
  where: string;
  /** The merge_id every row ends up with: that of the row the person edited, else of the first written. */
  merge_id: string;
  /** Every row of the place, first written first. */
  ids: string[];
  /** The same rows as they are now, for the dry run. */
  rows: MergeRow[];
  /** Where the place is afterwards, when any row was located. */
  location: PlaceLocation | null;
  /** What to write, row by row. A row that is already right is not listed. */
  changes: { id: string; patch: Record<string, unknown> }[];
};

const shown = (row: StoredPlace): MergeRow => ({ id: row.id, item_id: row.item_id, merge_id: row.merge_id, name: row.name, neighborhood: row.neighborhood ?? null, city: row.city ?? null, location: positionOf(row) });

/** Two rows that could not be one place whatever else is true: two cities, or pins far from each other. */
function cannotBeOne(a: StoredPlace, b: StoredPlace): boolean {
  if (citiesDiffer(a, b)) return true;
  const [here, there] = [positionOf(a), positionOf(b)];
  return Boolean(here && there && apartKm(here, there) > TOO_FAR_KM);
}

/** Two rows the clean-up takes for one place. */
function isOne(a: StoredPlace, b: StoredPlace): boolean {
  if (cannotBeOne(a, b)) return false;
  if (sameSavedPlace(a, b)) return true;
  // Neither says where it is in words: only two pins at the same spot are one place.
  if (!samePlace(a, b)) return false;
  const [here, there] = [positionOf(a), positionOf(b)];
  return Boolean(here && there && apartKm(here, there) <= SAME_SPOT_KM);
}

/**
 * The person's places as the clean-up leaves them: every row with its real place, first written
 * first. Rows that share a merge_id are one place already and are never taken apart; two places
 * become one when a row of each is the same place and no two of their rows rule it out.
 */
function realPlacesOf(rows: readonly StoredPlace[]): StoredPlace[][] {
  const byMerge = new Map<string, StoredPlace[]>();
  for (const row of oldestFirst(there(rows))) byMerge.set(row.merge_id, [...(byMerge.get(row.merge_id) ?? []), row]);
  let places = [...byMerge.values()];
  // Joining two places can make a third one joinable, so it is done until nothing joins.
  for (;;) {
    const next: StoredPlace[][] = [];
    for (const place of places) {
      const home = next.find((other) => other.some((a) => place.some((b) => isOne(a, b))) && !other.some((a) => place.some((b) => cannotBeOne(a, b))));
      if (home) home.push(...place);
      else next.push([...place]);
    }
    if (next.length === places.length) return next.map((place) => oldestFirst(place));
    places = next;
  }
}

/**
 * What the one-off clean-up does for one person's places: places with the same tidied name and
 * neighbourhood become one real place and take one position. Rows the person removed are left
 * alone, and so are rows that are one place already. Running it on its own result plans nothing.
 */
export function mergePlan(rows: readonly StoredPlace[]): PlaceMerge[] {
  const plan: PlaceMerge[] = [];
  for (const group of realPlacesOf(rows)) {
    if (new Set(group.map((row) => row.merge_id)).size < 2) continue;
    const lead = leadRow(group);
    const location = placeLocation(group);
    const changes: PlaceMerge['changes'] = [];
    for (const row of group) {
      const patch: Record<string, unknown> = {};
      if (row.merge_id !== lead.merge_id) patch.merge_id = lead.merge_id;
      // One place has one position. A row the person placed themselves is never moved.
      if (location && !row.user_edited && (row.lat !== location.lat || row.lng !== location.lng || row.geocode_status !== location.geocode_status)) Object.assign(patch, location);
      if (Object.keys(patch).length > 0) changes.push({ id: row.id, patch });
    }
    plan.push({ name: lead.name, where: placeWhereKey(lead), merge_id: lead.merge_id, ids: group.map((row) => row.id), rows: group.map(shown), location, changes });
  }
  return plan;
}

/**
 * The names the clean-up leaves as more than one place, each with its places: for a person to
 * check that they are different places, and to see what it did not join.
 */
export function placesKeptApart(rows: readonly StoredPlace[]): { name: string; places: MergeRow[][] }[] {
  const byName = new Map<string, StoredPlace[][]>();
  for (const place of realPlacesOf(rows)) {
    for (const name of new Set(place.map((row) => placeNameKey(row.name)).filter(Boolean))) byName.set(name, [...(byName.get(name) ?? []), place]);
  }
  return [...byName.values()].filter((places) => places.length > 1).map((places) => ({ name: leadRow(places[0]!).name, places: places.map((place) => place.map(shown)) }));
}
