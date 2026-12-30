// The map of a save (PRD 7.6): which places get a pin, how the pins are fitted on the screen, where
// the Places sheet rests, and what a place's card says. Pure, so it is tested without a phone.
import { clockLabel } from '@scribe/shared/links';

export type MapPlace = {
  id: string;
  ord: number;
  name: string;
  neighborhood: string | null;
  address: string | null;
  note: string | null;
  lat: number | null;
  lng: number | null;
  geocode_status: string;
  /** When the video names it, in seconds. */
  t_seconds: number | null;
  /** The real place this row is: rows of the same place from different saves share it (M11). */
  merge_id?: string | null;
  /** The person renamed the place or moved its pin. */
  user_edited?: boolean;
};

export type Pin = {
  id: string;
  /** The real place: what a rename, a move or a removal is written to, for every save it came from. */
  merge_id: string;
  /** Its row's place in the list, from 1. No longer drawn on the pin (M11): rows and tests are named by it. */
  number: number;
  name: string;
  neighborhood: string | null;
  note: string | null;
  lat: number;
  lng: number;
  /** Only the neighbourhood is known: drawn hollow. */
  approximate: boolean;
  t_seconds: number | null;
};

const inOrder = (places: readonly MapPlace[]) => [...places].sort((a, b) => a.ord - b.ord);
const onMap = (place: MapPlace): place is MapPlace & { lat: number; lng: number } => typeof place.lat === 'number' && typeof place.lng === 'number' && (place.geocode_status === 'found' || place.geocode_status === 'approximate');

export function pinsOf(places: readonly MapPlace[]): Pin[] {
  return inOrder(places)
    .filter(onMap)
    .map((place, index) => ({
      id: place.id,
      merge_id: place.merge_id || place.id,
      number: index + 1,
      name: place.name,
      neighborhood: place.neighborhood,
      note: place.note,
      lat: place.lat,
      lng: place.lng,
      approximate: place.geocode_status === 'approximate',
      t_seconds: place.t_seconds,
    }));
}

/** A place that has a pin: found, or placed by its neighbourhood. The Area map and Places ask this of every saved place. */
export const isOnMap = <T extends MapPlace>(place: T): place is T & { lat: number; lng: number } => onMap(place);

/** "Not on the map yet": places that could not be found, or are still being looked for. */
export const lostPlaces = (places: readonly MapPlace[]): MapPlace[] => inOrder(places).filter((place) => !onMap(place));

export const countLabel = (count: number): string => (count === 0 ? 'No places' : count === 1 ? '1 place' : `${count} places`);

// ---------------------------------------------------------------- the camera

export type Camera = { coordinates: { latitude: number; longitude: number }; zoom: number };
type Size = { width: number; height: number };
/** How much of the map is under something else: the glass bar at the top, the sheet or a card at the bottom. */
type Cover = { top: number; bottom: number };

/**
 * The headline chip on a save's map (M12), on the design frame: where it starts under the bar,
 * its padding above and below, and the two lines it shows at most.
 */
export const MAP_HEADLINE = { top: 106, padding: 10, lineHeight: 24, lines: 2 } as const;

/**
 * How far down a save's map is covered at the top, on the design frame: the glass bar, and the
 * headline chip under it when the save has a headline. The chip is counted at its tallest, so a
 * pin fitted under it is drawn clear of it (M11's markers are drawn above their spot).
 */
export function saveMapCoverTop(hasHeadline: boolean): number {
  return hasHeadline ? MAP_HEADLINE.top + MAP_HEADLINE.padding * 2 + MAP_HEADLINE.lineHeight * MAP_HEADLINE.lines : 116;
}

const ONE_PIN_ZOOM = 15;
const CLOSEST_ZOOM = 16;
const PIN_ROOM = 44;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/**
 * The camera that shows every pin in the part of the map that is not covered. The map draws
 * `360 / 2^zoom` degrees of longitude across its width; a degree of latitude is taller than a degree
 * of longitude is wide by 1 / cos(latitude).
 */
export function fitCamera(pins: readonly Pick<Pin, 'lat' | 'lng'>[], screen: Size, cover: Cover): Camera | null {
  if (pins.length === 0) return null;
  const lats = pins.map((pin) => pin.lat);
  const lngs = pins.map((pin) => pin.lng);
  const south = Math.min(...lats);
  const north = Math.max(...lats);
  const west = Math.min(...lngs);
  const east = Math.max(...lngs);
  const middle = { latitude: (south + north) / 2, longitude: (west + east) / 2 };
  const room = { width: Math.max(80, screen.width - PIN_ROOM * 2), height: Math.max(80, screen.height - cover.top - cover.bottom - PIN_ROOM * 2) };
  const squeeze = Math.cos(radians(middle.latitude));
  // Degrees of longitude the whole width must show for the pins to fit across, and to fit down.
  const across = ((east - west) * screen.width) / room.width;
  const down = ((north - south) * screen.width) / (room.height * squeeze);
  const span = Math.max(across, down);
  const zoom = span > 0 ? Math.min(CLOSEST_ZOOM, Math.log2(360 / span)) : ONE_PIN_ZOOM;
  return { coordinates: shifted(middle, zoom, screen, cover), zoom };
}

/** The uncovered part is not centred on the screen, so the camera looks a little off the middle of the pins. */
function shifted(middle: { latitude: number; longitude: number }, zoom: number, screen: Size, cover: Cover): Camera['coordinates'] {
  const perDegreeLat = screen.width / (360 / 2 ** zoom) / Math.cos(radians(middle.latitude));
  const offset = (cover.bottom - cover.top) / 2;
  return { latitude: middle.latitude - offset / perDegreeLat, longitude: middle.longitude };
}

/** The camera that puts a point in the middle of what is not covered, at a zoom the caller has chosen. */
export function cameraAt(at: { lat: number; lng: number }, zoom: number, screen: Size, cover: Cover): Camera {
  return { coordinates: shifted({ latitude: at.lat, longitude: at.lng }, zoom, screen, cover), zoom };
}

/** The camera for one chosen pin: in the middle of what its card leaves free, no further out than a neighbourhood. */
export function focusCamera(pin: Pick<Pin, 'lat' | 'lng'>, currentZoom: number, screen: Size, cover: Cover): Camera {
  const zoom = Math.max(14, currentZoom);
  return { coordinates: shifted({ latitude: pin.lat, longitude: pin.lng }, zoom, screen, cover), zoom };
}

// ---------------------------------------------------------------- the sheet

/** Where the Places sheet rests, as heights: peeking, its usual height, and up to the bar. */
export function sheetSnaps(screenHeight: number, topInset: number): [number, number, number] {
  return [170, 330, screenHeight - (110 + topInset - 59)];
}

/** Where a released sheet settles: the height nearest to where the finger's speed would carry it. `velocity` is in points a second, growing positive. */
export function nearestSnap(snaps: readonly number[], height: number, velocity: number): number {
  'worklet';
  const carried = height + (velocity / 1000) * (0.998 / (1 - 0.998));
  let best = snaps[0];
  for (const snap of snaps) if (Math.abs(snap - carried) < Math.abs(best - carried)) best = snap;
  return best;
}

/**
 * Whether a drag on the sheet scrolls its list and leaves the sheet where it is. Only at full
 * height, in a list that has been scrolled, and only when the finger came down below the header:
 * the header is the sheet's handle, and a drag on it always moves the sheet.
 */
export function dragIsTheLists({ atFull, listOffset, touchY, headerHeight }: { atFull: boolean; listOffset: number; touchY: number; headerHeight: number }): boolean {
  'worklet';
  return atFull && listOffset > 1 && touchY > headerHeight;
}

// ---------------------------------------------------------------- a place's card

const videoWord = (type: string): string | null => (type === 'reel' ? 'reel' : type === 'video' ? 'video' : null);

/** "0:14 in the reel": when the video names the place. */
export function placeTimeLabel(seconds: number | null, type: string): string | null {
  const word = videoWord(type);
  return seconds === null || !word ? null : `${clockLabel(seconds)} in the ${word}`;
}

export const approximateNote = (type: string): string => `Approximate location. The ${videoWord(type) ?? 'save'} only names the neighborhood.`;

export const placeMapsUrl = (pin: Pick<Pin, 'name' | 'lat' | 'lng'>): string => `https://maps.apple.com/?q=${encodeURIComponent(pin.name)}&ll=${pin.lat},${pin.lng}`;

/** A place without a pin is looked up in Maps by what is known about it. */
export const findInMapsUrl = (place: Pick<MapPlace, 'name' | 'neighborhood' | 'address'>): string =>
  `https://maps.apple.com/?q=${encodeURIComponent([place.name, place.address?.trim() || place.neighborhood].filter(Boolean).join(', '))}`;

// ---------------------------------------------------------------- finding a place

const firstPart = (text: string | null | undefined): string | null => text?.split(',')[0].trim() || null;

/**
 * What to ask Maps for: the place itself (its address when there is one, else its name with its
 * neighbourhood), and the neighbourhood alone for an approximate pin.
 */
export function searchQueries(place: Pick<MapPlace, 'name' | 'neighborhood' | 'address'>): { exact: string; area: string | null } {
  const area = firstPart(place.neighborhood);
  const address = place.address?.trim();
  if (address) return { exact: address, area };
  return { exact: [place.name, area].filter(Boolean).join(', '), area };
}

const words = (text: string): string[] =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/**
 * Of Maps' answers, the one nearest the save's other places. Maps only leans towards the region it
 * is given: a neighbourhood's name can come back first as a shop of that name in another city.
 */
export function nearestTo<T extends { latitude: number; longitude: number }>(hits: readonly T[], near: { latitude: number; longitude: number } | null | undefined): T | null {
  if (hits.length === 0) return null;
  if (!near) return hits[0]!;
  // Close enough for ranking: degrees, with longitude narrowed for the latitude.
  const shrink = Math.cos((near.latitude * Math.PI) / 180);
  const far = (hit: T) => Math.hypot(hit.latitude - near.latitude, (hit.longitude - near.longitude) * shrink);
  return hits.reduce((best, hit) => (far(hit) < far(best) ? hit : best));
}

/** Where the save's other places are: their middle, how far across to look (km), and the region they are in. */
export type NearPlaces = { latitude: number; longitude: number; span?: number; region?: string | null };

const REACH_KM = 60;

/** Whether an answer lies by the save's other places. With none to go by, every answer does. */
export function withinReach(hit: { latitude: number; longitude: number }, near: NearPlaces | null | undefined): boolean {
  if (!near) return true;
  const shrink = Math.cos((near.latitude * Math.PI) / 180);
  const km = Math.hypot(hit.latitude - near.latitude, (hit.longitude - near.longitude) * shrink) * 111.2;
  return km <= (near.span ?? REACH_KM);
}

export type AreaAsk = { query: string; kind: 'place' | 'area'; nearOnly: boolean };

/**
 * How to ask Maps for a neighbourhood, best question first. Its name alone can be answered with a
 * namesake in another city, so it is first asked for in the region of the save's other places, then
 * by its station near them. The name alone comes last, and is taken wherever it is: a save may go
 * to more than one city.
 */
export function areaQueries(area: string, region: string | null | undefined, hasNear: boolean): AreaAsk[] {
  const asks: AreaAsk[] = [];
  if (hasNear) {
    const place = region?.trim();
    if (place && !words(area).includes(words(place)[0] ?? '')) asks.push({ query: `${area}, ${place}`, kind: 'area', nearOnly: true });
    asks.push({ query: `${area} station`, kind: 'place', nearOnly: true });
  }
  asks.push({ query: area, kind: 'area', nearOnly: false });
  return asks;
}

/** A neighbourhood's place on the map, asked for with `areaQueries` until one question is answered. */
export async function findArea<T extends { latitude: number; longitude: number }>(
  area: string,
  near: NearPlaces | null | undefined,
  ask: (query: string, kind: 'place' | 'area') => Promise<readonly T[]>,
): Promise<T | null> {
  for (const question of areaQueries(area, near?.region, Boolean(near))) {
    const hits = await ask(question.query, question.kind);
    const hit = nearestTo(question.nearOnly ? hits.filter((entry) => withinReach(entry, near)) : hits, near);
    if (hit) return hit;
  }
  return null;
}

/** Maps answers with its best guess. It is the place only when it carries every word of the place's name. */
export function sameName(wanted: string, found: string): boolean {
  const need = words(wanted);
  const have = new Set(words(found));
  return need.length > 0 && need.every((word) => have.has(word));
}
