// A place's pin on every map (M11): which emoji it carries, its tint, and what the map is handed
// for it. Pure, so it is tested without a phone.
//
// PIN_STYLE is the one switch between the two ways expo-maps can draw a single place:
//   'marker'      a native Apple Maps marker (a balloon) with the emoji as its monogram and a tint.
//                 The map itself shows which one is chosen. This is what M11 ships.
//   'annotation'  the fallback if the spike on the simulator shows a marker cannot carry an emoji
//                 well (docs/verify/m11.md, V1): a small rounded square with the emoji as text.
// Nothing else needs to change to fall back: `singlePins` and `components/places/pins.tsx` read it.

export type PinStyle = 'marker' | 'annotation';
export const PIN_STYLE: PinStyle = 'marker';

/** A place whose saves are in no Area, or in Areas without an emoji. */
export const NO_AREA_EMOJI = '📍';

type AreaLike = { id: string; emoji: string; sort: number; created_at: string };
type LinkLike = { item_id: string; area_id: string };

/**
 * The emoji on a place's pin: its save's Area's. A save in several Areas uses the first in Areas
 * order. A place that came from several saves (`itemIds`, newest first) uses the newest save that
 * is in an Area. On one Area's map (`prefer`), a place that is in that Area carries that Area's emoji.
 */
export function placeEmoji(itemIds: readonly string[], links: readonly LinkLike[], areas: readonly AreaLike[], prefer: string | null = null): string {
  const emojiOf = new Map(areas.map((area) => [area.id, area.emoji.trim()]));
  const order = new Map([...areas].sort((a, b) => a.sort - b.sort || a.created_at.localeCompare(b.created_at)).map((area, index) => [area.id, index]));
  const mine = new Set(itemIds);
  if (prefer && emojiOf.get(prefer) && links.some((link) => link.area_id === prefer && mine.has(link.item_id))) return emojiOf.get(prefer)!;
  for (const itemId of itemIds) {
    const first = links
      .filter((link) => link.item_id === itemId && emojiOf.get(link.area_id))
      .sort((a, b) => (order.get(a.area_id) ?? 0) - (order.get(b.area_id) ?? 0))[0];
    if (first) return emojiOf.get(first.area_id)!;
  }
  return NO_AREA_EMOJI;
}

/** The emoji of every pin of a map, by the pin's id. */
export function pinEmojis(
  pins: readonly { id: string; item_ids?: readonly string[]; item_id?: string }[],
  links: readonly LinkLike[],
  areas: readonly AreaLike[],
  prefer: string | null = null,
): Map<string, string> {
  return new Map(pins.map((pin) => [pin.id, placeEmoji(pin.item_ids ?? (pin.item_id ? [pin.item_id] : []), links, areas, prefer)]));
}

type Tints = { accent: string; t1: string; t3: string; bg: string; ink: string };

/** A found place is the accent; one placed only by its neighbourhood is muted, as its hollow pin was. */
export const pinTint = (approximate: boolean, colors: Pick<Tints, 'accent' | 't3'>): string => (approximate ? colors.t3 : colors.accent);

type Single = { id: string; lat: number; lng: number; approximate: boolean };
type At = { latitude: number; longitude: number };
export type MarkerSpec = { id: string; coordinates: At; monogram: string; tintColor: string };
export type TextPinSpec = { id: string; coordinates: At; text: string; textColor: string; backgroundColor: string };

/**
 * What the map is handed for the places that stand alone. Markers: the same whichever place is
 * chosen, because the map draws its own selection. Annotations: the chosen one last, so it lies
 * on top, and set apart by its colour.
 */
export function singlePins(
  pins: readonly Single[],
  chosenId: string | null,
  emojiOf: (id: string) => string,
  colors: Tints,
  style: PinStyle = PIN_STYLE,
): { markers: MarkerSpec[]; annotations: TextPinSpec[] } {
  const at = (pin: Single): At => ({ latitude: pin.lat, longitude: pin.lng });
  if (style === 'marker') {
    return { markers: pins.map((pin) => ({ id: pin.id, coordinates: at(pin), monogram: emojiOf(pin.id), tintColor: pinTint(pin.approximate, colors) })), annotations: [] };
  }
  const drawn = (pin: Single, chosen: boolean): TextPinSpec => ({
    id: pin.id,
    coordinates: at(pin),
    text: emojiOf(pin.id),
    textColor: colors.ink,
    backgroundColor: chosen ? colors.t1 : pin.approximate ? colors.bg : colors.accent,
  });
  const chosen = pins.find((pin) => pin.id === chosenId);
  return { markers: [], annotations: [...pins.filter((pin) => pin.id !== chosenId).map((pin) => drawn(pin, false)), ...(chosen ? [drawn(chosen, true)] : [])] };
}

export type MarkerReport = { id?: string; coordinates?: { latitude?: number; longitude?: number } };
/** Closer than this, two coordinates are the same spot to the map (about a centimetre). */
const SAME_SPOT_DEGREES = 1e-7;

/**
 * The place a tap on a marker chooses, or null when there is nothing to do. The map reports its
 * selection as a tap: also a selection Scribe made itself for a place chosen from the list
 * (`selectPin`), and it names the first marker it finds at that spot. Places known only by one
 * neighbourhood share their coordinates, so that first marker may be another place. A report from
 * the spot of the place already chosen is therefore never a new choice.
 */
export function tappedPin(event: MarkerReport, chosen: { id: string; lat: number; lng: number } | null): string | null {
  if (!event.id) return null;
  if (!chosen) return event.id;
  if (event.id === chosen.id) return null;
  const at = event.coordinates;
  const sameSpot = typeof at?.latitude === 'number' && typeof at.longitude === 'number' && Math.abs(at.latitude - chosen.lat) < SAME_SPOT_DEGREES && Math.abs(at.longitude - chosen.lng) < SAME_SPOT_DEGREES;
  return sameSpot ? null : event.id;
}

/** Maps' balloon for a chosen marker, in points: how far it reaches each side of the place's point, and how high above it. */
const BALLOON = { halfWidth: 34, height: 86, below: 6 };

/**
 * Whether a tap the map reports as a tap on the map landed on the chosen place's balloon. Maps
 * counts only the small marker under the balloon as the marker (seen on the Mac, M11 V18): a tap
 * on the rest of the balloon arrives as a tap on the map, and would close the card of the place
 * the person has just chosen. `span` is what the map shows across its width.
 */
export function onChosenBalloon(at: MarkerReport['coordinates'], chosen: { lat: number; lng: number } | null, span: { longitudeDelta: number; width: number }): boolean {
  if (!chosen || typeof at?.latitude !== 'number' || typeof at.longitude !== 'number') return false;
  const perDegree = span.width / span.longitudeDelta;
  if (!Number.isFinite(perDegree) || perDegree <= 0) return false;
  const right = (at.longitude - chosen.lng) * perDegree;
  // A degree of latitude is taller on the map than a degree of longitude is wide, by 1 / cos(latitude).
  const up = ((at.latitude - chosen.lat) * perDegree) / Math.max(0.01, Math.cos((chosen.lat * Math.PI) / 180));
  return Math.abs(right) <= BALLOON.halfWidth && up >= -BALLOON.below && up <= BALLOON.height;
}

export type MapSelects = {
  selectMarker: (id?: string, options?: { zoom?: number; moveCamera?: boolean }) => void;
  selectAnnotation: (id?: string, options?: { zoom?: number; moveCamera?: boolean }) => void;
};

/** A call to the map that may find no native view yet: expo-maps then rejects (or throws), and there is nothing to do. */
function quietly(call: () => unknown) {
  try {
    const answer = call();
    if (answer && typeof (answer as Promise<unknown>).catch === 'function') void (answer as Promise<unknown>).catch(() => undefined);
  } catch {
    // The map is not drawn yet. It starts with nothing chosen, which is what an early call would ask for.
  }
}

/**
 * Tells the map which place is chosen, or that none is (see `selectPin`). Markers and annotations
 * share one selection on the map, so clearing either clears it. The maps call this from an effect
 * that also runs as the map mounts, before its native view exists, so a refusal is swallowed.
 */
export function selectOnMap(map: MapSelects | null, id: string | null, style: PinStyle = PIN_STYLE) {
  if (!map) return;
  if (id === null) quietly(() => map.selectAnnotation(undefined));
  else if (style === 'marker') quietly(() => map.selectMarker(id, { moveCamera: false }));
}
