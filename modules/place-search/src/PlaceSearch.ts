import { requireOptionalNativeModule } from 'expo';

export type PlaceHit = { name: string; latitude: number; longitude: number; pointOfInterest: boolean };
export type SearchNear = { latitude: number; longitude: number; /** Kilometres across. */ span?: number };

/** `area` asks for addresses only (a neighbourhood, a town); the default also takes shops, stations and the like. */
export type SearchKind = 'place' | 'area';

type PlaceSearchModule = { search(query: string, near?: SearchNear | null, kind?: SearchKind | null): Promise<PlaceHit[]> };

// Absent on Android, on the web and in a build made before the module was added: nothing is found.
const native = requireOptionalNativeModule<PlaceSearchModule>('PlaceSearch');

/** Apple Maps' best few answers for the words. Empty when nothing is found or Maps cannot be reached. */
export async function searchPlaces(query: string, near?: SearchNear | null, kind: SearchKind = 'place'): Promise<PlaceHit[]> {
  if (!native) return [];
  try {
    return await native.search(query, near ?? null, kind);
  } catch {
    return [];
  }
}
