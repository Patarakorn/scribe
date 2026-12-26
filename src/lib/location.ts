import * as Location from 'expo-location';

// Where the phone is, for one question (PRD 12): asked for while the app is open, sent with the
// request, and kept nowhere: not on the phone, not in a table, not in a log line.

export type LocationAccess = 'granted' | 'ask' | 'denied';
export type Here = { lat: number; lng: number; accuracy: number | null; place: string | null };

export async function locationAccess(): Promise<LocationAccess> {
  try {
    const now = await Location.getForegroundPermissionsAsync();
    if (now.granted) return 'granted';
    return now.canAskAgain && now.status === 'undetermined' ? 'ask' : 'denied';
  } catch {
    return 'denied';
  }
}

/** Shows the system prompt. True when access was given. */
export async function requestLocation(): Promise<boolean> {
  try {
    return (await Location.requestForegroundPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

/** A position this recent answers any question. */
const RECENT_MS = 2 * 60_000;
/** For "near me" an older one still does, rather than no answer: the phone rarely moves far in ten minutes. */
const RECENT_FOR_NEARBY_MS = 10 * 60_000;
/** How long a nearby question waits for a fresh fix. Indoors the first one can be slow. */
const FIX_MS = 10_000;

const within = <T>(work: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([work.catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);

/** "Yurakucho, Tokyo": the neighbourhood and the city, never the street. */
async function placeName(latitude: number, longitude: number): Promise<string | null> {
  const found = await within(Location.reverseGeocodeAsync({ latitude, longitude }), 2_500);
  const first = found?.[0];
  if (!first) return null;
  const parts = [first.district ?? first.subregion, first.city ?? first.region].filter((part): part is string => Boolean(part));
  return [...new Set(parts)].join(', ') || null;
}

/**
 * The phone's position, or null when Scribe may not know it or it cannot be had in time.
 * `fresh` is a question about what is nearby: a position up to ten minutes old will do, else it waits
 * for a new fix. Otherwise only a recent one is used.
 */
export async function whereAmI(fresh: boolean): Promise<Here | null> {
  if ((await locationAccess()) !== 'granted') return null;
  const recent = await within(Location.getLastKnownPositionAsync({ maxAge: fresh ? RECENT_FOR_NEARBY_MS : RECENT_MS }), 1_500);
  const position = recent ?? (fresh ? await within(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }), FIX_MS) : null);
  if (!position) return null;
  const { latitude, longitude, accuracy } = position.coords;
  return { lat: latitude, lng: longitude, accuracy: accuracy ?? null, place: await placeName(latitude, longitude) };
}
