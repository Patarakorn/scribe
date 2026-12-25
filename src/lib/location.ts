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

const RECENT_MS = 2 * 60_000;
const FIX_MS = 6_000;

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
 * `fresh` waits for a new fix (a question about what is nearby); otherwise a recent one will do.
 */
export async function whereAmI(fresh: boolean): Promise<Here | null> {
  if ((await locationAccess()) !== 'granted') return null;
  const recent = await within(Location.getLastKnownPositionAsync({ maxAge: RECENT_MS }), 1_500);
  const position = recent ?? (fresh ? await within(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }), FIX_MS) : null);
  if (!position) return null;
  const { latitude, longitude, accuracy } = position.coords;
  return { lat: latitude, lng: longitude, accuracy: accuracy ?? null, place: await placeName(latitude, longitude) };
}
