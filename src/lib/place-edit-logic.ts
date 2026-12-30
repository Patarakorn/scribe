// Editing a saved place (M11): remove it from the map, rename it, move its pin. An edit is for the
// real place, so it is written to every row that shares its merge_id (one for each save it came
// from). Pure: what is written, and how the list changes at once before the server answers.
import type { MapPlace } from '@/lib/map-logic';
import { distanceKm, distanceLabel, mergeKey, type SavedPlace } from '@/lib/places-logic';

export const PLACE_NAME_MAX = 120;

/** A name as it is kept: one line, single spaces, not longer than a list row can show. Null when nothing is left. */
export function cleanPlaceName(text: string): string | null {
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, PLACE_NAME_MAX).trim();
  return clean === '' ? null : clean;
}

/** "Remove from map": the rows stay, marked with the moment, so a rewrite does not bring the place back and Undo can. */
export const removePatch = (now: string) => ({ removed_at: now });
/** Undo of a removal. */
export const restorePatch = () => ({ removed_at: null });

/** "Rename": the place is the person's from now on, so a rewrite of its save leaves it alone. */
export function renamePatch(name: string): { name: string; user_edited: true } | null {
  const clean = cleanPlaceName(name);
  return clean ? { name: clean, user_edited: true } : null;
}

/** "Move pin": where the person says it is, which is as good as found. */
export function movePatch(at: { lat: number; lng: number }): { lat: number; lng: number; geocode_status: 'found'; user_edited: true } | null {
  const fine = Number.isFinite(at.lat) && Number.isFinite(at.lng) && Math.abs(at.lat) <= 90 && Math.abs(at.lng) <= 180;
  return fine ? { lat: at.lat, lng: at.lng, geocode_status: 'found', user_edited: true } : null;
}

// ---------------------------------------------------------------- a renamed place's reminder

/** The title "Remind me" gives a place's reminder, and looks for afterwards (`placeReminder` in save-logic). */
const goTo = (name: string) => `Go to ${name}`;

/**
 * What a rename means for the reminders "Remind me" made for the place: they are found by their
 * title, so they take the new name. `rows` are the place's rows as they were (one for each save,
 * and not all need have the same name); the reminders to retitle are the open ones made by hand
 * on those saves under any of those names. Null when there is nothing to retitle.
 */
export function reminderRenames(rows: readonly { item_id: string; name: string }[], name: string): { itemIds: string[]; from: string[]; to: string } | null {
  const clean = cleanPlaceName(name);
  if (!clean || rows.length === 0) return null;
  const to = goTo(clean);
  const from = [...new Set(rows.map((row) => goTo(row.name)))].filter((title) => title !== to);
  return from.length > 0 ? { itemIds: [...new Set(rows.map((row) => row.item_id))], from, to } : null;
}

// ---------------------------------------------------------------- the open pages that show a place

/**
 * The saves whose pages the app holds and that show the place: an edit made on one save's map
 * has to reach the pages of the place's other saves too. `pages` are the cached pages, by save.
 */
export function savesHolding(pages: readonly (readonly [string, { places: readonly Pick<MapPlace, 'id' | 'merge_id'>[] } | null | undefined])[], mergeId: string): string[] {
  return pages.filter(([, page]) => page?.places.some((place) => mergeKey(place) === mergeId)).map(([itemId]) => itemId);
}

// ---------------------------------------------------------------- "Move pin": looking for the right spot

type Spot = { lat: number | null; lng: number | null };
const pinned = (place: Spot): place is { lat: number; lng: number } => typeof place.lat === 'number' && typeof place.lng === 'number';

/** A place with no pin has nothing to move: it is placed. */
export const moveLabel = (place: Spot): string => (pinned(place) ? 'Move pin' : 'Place on map');

/** What the search field starts with: the words Scribe itself would look for. */
export const searchWords = (place: { name: string; neighborhood: string | null }): string => [place.name, place.neighborhood].filter(Boolean).join(', ');

/** Maps looks around the pin first, 60 km across: a pin in the wrong part of town is still in the right town. */
export const searchAround = (place: Spot): { latitude: number; longitude: number; span: number } | null => (pinned(place) ? { latitude: place.lat, longitude: place.lng, span: 60 } : null);

/** Under an answer's name: how far it is from where the pin is now. */
export function hitLine(hit: { latitude: number; longitude: number }, place: Spot): string | null {
  if (!pinned(place)) return null;
  const km = distanceKm(place, { lat: hit.latitude, lng: hit.longitude });
  return km < 0.025 ? 'Where the pin is now' : `${distanceLabel(km)} from the pin`;
}

export type PlaceEdit<T extends MapPlace = SavedPlace> =
  | { kind: 'remove' }
  /** Undo: the rows as they were before they were removed. */
  | { kind: 'restore'; rows: readonly T[] }
  | { kind: 'rename'; name: string }
  | { kind: 'move'; lat: number; lng: number };

/**
 * The list as it is at once after an edit to one real place, before the server has answered.
 * An edit that cannot be made, or that touches no row, gives back the same list.
 */
export function editPlaces<T extends MapPlace = SavedPlace>(places: readonly T[], mergeId: string, edit: PlaceEdit<T>): readonly T[] {
  if (edit.kind === 'restore') {
    const have = new Set(places.map((place) => place.id));
    const back = edit.rows.filter((row) => !have.has(row.id));
    return back.length > 0 ? [...places, ...back] : places;
  }
  if (!places.some((place) => mergeKey(place) === mergeId)) return places;
  if (edit.kind === 'remove') return places.filter((place) => mergeKey(place) !== mergeId);
  const patch = edit.kind === 'rename' ? renamePatch(edit.name) : movePatch(edit);
  if (!patch) return places;
  return places.map((place) => (mergeKey(place) === mergeId ? { ...place, ...patch } : place));
}
