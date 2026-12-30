import { describe, expect, it } from 'vitest';

import { fitCamera } from '@/lib/map-logic';
import {
  applyPlaceChange,
  areaFilters,
  canZoomOut,
  clusterCamera,
  clusterPins,
  clustersKey,
  distanceKm,
  distanceLabel,
  groupByCity,
  groupBySave,
  nearCamera,
  nearestFirst,
  pendingItemIds,
  placesCamera,
  placesInArea,
  placesSheet,
  sheetTitle,
  shownPlaces,
  spanAt,
  toSavedPlace,
  zoomOutCamera,
  type PlaceSave,
  type SavedPlace,
} from '@/lib/places-logic';

let made = 0;
const place = (item_id: string, name: string, over: Partial<SavedPlace> = {}): SavedPlace => ({
  id: `p-${name.toLowerCase().replace(/\s+/g, '-')}`,
  item_id,
  ord: made++,
  name,
  neighborhood: null,
  address: null,
  note: null,
  lat: 35.68,
  lng: 139.76,
  geocode_status: 'found',
  t_seconds: null,
  city: null,
  ...over,
});

const save = (id: string, title: string, captured_at: string, over: Partial<PlaceSave> = {}): PlaceSave => ({ id, title, type: 'reel', captured_at, hidden_in_areas: false, ...over });

const SAVES: PlaceSave[] = [
  save('tokyo1', 'Six counters worth the wait in Tokyo', '2026-12-20T10:00:00Z'),
  save('tokyo3', 'Ebisu after dark', '2026-12-22T10:00:00Z'),
  save('ryokan', 'Four ryokan in Kyoto', '2026-12-18T10:00:00Z', { type: 'link' }),
  save('concert', 'Winter concert', '2026-12-24T10:00:00Z', { type: 'screenshot' }),
];

const NAMI = place('tokyo1', 'Sushi Nami', { ord: 0, lat: 35.675, lng: 139.763, city: 'Tokyo', neighborhood: 'Yurakucho, under the tracks', t_seconds: 8 });
const ROKU = place('tokyo1', 'Tsukemen Roku', { ord: 1, lat: 35.691, lng: 139.697, city: 'Tokyo' });
const CURRY = place('tokyo1', 'Curry Hatch', { ord: 2, lat: 35.661, lng: 139.668, city: 'Tokyo', geocode_status: 'approximate' });
const SOBA = place('tokyo1', 'A standing soba stall', { ord: 3, lat: null, lng: null, city: 'Tokyo', geocode_status: 'not_found' });
const TORI = place('tokyo3', 'Torikichi', { ord: 0, lat: 35.6492, lng: 139.7155, city: 'tokyo' });
const HINO = place('tokyo3', 'Hinotori', { ord: 1, lat: 35.6432, lng: 139.7068, city: ' Tokyo ' });
const SAWA = place('ryokan', 'Ryokan Sawa', { ord: 0, lat: 35.0037, lng: 135.7751, city: 'Kyoto' });
const KAMO = place('ryokan', 'Kamo Inn', { ord: 1, lat: 35.0116, lng: 135.7712, city: 'Kyoto' });
const SANDERS = place('concert', 'Sanders Theatre', { ord: 0, lat: 42.3759, lng: -71.1149 });
const ALL = [NAMI, ROKU, CURRY, SOBA, TORI, HINO, SAWA, KAMO, SANDERS];

const HIBIYA = { lat: 35.6722, lng: 139.7612 };
const SCREEN = { width: 393, height: 852 };
const COVER = { top: 116, bottom: 330 };

describe('how far a place is', () => {
  it('measures along the globe', () => {
    expect(distanceKm(HIBIYA, HIBIYA)).toBe(0);
    // Hibiya to Sushi Nami is a few minutes on foot.
    expect(distanceKm(HIBIYA, { lat: 35.675, lng: 139.763 })).toBeCloseTo(0.353, 2);
    // One degree of latitude, and London to Paris by air.
    expect(distanceKm({ lat: 10, lng: 20 }, { lat: 11, lng: 20 })).toBeCloseTo(111.195, 2);
    expect(distanceKm({ lat: 51.5074, lng: -0.1278 }, { lat: 48.8566, lng: 2.3522 })).toBeCloseTo(343.6, 0);
    // The same both ways, and across the date line the short way round.
    expect(distanceKm(HIBIYA, { lat: 42.3759, lng: -71.1149 })).toBeCloseTo(distanceKm({ lat: 42.3759, lng: -71.1149 }, HIBIYA), 6);
    expect(distanceKm({ lat: 0, lng: 179.5 }, { lat: 0, lng: -179.5 })).toBeCloseTo(111.2, 0);
  });

  it('is written to the nearest 50 m under a kilometre, then with one decimal', () => {
    expect(distanceLabel(0)).toBe('0 m');
    expect(distanceLabel(0.024)).toBe('0 m');
    expect(distanceLabel(0.049)).toBe('50 m');
    expect(distanceLabel(0.353)).toBe('350 m');
    expect(distanceLabel(0.974)).toBe('950 m');
    // The board's rule rounds the last metres of a kilometre up to it.
    expect(distanceLabel(0.999)).toBe('1000 m');
    expect(distanceLabel(1)).toBe('1.0 km');
    expect(distanceLabel(1.04)).toBe('1.0 km');
    expect(distanceLabel(12.34)).toBe('12.3 km');
    expect(distanceLabel(99.94)).toBe('99.9 km');
    // Across a country or an ocean nobody wants the tenth of a kilometre.
    expect(distanceLabel(99.96)).toBe('100 km');
    expect(distanceLabel(364.26)).toBe('364 km');
    expect(distanceLabel(10787.04)).toBe('10,787 km');
    expect(distanceLabel(null)).toBe('');
  });
});

describe('nearest first', () => {
  it('orders by distance and keeps places without coordinates last, in the order they came', () => {
    const second = place('tokyo1', 'Another stall', { lat: null, lng: null, geocode_status: 'pending' });
    const ordered = nearestFirst([SANDERS, SOBA, SAWA, ROKU, second, NAMI], HIBIYA);
    expect(ordered.map((entry) => entry.name)).toEqual(['Sushi Nami', 'Tsukemen Roku', 'Ryokan Sawa', 'Sanders Theatre', 'A standing soba stall', 'Another stall']);
  });

  it('keeps places at the same distance in the order they came', () => {
    const a = place('tokyo1', 'First', { lat: 35.7, lng: 139.7 });
    const b = place('tokyo1', 'Second', { lat: 35.7, lng: 139.7 });
    expect(nearestFirst([a, b], HIBIYA).map((entry) => entry.name)).toEqual(['First', 'Second']);
    expect(nearestFirst([b, a], HIBIYA).map((entry) => entry.name)).toEqual(['Second', 'First']);
  });

  it('does not change the list it was given', () => {
    const given = [SANDERS, NAMI];
    nearestFirst(given, HIBIYA);
    expect(given).toEqual([SANDERS, NAMI]);
  });
});

describe('which places are shown', () => {
  it('leaves out the places of a save that is gone', () => {
    const shown = shownPlaces(ALL, SAVES.filter((entry) => entry.id !== 'ryokan'));
    expect(shown.map((entry) => entry.name)).not.toContain('Ryokan Sawa');
    expect(shown).toHaveLength(ALL.length - 2);
  });

  it('leaves out a save that stepped back into a combined guide', () => {
    const saves = SAVES.map((entry) => (entry.id === 'tokyo3' ? { ...entry, hidden_in_areas: true } : entry));
    expect(shownPlaces(ALL, saves).map((entry) => entry.item_id)).not.toContain('tokyo3');
  });
});

describe('the Area filter', () => {
  const AREAS = [
    { id: 'school', name: 'School', sort: 0, created_at: '2026-01-01T00:00:00Z' },
    { id: 'fun', name: 'Fun', sort: 2, created_at: '2026-01-01T00:00:00Z' },
    { id: 'travel', name: 'Travel', sort: 1, created_at: '2026-01-02T00:00:00Z' },
    { id: 'food', name: 'Food', sort: 1, created_at: '2026-01-01T00:00:00Z' },
  ];
  const LINKS = [
    { item_id: 'tokyo1', area_id: 'travel' },
    { item_id: 'tokyo1', area_id: 'food' },
    { item_id: 'tokyo3', area_id: 'food' },
    { item_id: 'ryokan', area_id: 'travel' },
    { item_id: 'concert', area_id: 'fun' },
  ];

  it('puts a place in every Area its save is in', () => {
    expect(placesInArea(ALL, LINKS, 'travel').map((entry) => entry.item_id)).toEqual(['tokyo1', 'tokyo1', 'tokyo1', 'tokyo1', 'ryokan', 'ryokan']);
    expect(placesInArea(ALL, LINKS, 'food').map((entry) => entry.name)).toEqual(['Sushi Nami', 'Tsukemen Roku', 'Curry Hatch', 'A standing soba stall', 'Torikichi', 'Hinotori']);
    expect(placesInArea(ALL, LINKS, 'school')).toEqual([]);
  });

  it('shows everything when no Area is chosen', () => {
    expect(placesInArea(ALL, LINKS, null)).toEqual(ALL);
  });

  it('offers a chip for each Area with places, in the Areas’ own order', () => {
    expect(areaFilters(AREAS, LINKS, ALL).map((area) => area.id)).toEqual(['food', 'travel', 'fun']);
  });

  it('offers no chip for an Area whose saves hold no places', () => {
    expect(areaFilters(AREAS, LINKS, [SANDERS]).map((area) => area.id)).toEqual(['fun']);
    expect(areaFilters(AREAS, LINKS, [])).toEqual([]);
  });
});

describe('groups', () => {
  it('by save: the most recently saved first, each save’s places in its own order', () => {
    const groups = groupBySave([NAMI, HINO, SAWA, TORI, ROKU], SAVES);
    expect(groups.map((group) => group.label)).toEqual(['Ebisu after dark', 'Six counters worth the wait in Tokyo', 'Four ryokan in Kyoto']);
    expect(groups.map((group) => group.itemId)).toEqual(['tokyo3', 'tokyo1', 'ryokan']);
    expect(groups[0]!.places.map((entry) => entry.name)).toEqual(['Torikichi', 'Hinotori']);
    expect(groups[1]!.places.map((entry) => entry.name)).toEqual(['Sushi Nami', 'Tsukemen Roku']);
  });

  it('by save: a save without a title still has a heading', () => {
    const untitled = [save('x', '', '2026-12-25T00:00:00Z'), save('y', '   ', '2026-12-24T00:00:00Z', { title: null })];
    const groups = groupBySave([place('x', 'One'), place('y', 'Two')], untitled);
    expect(groups.map((group) => group.label)).toEqual(['Untitled save', 'Untitled save']);
  });

  it('by city: spelled as most of its places spell it, the city with the most places first, places without a city last', () => {
    const groups = groupByCity([NAMI, ROKU, TORI, HINO, SAWA, KAMO, SANDERS], SAVES);
    expect(groups.map((group) => group.label)).toEqual(['Tokyo', 'Kyoto', 'Elsewhere']);
    // Within a city the newest save comes first, then each save in its own order.
    expect(groups[0]!.places.map((entry) => entry.name)).toEqual(['Torikichi', 'Hinotori', 'Sushi Nami', 'Tsukemen Roku']);
    expect(groups[2]!.places.map((entry) => entry.name)).toEqual(['Sanders Theatre']);
    expect(groups.every((group) => group.itemId === null)).toBe(true);
  });

  it('by city: the city with the most places leads, however recently another was saved to', () => {
    const cambridge = { ...SANDERS, city: 'Cambridge' };
    const newest = [...SAVES].sort((a, b) => b.captured_at.localeCompare(a.captured_at))[0]!;
    // Sanders Theatre is in the newest save here, and Tokyo still comes first with four places.
    expect(cambridge.item_id).toBe(newest.id);
    expect(groupByCity([cambridge, NAMI, ROKU, TORI, HINO], SAVES).map((group) => group.label)).toEqual(['Tokyo', 'Cambridge']);
    // Cities with as many places as each other: the one saved to most recently first.
    expect(groupByCity([cambridge, NAMI], SAVES).map((group) => group.label)).toEqual(['Cambridge', 'Tokyo']);
  });

  it('by city: two spellings used as often as each other keep the one seen first', () => {
    expect(groupByCity([TORI, NAMI], SAVES).map((group) => group.label)).toEqual(['tokyo']);
    expect(groupByCity([NAMI, ROKU, TORI], SAVES).map((group) => group.label)).toEqual(['Tokyo']);
  });

  it('by city: the group without a city stays last even when it was saved most recently', () => {
    const groups = groupByCity([SANDERS, SAWA], SAVES);
    expect(groups.map((group) => group.label)).toEqual(['Kyoto', 'Elsewhere']);
  });

  it('by city: when no place names a city there is one list without a heading', () => {
    const groups = groupByCity([SANDERS, place('tokyo1', 'Somewhere')], SAVES);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.label).toBeNull();
    expect(groups[0]!.places.map((entry) => entry.name)).toEqual(['Sanders Theatre', 'Somewhere']);
  });
});

describe('the sheet', () => {
  it('is titled for what it lists', () => {
    expect(sheetTitle({ kind: 'area', name: 'Travel' })).toBe('Travel places');
    expect(sheetTitle({ kind: 'all' })).toBe('All places');
    expect(sheetTitle({ kind: 'near', here: HIBIYA })).toBe('Nearest first');
  });

  it('for an Area: grouped by save, numbered down the list, with what is not on the map last', () => {
    const sheet = placesSheet([SOBA, CURRY, HINO, NAMI, TORI, ROKU], SAVES, { kind: 'area', name: 'Travel' });
    expect(sheet.title).toBe('Travel places');
    expect(sheet.count).toBe('5 places');
    expect(sheet.groups.map((group) => [group.label, group.rows.map((row) => `${row.number} ${row.name}`)])).toEqual([
      ['Ebisu after dark', ['1 Torikichi', '2 Hinotori']],
      ['Six counters worth the wait in Tokyo', ['3 Sushi Nami', '4 Tsukemen Roku', '5 Curry Hatch']],
    ]);
    expect(sheet.lost.map((entry) => entry.name)).toEqual(['A standing soba stall']);
    expect(sheet.groups[1]!.rows[2]!.approximate).toBe(true);
    expect(sheet.groups[1]!.rows[0]).toMatchObject({ id: NAMI.id, item_id: 'tokyo1', city: 'Tokyo', t_seconds: 8, neighborhood: 'Yurakucho, under the tracks', km: null });
  });

  it('numbers the pins as the list does', () => {
    const sheet = placesSheet(ALL, SAVES, { kind: 'all' });
    expect(sheet.pins.map((pin) => pin.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(sheet.pins).toEqual(sheet.groups.flatMap((group) => group.rows));
    expect(new Set(sheet.pins.map((pin) => pin.id)).size).toBe(8);
  });

  it('for everything: grouped by city', () => {
    const sheet = placesSheet(ALL, SAVES, { kind: 'all' });
    expect(sheet.title).toBe('All places');
    expect(sheet.count).toBe('8 places');
    expect(sheet.groups.map((group) => group.label)).toEqual(['Tokyo', 'Kyoto', 'Elsewhere']);
    expect(sheet.groups[2]!.rows.map((row) => row.number)).toEqual([8]);
    expect(sheet.lost.map((entry) => entry.name)).toEqual(['A standing soba stall']);
  });

  it('near me: one flat list of every place, nearest first, each with its distance', () => {
    const sheet = placesSheet(ALL, SAVES, { kind: 'near', here: HIBIYA });
    expect(sheet.title).toBe('Nearest first');
    expect(sheet.count).toBe('8 places');
    expect(sheet.groups).toHaveLength(1);
    expect(sheet.groups[0]!.label).toBeNull();
    const rows = sheet.groups[0]!.rows;
    expect(rows.map((row) => row.name)).toEqual(['Sushi Nami', 'Torikichi', 'Hinotori', 'Tsukemen Roku', 'Curry Hatch', 'Ryokan Sawa', 'Kamo Inn', 'Sanders Theatre']);
    expect(rows.map((row) => row.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(distanceLabel(rows[0]!.km)).toBe('350 m');
    expect(distanceLabel(rows[3]!.km)).toBe('6.2 km');
    const far = rows.map((row) => row.km ?? -1);
    expect([...far].sort((a, b) => a - b)).toEqual(far);
    // What has no coordinates cannot be measured to; it keeps its own heading at the end.
    expect(sheet.lost.map((entry) => entry.name)).toEqual(['A standing soba stall']);
  });

  it('counts one place in the singular, and none as none', () => {
    expect(placesSheet([SANDERS], SAVES, { kind: 'all' }).count).toBe('1 place');
    expect(placesSheet([SOBA], SAVES, { kind: 'all' }).count).toBe('No places');
    expect(placesSheet([], SAVES, { kind: 'all' })).toMatchObject({ groups: [], pins: [], lost: [] });
  });

  it('lists nothing of a save it does not know', () => {
    expect(placesSheet([place('gone', 'Nowhere')], SAVES, { kind: 'all' }).pins).toEqual([]);
  });
});

describe('clusters', () => {
  const pins = placesSheet(ALL, SAVES, { kind: 'all' }).pins;
  const named = (name: string) => pins.find((pin) => pin.name === name)!;

  it('seen from far away, the places of one city are one bubble with their count', () => {
    const { singles, clusters } = clusterPins(pins, { width: 393, longitudeDelta: spanAt(5) });
    expect(singles.map((pin) => pin.name)).toEqual(['Sanders Theatre']);
    expect(clusters.map((cluster) => cluster.count)).toEqual([5, 2]);
    const tokyo = clusters[0]!;
    expect(tokyo.members.map((pin) => pin.name).sort()).toEqual(['Curry Hatch', 'Hinotori', 'Sushi Nami', 'Torikichi', 'Tsukemen Roku']);
    // The bubble sits in the middle of its places.
    expect(tokyo.lat).toBeCloseTo((35.675 + 35.691 + 35.661 + 35.6492 + 35.6432) / 5, 6);
    expect(tokyo.lng).toBeCloseTo((139.763 + 139.697 + 139.668 + 139.7155 + 139.7068) / 5, 6);
  });

  it('seen from the whole world, two cities of one country meet', () => {
    const { singles, clusters } = clusterPins(pins, { width: 393, longitudeDelta: spanAt(2) });
    expect(clusters.map((cluster) => cluster.count)).toEqual([7]);
    expect(singles.map((pin) => pin.name)).toEqual(['Sanders Theatre']);
  });

  it('closer in, places far enough apart stand alone', () => {
    const { singles, clusters } = clusterPins(pins, { width: 393, longitudeDelta: spanAt(13) });
    expect(clusters).toEqual([]);
    expect(singles).toHaveLength(pins.length);
    // Single pins keep the order and numbers of the list.
    expect(singles.map((pin) => pin.number)).toEqual(pins.map((pin) => pin.number));
  });

  it('every place is drawn exactly once', () => {
    for (const zoom of [1, 3, 5, 7, 9, 11, 13, 15, 17]) {
      const { singles, clusters } = clusterPins(pins, { width: 393, longitudeDelta: spanAt(zoom) });
      const drawn = [...singles.map((pin) => pin.id), ...clusters.flatMap((cluster) => cluster.members.map((pin) => pin.id))];
      expect(drawn.sort()).toEqual(pins.map((pin) => pin.id).sort());
      expect(clusters.every((cluster) => cluster.count === cluster.members.length && cluster.count >= 2)).toBe(true);
    }
  });

  it('is the same for the same view, and its key changes only when what is drawn changes', () => {
    const view = { width: 393, longitudeDelta: spanAt(5) };
    expect(clusterPins(pins, view)).toEqual(clusterPins(pins, view));
    expect(clustersKey(clusterPins(pins, view))).toBe(clustersKey(clusterPins(pins, { ...view, longitudeDelta: spanAt(5.1) })));
    expect(clustersKey(clusterPins(pins, view))).not.toBe(clustersKey(clusterPins(pins, { ...view, longitudeDelta: spanAt(13) })));
  });

  it('names a bubble by its places, so it keeps its name while it holds the same ones', () => {
    const far = clusterPins(pins, { width: 393, longitudeDelta: spanAt(5) }).clusters;
    const farther = clusterPins(pins, { width: 393, longitudeDelta: spanAt(4.5) }).clusters;
    expect(far[0]!.id).toBe(farther[0]!.id);
    expect(far[0]!.id).not.toBe(far[1]!.id);
    expect(far[0]!.id.startsWith('cluster:')).toBe(true);
  });

  it('the chosen place is never inside a bubble', () => {
    const { singles, clusters } = clusterPins(pins, { width: 393, longitudeDelta: spanAt(5) }, named('Torikichi').id);
    expect(singles.map((pin) => pin.name)).toContain('Torikichi');
    expect(clusters[0]!.count).toBe(4);
  });

  it('zoomed in all the way there are no bubbles, even for places at the same spot', () => {
    const twins = [
      { ...named('Sushi Nami'), id: 'a', number: 1 },
      { ...named('Sushi Nami'), id: 'b', number: 2 },
    ];
    expect(clusterPins(twins, { width: 393, longitudeDelta: spanAt(12) }).clusters).toHaveLength(1);
    expect(clusterPins(twins, { width: 393, longitudeDelta: spanAt(16) })).toEqual({ singles: twins, clusters: [] });
    expect(clusterPins(twins, { width: 393, longitudeDelta: spanAt(18) }).clusters).toEqual([]);
  });

  it('a view that makes no sense draws every place by itself', () => {
    expect(clusterPins(pins, { width: 393, longitudeDelta: 0 }).clusters).toEqual([]);
    expect(clusterPins(pins, { width: 0, longitudeDelta: 1 }).clusters).toEqual([]);
    expect(clusterPins(pins, { width: 393, longitudeDelta: Number.NaN }).singles).toHaveLength(pins.length);
    expect(clusterPins([], { width: 393, longitudeDelta: 1 })).toEqual({ singles: [], clusters: [] });
  });

  it('a tapped bubble opens: the camera goes in to where its places fit', () => {
    const tokyo = clusterPins(pins, { width: 393, longitudeDelta: spanAt(5) }).clusters[0]!;
    const camera = clusterCamera(tokyo.members, 5, SCREEN, COVER);
    expect(camera).toEqual(fitCamera(tokyo.members, SCREEN, COVER));
    expect(camera.zoom).toBeGreaterThan(10);
  });

  it('tapping a bubble always ends: places at one spot take a few taps to the closest view, then stand alone', () => {
    const twins = [
      { ...named('Sushi Nami'), id: 'a', number: 1 },
      { ...named('Sushi Nami'), id: 'b', number: 2 },
    ];
    let zoom = 3;
    let taps = 0;
    for (;;) {
      const { clusters } = clusterPins(twins, { width: 393, longitudeDelta: spanAt(zoom) });
      if (clusters.length === 0) break;
      const next = clusterCamera(clusters[0]!.members, zoom, SCREEN, COVER);
      // Every tap goes closer by a real step.
      expect(next.zoom).toBeGreaterThanOrEqual(zoom + 1);
      zoom = next.zoom;
      taps += 1;
      expect(taps).toBeLessThan(6);
    }
    expect(taps).toBeGreaterThan(0);
    expect(zoom).toBeGreaterThanOrEqual(16);
  });

  it('a bubble whose places already fit still opens a step', () => {
    const tokyo = clusterPins(pins, { width: 393, longitudeDelta: spanAt(5) }).clusters[0]!;
    const fitted = fitCamera(tokyo.members, SCREEN, COVER)!;
    const camera = clusterCamera(tokyo.members, fitted.zoom, SCREEN, COVER);
    expect(camera.zoom).toBeGreaterThanOrEqual(fitted.zoom + 1);
    expect(camera.zoom).toBeLessThanOrEqual(16.5);
  });
});

describe('the camera', () => {
  const pins = placesSheet(ALL, SAVES, { kind: 'all' }).pins;

  it('fits the places it is given, as a save’s map does', () => {
    const tokyo = pins.filter((pin) => pin.city?.trim().toLowerCase() === 'tokyo');
    expect(placesCamera(tokyo, SCREEN, COVER)).toEqual(fitCamera(tokyo, SCREEN, COVER));
  });

  it('with places around the world it opens on the part of the world that holds the most of them', () => {
    // Apple Maps on a phone shows about 88 degrees across at its farthest: Japan and Cambridge never share a screen.
    const camera = placesCamera(pins, SCREEN, COVER)!;
    const japan = pins.filter((pin) => pin.lng > 100);
    expect(japan.length).toBeGreaterThan(pins.length - japan.length);
    expect(camera).toEqual(fitCamera(japan, SCREEN, COVER));
  });

  it('with as many places on each side it opens on the first side saved', () => {
    const two = [
      { lat: 42.3759, lng: -71.1149 },
      { lat: 35.675, lng: 139.763 },
    ];
    const camera = placesCamera(two, SCREEN, COVER)!;
    const cambridge = fitCamera([two[0]!], SCREEN, COVER)!;
    expect(camera.zoom).toBe(cambridge.zoom);
    expect(camera.coordinates.latitude).toBeCloseTo(cambridge.coordinates.latitude, 6);
    expect(camera.coordinates.longitude).toBeCloseTo(cambridge.coordinates.longitude, 6);
  });

  it('places spread down the whole map are seen from as far as the map goes', () => {
    const tall = [
      { lat: 64.1, lng: -21.9 },
      { lat: -33.9, lng: 18.4 },
    ];
    const camera = placesCamera(tall, SCREEN, COVER)!;
    expect(camera.zoom).toBeCloseTo(Math.log2(360 / 88), 5);
    expect(camera.coordinates.longitude).toBeCloseTo((-21.9 + 18.4) / 2, 3);
  });

  it('fits places on both sides of the date line the short way round', () => {
    const fiji = [
      { lat: -17.7, lng: 178.8 },
      { lat: -16.9, lng: -179.9 },
    ];
    const camera = placesCamera(fiji, SCREEN, { top: 0, bottom: 0 })!;
    expect(camera.coordinates.longitude).toBeCloseTo(179.45, 2);
    expect(camera.zoom).toBeGreaterThan(6);
    // The middle is written as a longitude the map knows, on either side of the line.
    const samoa = placesCamera([{ lat: -13.8, lng: -171.8 }, { lat: -17.7, lng: 178.8 }], SCREEN, { top: 0, bottom: 0 })!;
    expect(samoa.coordinates.longitude).toBeCloseTo(-176.5, 2);
  });

  it('has nothing to show without places', () => {
    expect(placesCamera([], SCREEN, COVER)).toBeNull();
  });

  it('near me: centred on the person, close enough to walk, wide enough for the nearest places', () => {
    const camera = nearCamera(HIBIYA, pins, SCREEN, { top: 0, bottom: 0 });
    expect(camera.coordinates.latitude).toBeCloseTo(HIBIYA.lat, 6);
    expect(camera.coordinates.longitude).toBeCloseTo(HIBIYA.lng, 6);
    expect(camera.zoom).toBeGreaterThanOrEqual(11);
    expect(camera.zoom).toBeLessThanOrEqual(15);
    // The three nearest are in view: within half the width the camera shows.
    const halfWidthKm = (spanAt(camera.zoom) / 2) * 111.32 * Math.cos((HIBIYA.lat * Math.PI) / 180);
    for (const name of ['Sushi Nami', 'Torikichi', 'Hinotori']) {
      const pin = pins.find((entry) => entry.name === name)!;
      expect(Math.abs(pin.lng - HIBIYA.lng) * 111.32 * Math.cos((HIBIYA.lat * Math.PI) / 180)).toBeLessThan(halfWidthKm);
    }
  });

  it('near me: with the sheet over the lower part, the person sits in what is left', () => {
    const free = nearCamera(HIBIYA, pins, SCREEN, { top: 0, bottom: 0 });
    const covered = nearCamera(HIBIYA, pins, SCREEN, COVER);
    expect(covered.zoom).toBeLessThanOrEqual(free.zoom);
    expect(covered.coordinates.latitude).toBeLessThan(HIBIYA.lat);
    expect(covered.coordinates.longitude).toBeCloseTo(HIBIYA.lng, 6);
  });

  it('near me: far from every saved place it still shows the neighbourhood the person is in', () => {
    const lisbon = { lat: 38.72, lng: -9.14 };
    expect(nearCamera(lisbon, pins, SCREEN, { top: 0, bottom: 0 })).toEqual({ coordinates: { latitude: 38.72, longitude: -9.14 }, zoom: 12 });
    expect(nearCamera(lisbon, [], SCREEN, { top: 0, bottom: 0 })).toEqual({ coordinates: { latitude: 38.72, longitude: -9.14 }, zoom: 12 });
  });

  it('near me: standing on a place it does not go closer than a few streets', () => {
    const here = { lat: 35.675, lng: 139.763 };
    const nami = pins.filter((pin) => pin.name === 'Sushi Nami');
    expect(nearCamera(here, nami, SCREEN, { top: 0, bottom: 0 }).zoom).toBe(15);
    // A few metres from it is the same.
    expect(nearCamera({ lat: 35.6751, lng: 139.7631 }, nami, SCREEN, { top: 0, bottom: 0 }).zoom).toBe(15);
  });

  it('zooms out in steps, and ends on the view that fits everything', () => {
    const fit = { coordinates: { latitude: 36, longitude: 138 }, zoom: 5 };
    const close = { coordinates: { latitude: 35.675, longitude: 139.763 }, zoom: 14 };
    expect(canZoomOut(14, fit)).toBe(true);
    const first = zoomOutCamera(close, fit)!;
    expect(first).toEqual({ coordinates: close.coordinates, zoom: 11 });
    const second = zoomOutCamera(first, fit)!;
    expect(second).toEqual({ coordinates: close.coordinates, zoom: 8 });
    // Within a step of the whole picture it goes there.
    expect(zoomOutCamera(second, fit)).toEqual(fit);
    expect(canZoomOut(5, fit)).toBe(false);
    expect(canZoomOut(5.2, fit)).toBe(false);
    expect(zoomOutCamera(fit, fit)).toBeNull();
    expect(zoomOutCamera({ ...fit, zoom: 3 }, fit)).toBeNull();
  });

  it('cannot zoom out when there is nothing to fit', () => {
    expect(canZoomOut(14, null)).toBe(false);
    expect(zoomOutCamera({ coordinates: { latitude: 0, longitude: 0 }, zoom: 14 }, null)).toBeNull();
  });
});

describe('live changes', () => {
  const row = { id: 'p1', item_id: 'tokyo1', ord: 2, name: 'Kissa Lune', neighborhood: 'Jimbocho', address: null, note: null, lat: null, lng: null, geocode_status: 'pending', t_seconds: 35, city: 'Tokyo', user_id: 'u1', created_at: '2026-12-29T00:00:00Z' };

  it('reads a row from the feed, keeping only what the maps show', () => {
    expect(toSavedPlace(row)).toEqual({ id: 'p1', item_id: 'tokyo1', ord: 2, name: 'Kissa Lune', neighborhood: 'Jimbocho', address: null, note: null, lat: null, lng: null, geocode_status: 'pending', t_seconds: 35, city: 'Tokyo', merge_id: 'p1', user_edited: false });
    expect(toSavedPlace({ id: 'p1', name: 'No save' })).toBeNull();
    expect(toSavedPlace({ ...row, lat: '35.6', geocode_status: 7, city: '' })).toMatchObject({ lat: null, geocode_status: 'pending', city: null });
  });

  it('adds a new place, and hearing of it twice adds it once', () => {
    const once = applyPlaceChange([NAMI], { eventType: 'INSERT', new: row, old: {} });
    expect(once.map((entry) => entry.id)).toEqual([NAMI.id, 'p1']);
    expect(applyPlaceChange(once, { eventType: 'INSERT', new: row, old: {} })).toEqual(once);
  });

  it('a place that was found moves onto the map', () => {
    const before = applyPlaceChange([], { eventType: 'INSERT', new: row, old: {} });
    const after = applyPlaceChange(before, { eventType: 'UPDATE', new: { ...row, lat: 35.696, lng: 139.758, geocode_status: 'found' }, old: { id: 'p1' } });
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ lat: 35.696, lng: 139.758, geocode_status: 'found' });
    expect(placesSheet(before, SAVES, { kind: 'all' }).pins).toHaveLength(0);
    expect(placesSheet(after, SAVES, { kind: 'all' }).pins).toHaveLength(1);
  });

  it('a removed place goes, and a change that says nothing leaves the list as it is', () => {
    const list = [NAMI, ROKU];
    expect(applyPlaceChange(list, { eventType: 'DELETE', new: {}, old: { id: ROKU.id } })).toEqual([NAMI]);
    expect(applyPlaceChange(list, { eventType: 'DELETE', new: {}, old: { id: 'unknown' } })).toBe(list);
    expect(applyPlaceChange(list, { eventType: 'UPDATE', new: { id: 'broken' }, old: {} })).toBe(list);
  });
});

describe('places still to be found', () => {
  it('names each save with a place waiting, once, in the order they come', () => {
    const waiting = (item_id: string, name: string) => place(item_id, name, { lat: null, lng: null, geocode_status: 'pending' });
    expect(pendingItemIds([NAMI, waiting('tokyo3', 'A'), SOBA, waiting('ryokan', 'B'), waiting('tokyo3', 'C')])).toEqual(['tokyo3', 'ryokan']);
    expect(pendingItemIds([NAMI, SOBA])).toEqual([]);
  });
});
