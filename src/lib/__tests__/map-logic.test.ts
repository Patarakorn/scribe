import { describe, expect, it } from 'vitest';

import {
  approximateNote,
  cameraAt,
  countLabel,
  dragIsTheLists,
  findInMapsUrl,
  fitCamera,
  MAP_HEADLINE,
  saveMapCoverTop,
  focusCamera,
  isOnMap,
  lostPlaces,
  nearestSnap,
  pinsOf,
  placeMapsUrl,
  placeTimeLabel,
  areaQueries,
  findArea,
  nearestTo,
  sameName,
  searchQueries,
  sheetSnaps,
  type MapPlace,
  withinReach,
} from '@/lib/map-logic';

const place = (ord: number, name: string, over: Partial<MapPlace> = {}): MapPlace => ({
  id: `p${ord}`,
  ord,
  name,
  neighborhood: null,
  address: null,
  note: null,
  lat: 35.67 + ord * 0.01,
  lng: 139.7 + ord * 0.01,
  geocode_status: 'found',
  t_seconds: null,
  ...over,
});

const TOKYO: MapPlace[] = [
  place(0, 'Sushi Nami', { neighborhood: 'Yurakucho, under the tracks', note: 'It is cash only.', lat: 35.6749, lng: 139.7628, t_seconds: 8 }),
  place(1, 'Tsukemen Roku', { neighborhood: 'Shinjuku, west exit', lat: 35.6909, lng: 139.6995, t_seconds: 14 }),
  place(2, 'Yakitori Sumi', { neighborhood: 'Ebisu', lat: 35.6467, lng: 139.7101, geocode_status: 'approximate', t_seconds: 19 }),
  place(3, 'Curry Hatch', { neighborhood: 'Shimokitazawa', lat: 35.6614, lng: 139.668, t_seconds: 23 }),
  place(4, 'Kissa Lune', { neighborhood: 'Jimbocho', lat: 35.6959, lng: 139.7577, t_seconds: 27 }),
  place(5, 'Onigiri Tomo', { neighborhood: 'Asakusa', lat: 35.7148, lng: 139.7967, t_seconds: 31 }),
];

describe('the pins of a save', () => {
  it('numbers the places that are on the map, in the order the save names them', () => {
    const pins = pinsOf([...TOKYO].reverse());
    expect(pins.map((pin) => [pin.number, pin.name])).toEqual([
      [1, 'Sushi Nami'],
      [2, 'Tsukemen Roku'],
      [3, 'Yakitori Sumi'],
      [4, 'Curry Hatch'],
      [5, 'Kissa Lune'],
      [6, 'Onigiri Tomo'],
    ]);
    expect(pins[0]).toMatchObject({ id: 'p0', lat: 35.6749, lng: 139.7628, approximate: false, t_seconds: 8, note: 'It is cash only.' });
  });

  it('draws a place known only by its neighbourhood as approximate', () => {
    expect(pinsOf(TOKYO).filter((pin) => pin.approximate).map((pin) => pin.name)).toEqual(['Yakitori Sumi']);
  });

  it('leaves out places that could not be found, and counts only the ones on the map', () => {
    const places = [TOKYO[0], place(1, 'Somewhere', { lat: null, lng: null, geocode_status: 'not_found' }), place(2, 'Still looking', { lat: null, lng: null, geocode_status: 'pending' }), TOKYO[3]];
    expect(pinsOf(places).map((pin) => [pin.number, pin.name])).toEqual([
      [1, 'Sushi Nami'],
      [2, 'Curry Hatch'],
    ]);
    expect(lostPlaces(places).map((entry) => entry.name)).toEqual(['Somewhere', 'Still looking']);
    expect(lostPlaces(TOKYO)).toEqual([]);
  });

  it('says of one place whether it has a pin', () => {
    expect(isOnMap(TOKYO[0])).toBe(true);
    expect(isOnMap(place(1, 'Approximate', { geocode_status: 'approximate' }))).toBe(true);
    expect(isOnMap(place(2, 'Still looking', { lat: null, lng: null, geocode_status: 'pending' }))).toBe(false);
    // Coordinates left over from an earlier look do not count once the place is marked as not found.
    expect(isOnMap(place(3, 'Lost again', { geocode_status: 'not_found' }))).toBe(false);
  });

  it('says how many places there are', () => {
    expect(countLabel(6)).toBe('6 places');
    expect(countLabel(1)).toBe('1 place');
    expect(countLabel(0)).toBe('No places');
  });
});

describe('fitting the pins on the screen', () => {
  const screen = { width: 393, height: 852 };
  // The glass bar covers the top and the Places sheet the bottom.
  const cover = { top: 116, bottom: 330 };

  it('has nothing to show without pins', () => {
    expect(fitCamera([], screen, cover)).toBeNull();
  });

  it('looks at one pin from close by', () => {
    const camera = fitCamera(pinsOf([TOKYO[0]]), screen, cover)!;
    expect(camera.zoom).toBe(15);
    expect(camera.coordinates.longitude).toBeCloseTo(139.7628, 4);
  });

  it('shows every pin inside the part of the map that is not covered', () => {
    const pins = pinsOf(TOKYO);
    const camera = fitCamera(pins, screen, cover)!;
    // What the map draws for this camera: `span` degrees of longitude across its width.
    const span = 360 / 2 ** camera.zoom;
    const perDegreeLng = screen.width / span;
    const perDegreeLat = perDegreeLng / Math.cos((camera.coordinates.latitude * Math.PI) / 180);
    for (const pin of pins) {
      const x = screen.width / 2 + (pin.lng - camera.coordinates.longitude) * perDegreeLng;
      const y = screen.height / 2 - (pin.lat - camera.coordinates.latitude) * perDegreeLat;
      expect(x).toBeGreaterThan(20);
      expect(x).toBeLessThan(screen.width - 20);
      expect(y).toBeGreaterThan(cover.top + 20);
      expect(y).toBeLessThan(screen.height - cover.bottom - 20);
    }
    // And no further out than it needs to be: the pins use a good part of the room.
    const xs = pins.map((pin) => (pin.lng - camera.coordinates.longitude) * perDegreeLng);
    const ys = pins.map((pin) => (pin.lat - camera.coordinates.latitude) * perDegreeLat);
    const used = Math.max((Math.max(...xs) - Math.min(...xs)) / screen.width, (Math.max(...ys) - Math.min(...ys)) / (screen.height - cover.top - cover.bottom));
    expect(used).toBeGreaterThan(0.5);
  });

  it('puts a chosen pin in the middle of what is left above its card', () => {
    const pin = pinsOf(TOKYO)[2];
    const camera = focusCamera(pin, 13, screen, { top: 116, bottom: 300 });
    expect(camera.zoom).toBe(14);
    expect(camera.coordinates.longitude).toBe(pin.lng);
    // The uncovered part sits above the middle of the screen, so the camera looks a little south of the pin.
    expect(camera.coordinates.latitude).toBeLessThan(pin.lat);
    expect(focusCamera(pin, 16.2, screen, { top: 116, bottom: 300 }).zoom).toBe(16.2);
  });

  it('puts any point in the middle of what is not covered, at the zoom asked for', () => {
    const at = { lat: 35.6722, lng: 139.7612 };
    expect(cameraAt(at, 12, screen, { top: 0, bottom: 0 })).toEqual({ coordinates: { latitude: 35.6722, longitude: 139.7612 }, zoom: 12 });
    const covered = cameraAt(at, 12, screen, { top: 116, bottom: 330 });
    expect(covered.zoom).toBe(12);
    expect(covered.coordinates.longitude).toBe(at.lng);
    expect(covered.coordinates.latitude).toBeLessThan(at.lat);
    // The same shift a chosen pin gets at that zoom.
    expect(cameraAt(at, 14, screen, { top: 116, bottom: 300 })).toEqual(focusCamera(at, 14, screen, { top: 116, bottom: 300 }));
  });
});

describe('the Places sheet', () => {
  it('rests at three heights', () => {
    expect(sheetSnaps(852, 59)).toEqual([170, 330, 742]);
    // On a short phone the full height still stops under the bar.
    expect(sheetSnaps(667, 20)[2]).toBe(596);
  });

  it('settles at the height nearest to where a drag would carry it', () => {
    const snaps = sheetSnaps(852, 59);
    expect(nearestSnap(snaps, 340, 0)).toBe(330);
    expect(nearestSnap(snaps, 520, 0)).toBe(330);
    expect(nearestSnap(snaps, 560, 0)).toBe(742);
    // A flick up from the middle carries it to the top; a flick down, to the bottom.
    expect(nearestSnap(snaps, 360, 1400)).toBe(742);
    expect(nearestSnap(snaps, 320, -1400)).toBe(170);
    expect(nearestSnap(snaps, 100, 0)).toBe(170);
  });

  it('gives a drag to the list only at full height, in a scrolled list, below the header', () => {
    const header = 58;
    // Full height, the list scrolled, the finger on a row: the list scrolls.
    expect(dragIsTheLists({ atFull: true, listOffset: 240, touchY: 300, headerHeight: header })).toBe(true);
    // The same drag begun on the header moves the sheet, however far the list has scrolled.
    expect(dragIsTheLists({ atFull: true, listOffset: 240, touchY: 30, headerHeight: header })).toBe(false);
    // A list at its top hands a drag down to the sheet.
    expect(dragIsTheLists({ atFull: true, listOffset: 0, touchY: 300, headerHeight: header })).toBe(false);
    // Lower, the list does not scroll at all.
    expect(dragIsTheLists({ atFull: false, listOffset: 240, touchY: 300, headerHeight: header })).toBe(false);
  });
});

describe('a place on its card', () => {
  it('says when in the video it is named', () => {
    expect(placeTimeLabel(14, 'reel')).toBe('0:14 in the reel');
    expect(placeTimeLabel(134, 'video')).toBe('2:14 in the video');
    expect(placeTimeLabel(null, 'reel')).toBeNull();
    expect(placeTimeLabel(8, 'screenshot')).toBeNull();
  });

  it('explains an approximate pin', () => {
    expect(approximateNote('reel')).toBe('Approximate location. The reel only names the neighborhood.');
    expect(approximateNote('video')).toBe('Approximate location. The video only names the neighborhood.');
    expect(approximateNote('screenshot')).toBe('Approximate location. The save only names the neighborhood.');
  });

  it('opens in Maps at its pin, and searches Maps when it has none', () => {
    expect(placeMapsUrl({ name: 'Sushi Nami', lat: 35.6749, lng: 139.7628 })).toBe('https://maps.apple.com/?q=Sushi%20Nami&ll=35.6749,139.7628');
    expect(findInMapsUrl({ name: 'Kissa Lune', neighborhood: 'Jimbocho', address: null })).toBe('https://maps.apple.com/?q=Kissa%20Lune%2C%20Jimbocho');
    expect(findInMapsUrl({ name: 'Kissa Lune', neighborhood: 'Jimbocho', address: '1-2 Kanda, Tokyo' })).toBe('https://maps.apple.com/?q=Kissa%20Lune%2C%201-2%20Kanda%2C%20Tokyo');
  });
});

describe('finding a place', () => {
  it('asks for the place by name first, then for its neighbourhood alone', () => {
    expect(searchQueries({ name: 'Sushi Nami', neighborhood: 'Yurakucho, under the tracks', address: null })).toEqual({ exact: 'Sushi Nami, Yurakucho', area: 'Yurakucho' });
    expect(searchQueries({ name: 'Sanders Theatre', neighborhood: null, address: '45 Quincy St, Cambridge' })).toEqual({ exact: '45 Quincy St, Cambridge', area: null });
    expect(searchQueries({ name: 'Curry Hatch', neighborhood: null, address: null })).toEqual({ exact: 'Curry Hatch', area: null });
  });

  it('accepts a result only when it is the place that was asked for', () => {
    expect(sameName('Sushi Nami', 'Sushi Nami Yurakucho')).toBe(true);
    expect(sameName('Kissa Lune', 'KISSA LUNE（喫茶ルネ）')).toBe(true);
    expect(sameName('Café Lumière', 'Cafe Lumiere')).toBe(true);
    expect(sameName('Sushi Nami', 'Sushi Zanmai Yurakucho')).toBe(false);
    expect(sameName('Sushi Nami', 'Yurakucho Station')).toBe(false);
    expect(sameName('', 'Anything')).toBe(false);
  });

  it('takes the answer nearest the save’s other places, not the first one Maps gives', () => {
    // "Shimokitazawa" came back first as a place of that name in Fukushima; the Tokyo one was second.
    const fukushima = { name: 'Shimokitazawa', latitude: 37.8576, longitude: 140.5552 };
    const tokyo = { name: 'Shimokitazawa', latitude: 35.6617, longitude: 139.6681 };
    const others = { latitude: 35.671, longitude: 139.726 };
    expect(nearestTo([fukushima, tokyo], others)).toBe(tokyo);
    expect(nearestTo([tokyo, fukushima], others)).toBe(tokyo);
    // Nothing to go by yet (the save's first place): Maps' own order stands.
    expect(nearestTo([fukushima, tokyo], null)).toBe(fukushima);
    expect(nearestTo([], others)).toBeNull();
  });

  it('asks for a neighbourhood in the region of the save’s other places, then by its station, then alone', () => {
    expect(areaQueries('Jimbocho', 'Tokyo', true)).toEqual([
      { query: 'Jimbocho, Tokyo', kind: 'area', nearOnly: true },
      { query: 'Jimbocho station', kind: 'place', nearOnly: true },
      { query: 'Jimbocho', kind: 'area', nearOnly: false },
    ]);
    // No region is known: the station near the others, then the name alone.
    expect(areaQueries('Shinjuku', null, true).map((ask) => ask.query)).toEqual(['Shinjuku station', 'Shinjuku']);
    // The save's first place has nothing to go by.
    expect(areaQueries('Yurakucho', 'Tokyo', false)).toEqual([{ query: 'Yurakucho', kind: 'area', nearOnly: false }]);
    // A neighbourhood written with its region, or that is the region, is not given it twice.
    expect(areaQueries('Tokyo', 'Tokyo', true).map((ask) => ask.query)).toEqual(['Tokyo station', 'Tokyo']);
    expect(areaQueries('Shibuya Tokyo', 'tokyo', true).map((ask) => ask.query)).toEqual(['Shibuya Tokyo station', 'Shibuya Tokyo']);
  });

  it('knows when an answer is in reach of the save’s other places', () => {
    const others = { latitude: 35.68, longitude: 139.73, span: 60 };
    expect(withinReach({ latitude: 35.6617, longitude: 139.6681 }, others)).toBe(true);
    expect(withinReach({ latitude: 37.8576, longitude: 140.5552 }, others)).toBe(false);
    expect(withinReach({ latitude: 34.669, longitude: 135.504 }, others)).toBe(false);
    expect(withinReach({ latitude: 37.8576, longitude: 140.5552 }, null)).toBe(true);
  });

  // What Apple Maps answered on 28 Dec 2026, asked from the middle of Tokyo.
  const MAPS: Record<string, { name: string; latitude: number; longitude: number }[]> = {
    'area:Shimokitazawa': [{ name: 'Danzaki Shimokitazawa', latitude: 37.858, longitude: 140.555 }],
    'area:Shimokitazawa, Tokyo': [],
    'place:Shimokitazawa station': [
      { name: 'Shimo-Kitazawa Station', latitude: 35.661, longitude: 139.668 },
      { name: 'Shimokitazawa Station West Exit', latitude: 35.662, longitude: 139.666 },
    ],
    'area:Jimbocho': [{ name: 'Jimbocho', latitude: 35.762, longitude: 140.05 }],
    'area:Jimbocho, Tokyo': [{ name: 'Kanda Jimbocho', latitude: 35.697, longitude: 139.757 }],
    'area:Dotonbori': [{ name: 'Dotombori', latitude: 34.669, longitude: 135.504 }],
    'area:Yurakucho': [{ name: 'Yurakucho', latitude: 35.674, longitude: 139.761 }],
  };
  const maps = async (query: string, kind: 'place' | 'area') => MAPS[`${kind}:${query}`] ?? [];

  it('finds a neighbourhood by the save’s other places, not a namesake in another city', async () => {
    const tokyo = { latitude: 35.68, longitude: 139.73, span: 60, region: 'Tokyo' };
    // Maps has a Jimbocho in Chiba too, and gives that one for the name alone.
    expect(await findArea('Jimbocho', tokyo, maps)).toMatchObject({ latitude: 35.697, longitude: 139.757 });
    // "Shimokitazawa, Tokyo" finds nothing and the name alone is a shop in Fukushima: its station is in Tokyo.
    expect(await findArea('Shimokitazawa', tokyo, maps)).toMatchObject({ latitude: 35.661, longitude: 139.668 });
    // A save that goes to another city: nothing by the others, so the name alone stands.
    expect(await findArea('Dotonbori', tokyo, maps)).toMatchObject({ latitude: 34.669 });
    // The first place of a save.
    expect(await findArea('Yurakucho', null, maps)).toMatchObject({ latitude: 35.674 });
    expect(await findArea('Nowhere', tokyo, maps)).toBeNull();
  });

  it('asks Maps no more than it has to', async () => {
    const asked: string[] = [];
    const counting = async (query: string, kind: 'place' | 'area') => {
      asked.push(`${kind}:${query}`);
      return maps(query, kind);
    };
    await findArea('Jimbocho', { latitude: 35.68, longitude: 139.73, span: 60, region: 'Tokyo' }, counting);
    expect(asked).toEqual(['area:Jimbocho, Tokyo']);
  });
});

describe('a save’s map under its headline chip (M12)', () => {
  const screen = { width: 393, height: 852 };
  /** A native marker is drawn above its spot, about this tall. */
  const MARKER = 44;
  const chipBottom = MAP_HEADLINE.top + MAP_HEADLINE.padding * 2 + MAP_HEADLINE.lineHeight * MAP_HEADLINE.lines;

  it('counts the chip as covered, at its tallest', () => {
    expect(saveMapCoverTop(true)).toBeGreaterThanOrEqual(chipBottom);
  });

  it('counts only the bar when the save has no headline to show', () => {
    expect(saveMapCoverTop(false)).toBe(116);
  });

  it('so the pin nearest the top is drawn clear of the chip', () => {
    const pins = pinsOf(TOKYO);
    const cover = { top: saveMapCoverTop(true), bottom: 330 };
    const camera = fitCamera(pins, screen, cover)!;
    const perDegreeLat = screen.width / (360 / 2 ** camera.zoom) / Math.cos((camera.coordinates.latitude * Math.PI) / 180);
    const top = Math.min(...pins.map((pin) => screen.height / 2 - (pin.lat - camera.coordinates.latitude) * perDegreeLat));
    expect(top - MARKER).toBeGreaterThanOrEqual(chipBottom);
  });
});
