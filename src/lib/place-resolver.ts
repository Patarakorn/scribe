import * as Location from 'expo-location';

import { supabase } from '@/lib/supabase';

// Finding where a saved place is (PRD 7.1 and 12). It runs on the phone, with Apple's geocoder,
// and writes what it finds back to `places`, so "near me" can measure to it. The map of a save
// (M5) will use the same resolver.

export type PlaceToFind = { id: string; name: string; neighborhood: string | null; address: string | null };
export type Found = { lat: number; lng: number; status: 'found' | 'approximate' } | null;

export interface PlaceResolver {
  resolve(place: PlaceToFind): Promise<Found>;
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
