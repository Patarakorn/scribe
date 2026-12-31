// The maps above one save (PRD 7.9): an Area's map and Places. Which places they show, how the
// sheet lists and numbers them, how far each is, when pins become one bubble, and where the camera
// looks. Pure, so it is tested without a phone.
import { cameraAt, countLabel, fitCamera, isOnMap, type Camera, type MapPlace, type Pin } from '@/lib/map-logic';

/**
 * A saved place with the save it came from and the city its source names. Once rows of the same
 * real place are joined (`realPlaces`), `item_ids` is every save it came from, newest first, and
 * `item_id` the one it is listed under.
 */
export type SavedPlace = MapPlace & { item_id: string; city: string | null; item_ids?: readonly string[] };
/** What the maps need to know of a save: its heading, its kind, when it was saved, and whether it stepped back into a guide. */
export type PlaceSave = { id: string; title: string | null; type: string; captured_at: string; hidden_in_areas: boolean };
type Link = { item_id: string; area_id: string };
type Area = { id: string; name: string; sort: number; created_at: string };
export type At = { lat: number; lng: number };
type Size = { width: number; height: number };
type Cover = { top: number; bottom: number };

const radians = (degrees: number) => (degrees * Math.PI) / 180;

// ---------------------------------------------------------------- how far

const EARTH_KM = 6371.0088;

/** The distance between two points over the globe, in kilometres (haversine). */
export function distanceKm(a: At, b: At): number {
  const dLat = radians(b.lat - a.lat);
  const dLng = radians(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * "350 m" to the nearest 50 under a kilometre, then "1.2 km": the rule is the board's. From a
 * hundred kilometres on, whole kilometres ("10,787 km"), which the board never needs to show.
 */
export function distanceLabel(km: number | null | undefined): string {
  if (km === null || km === undefined) return '';
  if (km < 1) return `${Math.round(km * 20) * 50} m`;
  const tenths = Math.round(km * 10) / 10;
  return tenths < 100 ? `${tenths.toFixed(1)} km` : `${Math.round(km).toLocaleString('en-US')} km`;
}

/** Nearest first. Places without coordinates cannot be measured to: they come last, in the order they were given. */
export function nearestFirst<T extends { lat: number | null; lng: number | null }>(places: readonly T[], here: At): T[] {
  const measured: { place: T; km: number; at: number }[] = [];
  const unknown: T[] = [];
  places.forEach((place, at) => {
    if (typeof place.lat === 'number' && typeof place.lng === 'number') measured.push({ place, km: distanceKm(here, { lat: place.lat, lng: place.lng }), at });
    else unknown.push(place);
  });
  measured.sort((a, b) => a.km - b.km || a.at - b.at);
  return [...measured.map((entry) => entry.place), ...unknown];
}

// ---------------------------------------------------------------- which places

/**
 * The places of saves that are still there. A deleted save is not among the saves, so its places
 * go with it; a save that stepped back into a combined guide leaves its places to the guide.
 */
export function shownPlaces(places: readonly SavedPlace[], saves: readonly Pick<PlaceSave, 'id' | 'hidden_in_areas'>[]): SavedPlace[] {
  const there = new Set(saves.filter((save) => !save.hidden_in_areas).map((save) => save.id));
  return places.filter((place) => there.has(place.item_id));
}

/** The real place a row is. A row without a merge_id (read before M11) is a place of its own. */
export const mergeKey = (place: Pick<MapPlace, 'id' | 'merge_id'>): string => place.merge_id || place.id;

/** The saves in an Area. */
export const savesInArea = (links: readonly Link[], areaId: string): Set<string> => new Set(links.filter((link) => link.area_id === areaId).map((link) => link.item_id));

/**
 * A place belongs to every Area any of its saves is in: all the rows of such a real place are
 * kept, from whichever save, so its card can name every save. With no Area chosen, every place is shown.
 */
export function placesInArea(places: readonly SavedPlace[], links: readonly Link[], areaId: string | null): SavedPlace[] {
  if (areaId === null) return [...places];
  const here = savesInArea(links, areaId);
  const real = new Set(places.filter((place) => here.has(place.item_id)).map(mergeKey));
  return places.filter((place) => real.has(mergeKey(place)));
}

/**
 * One entry for each real place (M11): rows that share a merge_id become one place.
 *   - It is where its best row is (the one the person placed, else one that was found, else one
 *     placed by its neighbourhood) and is named as that row is.
 *   - `item_ids` is every save it came from, newest first. It is listed under the newest, or under
 *     the newest of `listedUnder` (the saves of the Area a map shows) when one of its saves is there.
 *   - Its id is the same whichever of its rows is found first, so a chosen pin stays chosen.
 * A place with one row is that row. Asking twice gives the same answer.
 */
export function realPlaces(places: readonly SavedPlace[], saves: readonly Pick<PlaceSave, 'id' | 'captured_at'>[], listedUnder?: ReadonlySet<string>): SavedPlace[] {
  const when = new Map(saves.map((save) => [save.id, save.captured_at]));
  const newestFirst = (a: string, b: string) => (when.get(b) ?? '').localeCompare(when.get(a) ?? '') || a.localeCompare(b);
  const groups = new Map<string, SavedPlace[]>();
  for (const place of places) {
    const key = mergeKey(place);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(place);
  }
  const rank = (place: SavedPlace) => (place.user_edited ? 4 : 0) + (isOnMap(place) ? (place.geocode_status === 'found' ? 2 : 1) : 0);
  return [...groups.values()].map((rows) => {
    const itemIds = [...new Set(rows.flatMap((row) => row.item_ids ?? [row.item_id]))].sort(newestFirst);
    if (rows.length === 1) return { ...rows[0]!, item_ids: itemIds };
    // Of rows that rank the same, the one from the newest save leads. The sort is stable.
    const ordered = [...rows].sort((a, b) => newestFirst(a.item_id, b.item_id) || a.ord - b.ord);
    const lead = [...ordered].sort((a, b) => rank(b) - rank(a))[0]!;
    const itemId = itemIds.find((id) => listedUnder?.has(id)) ?? itemIds[0]!;
    const listed = ordered.find((row) => row.item_id === itemId) ?? lead;
    return { ...lead, id: rows.map((row) => row.id).sort()[0]!, item_id: itemId, item_ids: itemIds, ord: listed.ord, t_seconds: listed.t_seconds };
  });
}

/** The filter chips on Places: each Area that has a place, in the order the Areas screen shows them. */
export function areaFilters<T extends Area>(areas: readonly T[], links: readonly Link[], places: readonly SavedPlace[]): T[] {
  const withPlaces = new Set(places.map((place) => place.item_id));
  const used = new Set(links.filter((link) => withPlaces.has(link.item_id)).map((link) => link.area_id));
  return [...areas].filter((area) => used.has(area.id)).sort((a, b) => a.sort - b.sort || a.created_at.localeCompare(b.created_at));
}

/** The saves that still have a place waiting to be looked for, each once, in the order they come. */
export function pendingItemIds(places: readonly SavedPlace[]): string[] {
  return [...new Set(places.filter((place) => place.geocode_status === 'pending').map((place) => place.item_id))];
}

// ---------------------------------------------------------------- groups

export type PlaceGrouping = { key: string; label: string | null; /** The save a group stands for, when it stands for one. */ itemId: string | null; places: SavedPlace[] };

/** What a save is called on these maps: its title, or a stand-in when it has none. */
export const saveHeading = (save: Pick<PlaceSave, 'title'> | undefined): string => save?.title?.trim() || 'Untitled save';
/** The heading for places whose source names no city. */
const NO_CITY = 'Elsewhere';

/** Newest save first, then each save's places in the order the save names them. */
function bySave(places: readonly SavedPlace[], saves: readonly PlaceSave[]): SavedPlace[] {
  const when = new Map(saves.map((save) => [save.id, save.captured_at]));
  return [...places].sort((a, b) => (when.get(b.item_id) ?? '').localeCompare(when.get(a.item_id) ?? '') || a.item_id.localeCompare(b.item_id) || a.ord - b.ord);
}

/** An Area's sheet: one group for each save, the most recently saved first. */
export function groupBySave(places: readonly SavedPlace[], saves: readonly PlaceSave[]): PlaceGrouping[] {
  const titles = new Map(saves.map((save) => [save.id, saveHeading(save)]));
  const groups = new Map<string, PlaceGrouping>();
  for (const place of bySave(places, saves)) {
    if (!groups.has(place.item_id)) groups.set(place.item_id, { key: `save:${place.item_id}`, label: titles.get(place.item_id) ?? saveHeading(undefined), itemId: place.item_id, places: [] });
    groups.get(place.item_id)!.places.push(place);
  }
  return [...groups.values()];
}

/**
 * The sheet on Places: one group for each city, the city with the most places first and, of two
 * with as many, the one saved to most recently. A city is the same however it is cased or spaced,
 * and is written the way most of its places write it.
 * Places without a city come last under their own heading; when no place names a city there is
 * one list with no heading.
 */
export function groupByCity(places: readonly SavedPlace[], saves: readonly PlaceSave[]): PlaceGrouping[] {
  const groups = new Map<string, PlaceGrouping & { spellings: Map<string, number> }>();
  const rest: SavedPlace[] = [];
  for (const place of bySave(places, saves)) {
    const city = place.city?.trim();
    if (!city) {
      rest.push(place);
      continue;
    }
    const key = `city:${city.toLowerCase()}`;
    if (!groups.has(key)) groups.set(key, { key, label: city, itemId: null, places: [], spellings: new Map() });
    const group = groups.get(key)!;
    group.places.push(place);
    group.spellings.set(city, (group.spellings.get(city) ?? 0) + 1);
  }
  const cities = [...groups.values()].map(({ spellings, ...group }): PlaceGrouping => {
    // A map keeps the order things were put in, so of two spellings used as often the first seen stays.
    const [label] = [...spellings].reduce((best, entry) => (entry[1] > best[1] ? entry : best));
    return { ...group, label };
  });
  // The sort keeps cities with as many places in the order they were met: most recently saved first.
  cities.sort((a, b) => b.places.length - a.places.length);
  if (rest.length > 0) cities.push({ key: 'city:', label: cities.length > 0 ? NO_CITY : null, itemId: null, places: rest });
  return cities;
}

// ---------------------------------------------------------------- the sheet

/**
 * What the sheet lists: an Area's places, every place, or every place by how far it is from the
 * person. `saveIds` are the Area's saves: a place that came from several saves is listed under one of those.
 */
export type SheetMode = { kind: 'area'; name: string; saveIds?: ReadonlySet<string> } | { kind: 'all' } | { kind: 'near'; here: At };

/**
 * A place's pin on these maps: as on a save's map, with the save it is listed under, every save
 * it came from (newest first), its city and how far it is when that is known.
 */
export type PlacePin = Pin & { item_id: string; item_ids: readonly string[]; city: string | null; km: number | null };
export type PlaceGroup = { key: string; label: string | null; itemId: string | null; rows: PlacePin[] };
export type PlacesSheet = {
  title: string;
  /** "8 places": the ones on the map, as on a save's map. */
  count: string;
  groups: PlaceGroup[];
  /** Every row in the order of the list. A pin's number is its row's number. */
  pins: PlacePin[];
  /** "Not on the map yet". */
  lost: SavedPlace[];
};

export function sheetTitle(mode: SheetMode): string {
  return mode.kind === 'near' ? 'Nearest first' : mode.kind === 'area' ? `${mode.name} places` : 'All places';
}

/**
 * The sheet and the pins from one list, so a pin's number is always its row's. Only places of the
 * saves given are listed; the caller has already left out what should not show (`shownPlaces`).
 * Rows of the same real place are one row and one pin (`realPlaces`).
 */
export function placesSheet(places: readonly SavedPlace[], saves: readonly PlaceSave[], mode: SheetMode): PlacesSheet {
  const known = new Set(saves.map((save) => save.id));
  const mine = realPlaces(
    places.filter((place) => known.has(place.item_id)),
    saves,
    mode.kind === 'area' ? mode.saveIds : undefined,
  );
  const located = mine.filter(isOnMap);
  const lost = bySave(mine.filter((place) => !isOnMap(place)), saves);

  const groupings: PlaceGrouping[] =
    mode.kind === 'near'
      ? [{ key: 'near', label: null, itemId: null, places: nearestFirst(located, mode.here) }]
      : mode.kind === 'area'
        ? groupBySave(located, saves)
        : groupByCity(located, saves);

  let number = 0;
  const groups = groupings
    .filter((group) => group.places.length > 0)
    .map((group) => ({
      key: group.key,
      label: group.label,
      itemId: group.itemId,
      rows: group.places.filter(isOnMap).map((place): PlacePin => {
        number += 1;
        return {
          id: place.id,
          merge_id: mergeKey(place),
          number,
          name: place.name,
          neighborhood: place.neighborhood,
          note: place.note,
          lat: place.lat,
          lng: place.lng,
          approximate: place.geocode_status === 'approximate',
          t_seconds: place.t_seconds,
          item_id: place.item_id,
          item_ids: place.item_ids ?? [place.item_id],
          city: place.city,
          km: mode.kind === 'near' ? distanceKm(mode.here, place) : null,
        };
      }),
    }));
  const pins = groups.flatMap((group) => group.rows);
  return { title: sheetTitle(mode), count: countLabel(pins.length), groups, pins, lost };
}

// ---------------------------------------------------------------- clusters

/** How much the map shows across its width: the visible region's span in degrees of longitude, and the width in points. */
export type MapSpan = { longitudeDelta: number; width: number };
export type Cluster<T> = {
  /** Named by its first place and its count, so the map keeps the same bubble while it holds the same places. */
  id: string;
  count: number;
  /** The middle of its places. */
  lat: number;
  lng: number;
  members: T[];
};
export type Clustered<T> = { singles: T[]; clusters: Cluster<T>[] };

/** Two pins nearer than this on screen, in points, are drawn as one bubble: a pin is 30 across, a bubble 46. */
const CLUSTER_REACH = 44;
/** From this zoom on every place stands alone, even two at the same spot: there is nowhere closer to go. */
const APART_ZOOM = 16;

/** The degrees of longitude the map shows across its width at a zoom. */
export const spanAt = (zoom: number): number => 360 / 2 ** zoom;

/**
 * Which pins are drawn alone and which as one bubble with a count, for what the map shows now.
 * In the order of the list, each pin not yet taken gathers those within reach of it; the same
 * view always gives the same answer, and moving the map without zooming changes nothing.
 * `alone` is the chosen place: it is never put inside a bubble.
 */
export function clusterPins<T extends { id: string; lat: number; lng: number }>(pins: readonly T[], span: MapSpan, alone: string | null = null): Clustered<T> {
  const perDegree = span.width / span.longitudeDelta;
  if (!Number.isFinite(perDegree) || perDegree <= 0 || span.longitudeDelta <= spanAt(APART_ZOOM)) return { singles: [...pins], clusters: [] };
  const taken = new Set<string>();
  const singles: T[] = [];
  const clusters: Cluster<T>[] = [];
  for (const seed of pins) {
    if (taken.has(seed.id)) continue;
    taken.add(seed.id);
    if (seed.id === alone) {
      singles.push(seed);
      continue;
    }
    // A degree of latitude is taller on the map than a degree of longitude is wide, by 1 / cos(latitude).
    const tall = 1 / Math.max(0.01, Math.cos(radians(seed.lat)));
    const members = [seed];
    for (const other of pins) {
      if (taken.has(other.id) || other.id === alone) continue;
      const apart = Math.hypot((other.lng - seed.lng) * perDegree, (other.lat - seed.lat) * perDegree * tall);
      if (apart > CLUSTER_REACH) continue;
      taken.add(other.id);
      members.push(other);
    }
    if (members.length === 1) singles.push(seed);
    else
      clusters.push({
        id: `cluster:${seed.id}:${members.length}`,
        count: members.length,
        lat: members.reduce((sum, pin) => sum + pin.lat, 0) / members.length,
        lng: members.reduce((sum, pin) => sum + pin.lng, 0) / members.length,
        members,
      });
  }
  return { singles, clusters };
}

/** Changes only when what is drawn changes, so a map that is being moved is not drawn again for nothing. */
export function clustersKey(drawn: Clustered<{ id: string }>): string {
  return [...drawn.singles.map((pin) => pin.id), ...drawn.clusters.map((cluster) => `${cluster.id}(${cluster.members.map((pin) => pin.id).join(' ')})`)].join(',');
}

const middleOf = (points: readonly At[]): At => {
  const lats = points.map((point) => point.lat);
  const lngs = points.map((point) => point.lng);
  return { lat: (Math.min(...lats) + Math.max(...lats)) / 2, lng: (Math.min(...lngs) + Math.max(...lngs)) / 2 };
};

/**
 * Where a tapped bubble takes the camera: in to where its places fit. When they already fit, or
 * sit at one spot, it goes a step closer instead, until the zoom at which every place stands alone.
 */
export function clusterCamera(members: readonly At[], zoom: number, screen: Size, cover: Cover): Camera {
  const fit = fitCamera(members, screen, cover);
  if (fit && fit.zoom >= zoom + 1) return fit;
  return cameraAt(middleOf(members), Math.max(zoom + 1, Math.min(zoom + 2, APART_ZOOM + 0.5)), screen, cover);
}

// ---------------------------------------------------------------- the camera

/** Apple Maps on a phone held upright shows about this many degrees of longitude at its farthest. */
const WIDEST_SPAN = 88;
/** The farthest view the map has: asked for anything wider, it stops here. */
const FARTHEST_ZOOM = Math.log2(360 / WIDEST_SPAN);
/** Places within this many degrees of longitude of each other can share the screen with room to spare. */
const TOGETHER = 60;
const NEAR_ZOOM = 12;
const NEAR_CLOSEST = 15;
const NEAR_FARTHEST = 11;
/** "Near me" keeps this many of the nearest places in view when they are near enough. */
const NEAR_IN_VIEW = 3;
const OUT_STEP = 3;

const wrapped = (longitude: number) => ((((longitude + 180) % 360) + 360) % 360) - 180;

/**
 * The camera the maps open on: every place given, when one screen can hold them. Places on both
 * sides of the date line are fitted the short way round. Places around the world cannot share a
 * screen, so the map then opens on the part of the world that holds the most of them (of two
 * parts with as many, the one whose place comes first), and the list reaches the rest.
 */
export function placesCamera(pins: readonly At[], screen: Size, cover: Cover): Camera | null {
  if (pins.length === 0) return null;
  // The widest stretch of longitude with no place in it is where the map is cut.
  const lngs = [...new Set(pins.map((pin) => pin.lng))].sort((a, b) => a - b);
  let cut = lngs[0]!;
  let widest = lngs[0]! + 360 - lngs[lngs.length - 1]!;
  for (let index = 1; index < lngs.length; index += 1) {
    const gap = lngs[index]! - lngs[index - 1]!;
    if (gap > widest) {
      widest = gap;
      cut = lngs[index]!;
    }
  }
  const unrolled = pins.map((pin, index) => ({ lat: pin.lat, lng: pin.lng < cut ? pin.lng + 360 : pin.lng, index }));
  // The middle is written as a longitude the map knows, on either side of the line.
  const known = (camera: Camera): Camera =>
    Math.abs(camera.coordinates.longitude) <= 180 ? camera : { coordinates: { latitude: camera.coordinates.latitude, longitude: wrapped(camera.coordinates.longitude) }, zoom: camera.zoom };
  const whole = fitCamera(unrolled, screen, cover);
  if (!whole) return null;
  if (whole.zoom >= FARTHEST_ZOOM) return known(whole);
  let most = unrolled.slice(0, 1);
  for (const west of unrolled) {
    const group = unrolled.filter((pin) => pin.lng >= west.lng && pin.lng <= west.lng + TOGETHER);
    if (group.length > most.length || (group.length === most.length && group[0]!.index < most[0]!.index)) most = group;
  }
  const fit = fitCamera(most, screen, cover);
  if (fit && fit.zoom >= FARTHEST_ZOOM) return known(fit);
  // Spread too far up and down as well: seen from as far as the map goes.
  return known(cameraAt(middleOf(most), FARTHEST_ZOOM, screen, cover));
}

/**
 * "Near me": the camera centred on the person, wide enough for the nearest few places and never
 * closer than a few streets. When even the nearest are out of reach of a city's view, it shows
 * the person's own part of town.
 */
export function nearCamera(here: At, pins: readonly At[], screen: Size, cover: Cover): Camera {
  const nearest = nearestFirst(pins, here).slice(0, NEAR_IN_VIEW);
  // Each place and its mirror image through the person: fitting both keeps the person in the middle.
  const around = nearest.flatMap((pin) => [pin, { lat: 2 * here.lat - pin.lat, lng: 2 * here.lng - pin.lng }]);
  const fit = fitCamera(around, screen, cover);
  const zoom = !fit || fit.zoom < NEAR_FARTHEST ? NEAR_ZOOM : Math.min(NEAR_CLOSEST, fit.zoom);
  return cameraAt(here, zoom, screen, cover);
}

/** Whether the map is closer in than the view that fits every place, by enough to be worth a button. */
export function canZoomOut(zoom: number, fit: Camera | null): boolean {
  return fit !== null && zoom > fit.zoom + 0.5;
}

/** The zoom-out button: a step back from where the map is, ending on the view that fits every place. Null when the map is already there. */
export function zoomOutCamera(now: Camera, fit: Camera | null): Camera | null {
  if (!fit || !canZoomOut(now.zoom, fit)) return null;
  const zoom = now.zoom - OUT_STEP;
  return zoom <= fit.zoom + 1 ? fit : { coordinates: now.coordinates, zoom };
}

// ---------------------------------------------------------------- live changes

export type PlaceChange = { eventType: 'INSERT' | 'UPDATE' | 'DELETE'; new: Record<string, unknown>; old: Record<string, unknown> };

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const number = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** A row heard from the server, with only the columns the maps show. Null when it is not a place, or is one the person removed. */
export function toSavedPlace(row: Record<string, unknown>): SavedPlace | null {
  const { id, item_id, name } = row;
  if (typeof id !== 'string' || typeof item_id !== 'string' || typeof name !== 'string') return null;
  if (text(row.removed_at)) return null;
  return {
    id,
    item_id,
    ord: number(row.ord) ?? 0,
    name,
    neighborhood: text(row.neighborhood),
    address: text(row.address),
    note: text(row.note),
    lat: number(row.lat),
    lng: number(row.lng),
    geocode_status: text(row.geocode_status) ?? 'pending',
    t_seconds: number(row.t_seconds),
    city: text(row.city),
    merge_id: text(row.merge_id) ?? id,
    user_edited: row.user_edited === true,
  };
}

/** Applies one change heard from the server. A change that says nothing new gives back the same list. */
export function applyPlaceChange(places: readonly SavedPlace[], change: PlaceChange): readonly SavedPlace[] {
  if (change.eventType === 'DELETE') {
    const id = change.old.id;
    return typeof id === 'string' && places.some((place) => place.id === id) ? places.filter((place) => place.id !== id) : places;
  }
  // A row the person removed from the map is heard as a change to it: it goes from the list.
  const gone = typeof change.new.id === 'string' && text(change.new.removed_at) ? change.new.id : null;
  if (gone) return places.some((entry) => entry.id === gone) ? places.filter((entry) => entry.id !== gone) : places;
  const place = toSavedPlace(change.new);
  if (!place) return places;
  return places.some((entry) => entry.id === place.id) ? places.map((entry) => (entry.id === place.id ? place : entry)) : [...places, place];
}
