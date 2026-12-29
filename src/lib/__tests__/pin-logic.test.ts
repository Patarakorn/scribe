// M11: emoji pins. Which emoji a place's pin carries, its tint, and what the map is handed:
// native markers, or (the fallback, one constant away) annotations with the emoji as text.
import { describe, expect, it } from 'vitest';

import { NO_AREA_EMOJI, PIN_STYLE, pinEmojis, pinTint, placeEmoji, singlePins } from '@/lib/pin-logic';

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
