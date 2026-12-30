// M11: emoji pins. Which emoji a place's pin carries, its tint, and what the map is handed:
// native markers, or (the fallback, one constant away) annotations with the emoji as text.
import { describe, expect, it } from 'vitest';

import { NO_AREA_EMOJI, onChosenBalloon, PIN_STYLE, pinEmojis, pinTint, placeEmoji, selectOnMap, singlePins, tappedPin } from '@/lib/pin-logic';

const AREAS = [
  { id: 'fun', emoji: '🎈', sort: 2, created_at: '2026-01-01T00:00:00Z' },
  { id: 'travel', emoji: '✈️', sort: 1, created_at: '2026-01-02T00:00:00Z' },
  { id: 'food', emoji: '🍜', sort: 1, created_at: '2026-01-01T00:00:00Z' },
  { id: 'blank', emoji: ' ', sort: 0, created_at: '2026-01-01T00:00:00Z' },
];
const LINKS = [
  { item_id: 'reel', area_id: 'fun' },
  { item_id: 'reel', area_id: 'travel' },
  { item_id: 'reel', area_id: 'food' },
  { item_id: 'note', area_id: 'fun' },
  { item_id: 'odd', area_id: 'blank' },
  { item_id: 'odd', area_id: 'travel' },
];
const COLORS = { accent: '#9da8f5', t1: '#ffffff', t3: '#a19e99', bg: '#0e0c0a', ink: '#111428' };

describe('the emoji on a place’s pin', () => {
  it('is its save’s Area’s', () => {
    expect(placeEmoji(['note'], LINKS, AREAS)).toBe('🎈');
  });

  it('is the first Area in Areas order when the save is in several', () => {
    // food and travel share a place in the order; the one made first comes first.
    expect(placeEmoji(['reel'], LINKS, AREAS)).toBe('🍜');
  });

  it('is the Area being shown on that Area’s map, when the place is in it', () => {
    expect(placeEmoji(['reel'], LINKS, AREAS, 'travel')).toBe('✈️');
    expect(placeEmoji(['note'], LINKS, AREAS, 'travel')).toBe('🎈');
  });

  it('comes from the newest save that has an Area when the place is in several saves', () => {
    expect(placeEmoji(['unfiled', 'note', 'reel'], LINKS, AREAS)).toBe('🎈');
    expect(placeEmoji(['reel', 'note'], LINKS, AREAS)).toBe('🍜');
    expect(placeEmoji(['note', 'reel'], LINKS, AREAS, 'food')).toBe('🍜');
  });

  it('skips an Area with no emoji, and is a map pin when there is none to take', () => {
    expect(placeEmoji(['odd'], LINKS, AREAS)).toBe('✈️');
    expect(placeEmoji(['unfiled'], LINKS, AREAS)).toBe(NO_AREA_EMOJI);
    expect(placeEmoji([], LINKS, AREAS)).toBe(NO_AREA_EMOJI);
    expect(NO_AREA_EMOJI).toBe('📍');
  });

  it('is worked out for every pin of a map at once', () => {
    const emojis = pinEmojis(
      [
        { id: 'a', item_ids: ['note'] },
        { id: 'b', item_ids: ['reel', 'note'] },
        { id: 'c', item_id: 'unfiled' },
      ],
      LINKS,
      AREAS,
    );
    expect([...emojis]).toEqual([
      ['a', '🎈'],
      ['b', '🍜'],
      ['c', '📍'],
    ]);
  });
});

describe('a pin’s tint', () => {
  it('is the accent for a place that was found, and muted for one placed by its neighbourhood', () => {
    expect(pinTint(false, COLORS)).toBe(COLORS.accent);
    expect(pinTint(true, COLORS)).toBe(COLORS.t3);
  });
});

describe('what the map is handed for single places', () => {
  const pins = [
    { id: 'a', lat: 13.73, lng: 100.58, approximate: false },
    { id: 'b', lat: 35.67, lng: 139.76, approximate: true },
  ];
  const emojiOf = (id: string) => (id === 'a' ? '🍜' : '✈️');

  // The one line to change with PIN_STYLE if the spike on the simulator picks the fallback (docs/verify/m11.md, V1).
  it('ships native markers', () => {
    expect(PIN_STYLE).toBe('marker');
  });

  it('is native markers with the emoji as monogram and the tint', () => {
    const drawn = singlePins(pins, null, emojiOf, COLORS, 'marker');
    expect(drawn.annotations).toEqual([]);
    expect(drawn.markers).toEqual([
      { id: 'a', coordinates: { latitude: 13.73, longitude: 100.58 }, monogram: '🍜', tintColor: COLORS.accent },
      { id: 'b', coordinates: { latitude: 35.67, longitude: 139.76 }, monogram: '✈️', tintColor: COLORS.t3 },
    ]);
  });

  it('never carries a number', () => {
    for (const style of ['marker', 'annotation'] as const) expect(JSON.stringify(singlePins(pins, 'a', emojiOf, COLORS, style))).not.toMatch(/"(monogram|text)":"\d/);
  });

  it('is the same markers whichever place is chosen: the map itself shows which one is', () => {
    expect(singlePins(pins, 'b', emojiOf, COLORS, 'marker').markers).toEqual(singlePins(pins, null, emojiOf, COLORS, 'marker').markers);
  });

  it('as the fallback, is annotations with the emoji as text, the chosen one last and set apart', () => {
    const drawn = singlePins(pins, 'a', emojiOf, COLORS, 'annotation');
    expect(drawn.markers).toEqual([]);
    expect(drawn.annotations.map((entry) => [entry.id, entry.text])).toEqual([
      ['b', '✈️'],
      ['a', '🍜'],
    ]);
    const [other, chosen] = drawn.annotations;
    expect(chosen!.backgroundColor).toBe(COLORS.t1);
    expect(other!.backgroundColor).toBe(COLORS.bg);
    expect(singlePins(pins, null, emojiOf, COLORS, 'annotation').annotations[0]!.backgroundColor).toBe(COLORS.accent);
  });
});

// Review round 1. The map reports a selection as a tap on a marker, also a selection Scribe made
// itself for a place chosen from the list, and it names the first marker at that spot. Two places
// at the same coordinates (two places known only by one neighbourhood) are one spot to it.
describe('a tap on a marker, as the map reports it', () => {
  const at = (lat: number, lng: number) => ({ latitude: lat, longitude: lng });
  const FIRST = { id: 'first', lat: 35.6467, lng: 139.7101 };
  const SECOND = { id: 'second', lat: 35.6467, lng: 139.7101 };

  it('chooses the marker when nothing is chosen', () => {
    expect(tappedPin({ id: 'first', coordinates: at(35.6467, 139.7101) }, null)).toBe('first');
  });

  it('is nothing new for the place already chosen', () => {
    expect(tappedPin({ id: 'first', coordinates: at(35.6467, 139.7101) }, FIRST)).toBeNull();
  });

  it('is the echo of Scribe’s own choice when it names another marker at the chosen place’s spot', () => {
    // "second" was chosen from the list; the map answers with the first marker it finds there.
    expect(tappedPin({ id: 'first', coordinates: at(35.6467, 139.7101) }, SECOND)).toBeNull();
    expect(tappedPin({ id: 'first', coordinates: at(35.64670000001, 139.71009999999) }, SECOND)).toBeNull();
  });

  it('chooses a marker anywhere else', () => {
    expect(tappedPin({ id: 'nami', coordinates: at(35.675, 139.763) }, SECOND)).toBe('nami');
    expect(tappedPin({ id: 'near', coordinates: at(35.6468, 139.7101) }, SECOND)).toBe('near');
  });

  it('ignores a report with no id, and takes one with no coordinates by its id', () => {
    expect(tappedPin({}, null)).toBeNull();
    expect(tappedPin({ id: 'first' }, SECOND)).toBe('first');
    expect(tappedPin({ id: 'second' }, SECOND)).toBeNull();
  });
});

// Found on the Mac (M11 V1): the maps tell the map which pin is chosen in an effect that runs when
// the map mounts, before its native view exists. expo-maps answers that call with a promise that
// rejects ("Unable to find the 'AppleMapsViewWrapper' view with tag …"), which nobody caught.
describe('selectOnMap', () => {
  const recorder = (answer: () => unknown) => {
    const calls: string[] = [];
    const map = {
      selectMarker: (id?: string, options?: { moveCamera?: boolean }) => {
        calls.push(`marker ${id} ${options?.moveCamera}`);
        return answer() as void;
      },
      selectAnnotation: (id?: string) => {
        calls.push(`annotation ${id}`);
        return answer() as void;
      },
    };
    return { calls, map };
  };

  it('selects a marker without moving the camera, and clears through the annotations', () => {
    const { calls, map } = recorder(() => undefined);
    selectOnMap(map, 'nami', 'marker');
    selectOnMap(map, null, 'marker');
    selectOnMap(map, 'nami', 'annotation');
    expect(calls).toEqual(['marker nami false', 'annotation undefined']);
  });

  it('does nothing without a map', () => {
    expect(() => selectOnMap(null, 'nami', 'marker')).not.toThrow();
  });

  it('swallows a map that is not drawn yet, whether it rejects or throws', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => void unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const rejecting = recorder(() => Promise.reject(new Error("Unable to find the 'AppleMapsViewWrapper' view with tag '2106'")));
      selectOnMap(rejecting.map, null, 'marker');
      selectOnMap(rejecting.map, 'nami', 'marker');
      const throwing = recorder(() => {
        throw new Error('not mounted');
      });
      expect(() => selectOnMap(throwing.map, 'nami', 'marker')).not.toThrow();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

// Found on the Mac (M11 V18): a chosen place is drawn as Maps' large balloon, but the map counts
// only the small marker under it as the marker. A tap on the balloon's head arrives as a tap on
// the map, which closed the card of the place the person had just chosen.
describe('a tap on the map that lands on the chosen pin’s balloon', () => {
  // The map as it was on Travel's Map at Jimbocho: 402 points across 0.0221° of longitude.
  const SPAN = { width: 402, longitudeDelta: 0.0221 };
  const CHOSEN = { lat: 35.6959, lng: 139.7577 };
  const perDegree = SPAN.width / SPAN.longitudeDelta;
  /** The point `right` and `up` points from the chosen place, at this span. */
  const offset = (right: number, up: number, from = CHOSEN) => ({
    latitude: from.lat + (up * Math.cos((from.lat * Math.PI) / 180)) / perDegree,
    longitude: from.lng + right / perDegree,
  });

  it('is on the balloon at its head and down to its point', () => {
    expect(onChosenBalloon(offset(0, 53), CHOSEN, SPAN)).toBe(true);
    expect(onChosenBalloon(offset(20, 70), CHOSEN, SPAN)).toBe(true);
    expect(onChosenBalloon(offset(-25, 10), CHOSEN, SPAN)).toBe(true);
    expect(onChosenBalloon(offset(0, 0), CHOSEN, SPAN)).toBe(true);
  });

  it('is on the map beside the balloon, above it and below its point', () => {
    expect(onChosenBalloon(offset(60, 40), CHOSEN, SPAN)).toBe(false);
    expect(onChosenBalloon(offset(-45, 40), CHOSEN, SPAN)).toBe(false);
    expect(onChosenBalloon(offset(0, 110), CHOSEN, SPAN)).toBe(false);
    expect(onChosenBalloon(offset(0, -30), CHOSEN, SPAN)).toBe(false);
  });

  it('measures in points at the place’s latitude, where a degree of latitude is taller', () => {
    const north = { lat: 64.1466, lng: -21.9426 };
    expect(onChosenBalloon(offset(0, 70, north), north, SPAN)).toBe(true);
    expect(onChosenBalloon(offset(0, 110, north), north, SPAN)).toBe(false);
  });

  it('is never on a balloon when nothing is chosen, the tap has no place, or the span is not known', () => {
    expect(onChosenBalloon(offset(0, 53), null, SPAN)).toBe(false);
    expect(onChosenBalloon(undefined, CHOSEN, SPAN)).toBe(false);
    expect(onChosenBalloon({ latitude: 35.7 }, CHOSEN, SPAN)).toBe(false);
    expect(onChosenBalloon(offset(0, 53), CHOSEN, { width: 402, longitudeDelta: 0 })).toBe(false);
  });
});
