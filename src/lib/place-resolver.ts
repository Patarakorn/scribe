import * as Location from 'expo-location';

import { findArea, nearestTo, sameName, searchQueries, type NearPlaces } from '@/lib/map-logic';
import { locateOnce, lookAgain, type LocateStore, type TwinRow, type WaitingPlace } from '@/lib/place-locate-logic';
import { supabase } from '@/lib/supabase';

import { searchPlaces } from '../../modules/place-search/src/PlaceSearch';

// Finding where a saved place is (PRD 7.1 and 12). It runs on the phone, with Apple Maps, and
// writes what it finds back to `places`, so "near me" can measure to it and a save's map can pin it.

export type PlaceToFind = { id: string; name: string; neighborhood: string | null; address: string | null };
export type Found = { lat: number; lng: number; status: 'found' | 'approximate' } | null;
/** Where the save's other places are, so that "Ebisu" is looked for in Tokyo and not everywhere. */
export type Near = NearPlaces;

export interface PlaceResolver {
  resolve(place: PlaceToFind, near?: Near | null): Promise<Found>;
}

/** An address is taken as exact. A name with its neighbourhood is a good guess and is marked as one. */
export const appleResolver: PlaceResolver = {
  async resolve(place) {
    const address = place.address?.trim();
    const query = address || [place.name, place.neighborhood].filter(Boolean).join(', ');
    if (!address && !place.neighborhood) return null;
    const [hit] = await Location.geocodeAsync(query).catch(() => []);
    if (!hit) return null;
    return { lat: hit.latitude, lng: hit.longitude, status: address ? 'found' : 'approximate' };
  },
};

/**
 * A named place is looked up in Apple Maps and taken only when Maps answers with that same name.
 * Otherwise its neighbourhood gives an approximate pin (`findArea`), and the geocoder is asked last.
 */
export const mapsResolver: PlaceResolver = {
  async resolve(place, near) {
    const { exact, area } = searchQueries(place);
    const hits = await searchPlaces(exact, near);
    // A chain has the same name in many cities: of those that match, the one by the save's other places.
    const hit = place.address?.trim() ? hits[0] : nearestTo(hits.filter((entry) => sameName(place.name, entry.name)), near);
    if (hit) return { lat: hit.latitude, lng: hit.longitude, status: 'found' };
    if (area) {
      // The neighbourhood itself, by the save's other places, not a namesake in another city.
      const around = await findArea(area, near, (query, kind) => searchPlaces(query, near, kind));
      if (around) return { lat: around.latitude, lng: around.longitude, status: 'approximate' };
    }
    return appleResolver.resolve(place);
  },
};

/**
 * The table, for `locateOnce` (M11): both ways of finding a place below read and write through
 * this, so a place that is already located under another save is not asked for again, and an
 * answer from Maps reaches every row of the same real place that is still waiting.
 */
const table: LocateStore = {
  async located(place) {
    const { data, error } = await supabase
      .from('places')
      .select('id,lat,lng,geocode_status,user_edited,created_at')
      .eq('merge_id', place.merge_id)
      .neq('id', place.id)
      .is('removed_at', null)
      .in('geocode_status', ['found', 'approximate'])
      .limit(20);
    return error || !data ? [] : (data as TwinRow[]);
  },
  async keep(place, patch, others) {
    const own = await supabase.from('places').update(patch).eq('id', place.id);
    if (own.error) return false;
    if (others) await supabase.from('places').update(patch).eq('merge_id', place.merge_id).eq('geocode_status', 'pending').is('removed_at', null);
    return true;
  },
  async better(place, patch) {
    const own = await supabase.from('places').update(patch).eq('id', place.id);
    if (own.error) return false;
    await supabase.from('places').update(patch).eq('merge_id', place.merge_id).neq('id', place.id).eq('geocode_status', 'approximate').eq('user_edited', false).is('removed_at', null);
    return true;
  },
};

const byItem = new Map<string, Promise<number>>();

type At = { latitude: number; longitude: number };

const middle = (points: readonly At[]): At => ({
  latitude: points.reduce((sum, at) => sum + at.latitude, 0) / points.length,
  longitude: points.reduce((sum, at) => sum + at.longitude, 0) / points.length,
});

/** The prefecture, state or the like a point is in ("Tokyo"), to ask for a neighbourhood there. */
const regionAt = (at: At): Promise<string | null> =>
  Location.reverseGeocodeAsync(at)
    .then(([first]) => first?.region?.trim() || null)
    .catch(() => null);

/**
 * Locates the places of one save that have no coordinates yet, in the order the save names them,
 * each one looked for near those already found. Returns how many it placed. One run per save at a time.
 */
export function locateItemPlaces(itemId: string, resolver: PlaceResolver = mapsResolver): Promise<number> {
  const going = byItem.get(itemId);
  if (going) return going;
  const run = (async () => {
    const { data, error } = await supabase.from('places').select('id,merge_id,name,neighborhood,address,lat,lng,geocode_status').eq('item_id', itemId).is('removed_at', null).order('ord');
    if (error || !data) return 0;
    const known: (At & { id: string })[] = data
      .filter((place) => typeof place.lat === 'number' && typeof place.lng === 'number')
      .map((place) => ({ id: place.id as string, latitude: place.lat as number, longitude: place.lng as number }));
    // Asked once a run, of the first place there is to go by.
    let region: Promise<string | null> | null = null;
    const nearOf = async (points: readonly At[]): Promise<Near | null> => {
      if (points.length === 0) return null;
      region ??= regionAt(points[0]!);
      return { ...middle(points), span: 60, region: await region };
    };
    let placed = 0;
    /** A neighbourhood pinned with nothing to go by: looked at again once the others are found. */
    let alone: WaitingPlace | null = null;
    for (const row of data) {
      if (row.geocode_status !== 'pending') continue;
      const place = row as WaitingPlace;
      const near = await nearOf(known);
      const { found, asked, saved } = await locateOnce(place, table, () => resolver.resolve(place, near));
      if (!saved || !found) continue;
      placed += 1;
      known.push({ id: place.id, latitude: found.lat, longitude: found.lng });
      // Only a guess Maps made here is worth a second look; one taken from another save was settled there.
      if (asked && !near && found.status === 'approximate') alone = place;
    }
    if (alone) {
      const lone = alone;
      const others = known.filter((at) => at.id !== lone.id);
      if (others.length >= 2) {
        region = null;
        const near = await nearOf(others);
        // To every row of the place, as the first guess went (M11): one place, one position.
        await lookAgain(lone, table, () => resolver.resolve(lone, near));
      }
    }
    return placed;
  })().finally(() => byItem.delete(itemId));
  byItem.set(itemId, run);
  return run;
}

/** Apple limits how often its geocoder may be asked, so a question waits for a few places only. */
const PER_RUN = 6;
const BUDGET_MS = 5_000;
let running: Promise<number> | null = null;

/**
 * Locates saved places that have no coordinates yet and keeps the answer. Returns how many it
 * placed. Safe to call often: one run at a time, and a place that cannot be found is not asked again.
 */
export function locatePendingPlaces(resolver: PlaceResolver = appleResolver): Promise<number> {
  if (running) return running;
  running = (async () => {
    const started = Date.now();
    const { data, error } = await supabase.from('places').select('id,merge_id,name,neighborhood,address').eq('geocode_status', 'pending').is('removed_at', null).order('created_at').limit(PER_RUN);
    if (error || !data) return 0;
    let placed = 0;
    for (const place of data as WaitingPlace[]) {
      if (Date.now() - started > BUDGET_MS) break;
      const { found, saved } = await locateOnce(place, table, () => resolver.resolve(place));
      if (found && saved) placed += 1;
    }
    return placed;
  })().finally(() => {
    running = null;
  });
  return running;
}
