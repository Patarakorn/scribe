import * as Location from 'expo-location';

import { findArea, nearestTo, sameName, searchQueries, type NearPlaces } from '@/lib/map-logic';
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
    const { data, error } = await supabase.from('places').select('id,name,neighborhood,address,lat,lng,geocode_status').eq('item_id', itemId).order('ord');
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
    const keep = async (place: PlaceToFind, found: Found): Promise<boolean> => {
      const patch = found ? { lat: found.lat, lng: found.lng, geocode_status: found.status } : { geocode_status: 'not_found' };
      const saved = await supabase.from('places').update(patch).eq('id', place.id);
      return Boolean(found) && !saved.error;
    };
    let placed = 0;
    /** A neighbourhood pinned with nothing to go by: looked at again once the others are found. */
    let alone: PlaceToFind | null = null;
    for (const place of data) {
      if (place.geocode_status !== 'pending') continue;
      const near = await nearOf(known);
      const found = await resolver.resolve(place as PlaceToFind, near).catch(() => null);
      if (!(await keep(place as PlaceToFind, found)) || !found) continue;
      placed += 1;
      known.push({ id: place.id as string, latitude: found.lat, longitude: found.lng });
      if (!near && found.status === 'approximate') alone = place as PlaceToFind;
    }
    if (alone) {
      const lone = alone;
      const others = known.filter((at) => at.id !== lone.id);
      if (others.length >= 2) {
        region = null;
        const again = await resolver.resolve(lone, await nearOf(others)).catch(() => null);
        if (again) await keep(lone, again);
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
    const { data, error } = await supabase.from('places').select('id,name,neighborhood,address').eq('geocode_status', 'pending').order('created_at').limit(PER_RUN);
    if (error || !data) return 0;
    let placed = 0;
    for (const place of data as PlaceToFind[]) {
      if (Date.now() - started > BUDGET_MS) break;
      const found = await resolver.resolve(place).catch(() => null);
      const patch = found ? { lat: found.lat, lng: found.lng, geocode_status: found.status } : { geocode_status: 'not_found' };
      const saved = await supabase.from('places').update(patch).eq('id', place.id);
      if (found && !saved.error) placed += 1;
    }
    return placed;
  })().finally(() => {
    running = null;
  });
  return running;
}
