// M11: one pin per real place. Rows that share a merge_id are one place on the maps, a place can
// be removed, renamed and moved, and a row the person removed is gone from every list.
import { describe, expect, it } from 'vitest';

import { cleanPlaceName, editPlaces, hitLine, movePatch, moveLabel, PLACE_NAME_MAX, reminderRenames, removePatch, renamePatch, restorePatch, savesHolding, searchAround, searchWords } from '@/lib/place-edit-logic';
import { applyPlaceChange, areaFilters, mergeKey, placesInArea, placesSheet, realPlaces, savesInArea, toSavedPlace, type PlaceSave, type SavedPlace } from '@/lib/places-logic';
import { placeReminder, type SaveDetail } from '@/lib/save-logic';

const place = (id: string, item_id: string, name: string, over: Partial<SavedPlace> = {}): SavedPlace => ({
  id,
  item_id,
  ord: 0,
  name,
  neighborhood: 'Thonglor',
  address: null,
  note: null,
  lat: 13.7301,
  lng: 100.5812,
  geocode_status: 'found',
  t_seconds: null,
  city: 'Bangkok',
  merge_id: id,
  user_edited: false,
  ...over,
});
const save = (id: string, title: string, captured_at: string, over: Partial<PlaceSave> = {}): PlaceSave => ({ id, title, type: 'screenshot', captured_at, hidden_in_areas: false, ...over });

const SAVES = [save('first', 'A steakhouse in Thonglor', '2026-12-20T10:00:00Z'), save('second', 'Back at Ember & Oak', '2026-12-27T10:00:00Z'), save('reel', 'Six counters in Tokyo', '2026-12-25T10:00:00Z', { type: 'reel' })];
const STEAK_1 = place('s1', 'first', 'Ember & Oak Steakhouse', { merge_id: 'steak', note: 'Dry-aged ribeye.' });
const STEAK_2 = place('s2', 'second', 'Ember and Oak', { merge_id: 'steak', lat: null, lng: null, geocode_status: 'pending', note: 'Still the best.' });
const NAMI = place('n1', 'reel', 'Sushi Nami', { neighborhood: 'Yurakucho', city: 'Tokyo', lat: 35.675, lng: 139.763, t_seconds: 8 });
const ALL = [STEAK_1, STEAK_2, NAMI];
const LINKS = [
  { item_id: 'first', area_id: 'food' },
  { item_id: 'second', area_id: 'fun' },
  { item_id: 'reel', area_id: 'travel' },
];
const AREAS = [
  { id: 'food', name: 'Food', sort: 0, created_at: '2026-01-01T00:00:00Z' },
  { id: 'fun', name: 'Fun', sort: 1, created_at: '2026-01-01T00:00:00Z' },
  { id: 'travel', name: 'Travel', sort: 2, created_at: '2026-01-01T00:00:00Z' },
];

describe('rows of one real place', () => {
  it('are known by their merge_id, and a row without one is its own place', () => {
    expect(mergeKey(STEAK_2)).toBe('steak');
    expect(mergeKey({ id: 'x', merge_id: null })).toBe('x');
    expect(mergeKey({ id: 'x' })).toBe('x');
  });

  it('become one place that names every save it came from, newest first', () => {
    const real = realPlaces(ALL, SAVES);
    expect(real).toHaveLength(2);
    const steak = real.find((entry) => mergeKey(entry) === 'steak')!;
    expect(steak.item_ids).toEqual(['second', 'first']);
    expect(steak.item_id).toBe('second');
    expect(real.find((entry) => entry.id === 'n1')).toMatchObject({ item_ids: ['reel'], item_id: 'reel', t_seconds: 8 });
  });

  it('are where the row that was found is, under the name of that row', () => {
    const steak = realPlaces(ALL, SAVES).find((entry) => mergeKey(entry) === 'steak')!;
    expect(steak).toMatchObject({ name: 'Ember & Oak Steakhouse', lat: 13.7301, lng: 100.5812, geocode_status: 'found', note: 'Dry-aged ribeye.' });
  });

  it('take the name and the position the person gave over what was found', () => {
    const renamed = { ...STEAK_2, name: 'The steak place', user_edited: true, lat: 13.74, lng: 100.59, geocode_status: 'found' };
    const [steak] = realPlaces([STEAK_1, renamed], SAVES);
    expect(steak).toMatchObject({ name: 'The steak place', lat: 13.74, lng: 100.59 });
  });

  it('prefer a row that was found to one placed by its neighbourhood', () => {
    const rough = { ...STEAK_2, lat: 13.72, lng: 100.57, geocode_status: 'approximate' };
    expect(realPlaces([rough, STEAK_1], SAVES)[0]).toMatchObject({ lat: 13.7301, geocode_status: 'found' });
  });

  it('keep the same id while the same rows make it up, whichever is found first', () => {
    const before = realPlaces([{ ...STEAK_1, lat: null, lng: null, geocode_status: 'pending' }, STEAK_2], SAVES)[0]!;
    const after = realPlaces([STEAK_1, STEAK_2], SAVES)[0]!;
    expect(before.id).toBe(after.id);
  });

  it('can be listed under a save of the Area being shown', () => {
    const steak = realPlaces(ALL, SAVES, new Set(['first'])).find((entry) => mergeKey(entry) === 'steak')!;
    expect(steak.item_id).toBe('first');
    expect(steak.item_ids).toEqual(['second', 'first']);
  });

  it('give the same answer when asked twice', () => {
    const once = realPlaces(ALL, SAVES);
    expect(realPlaces(once, SAVES)).toEqual(once);
  });

  it('leave places that are their own alone', () => {
    expect(realPlaces([NAMI], SAVES)).toEqual([{ ...NAMI, item_ids: ['reel'] }]);
  });
});

describe('the maps with a merged place', () => {
  it('show one pin and one row for it, and count it once', () => {
    const sheet = placesSheet(ALL, SAVES, { kind: 'all' });
    expect(sheet.count).toBe('2 places');
    expect(sheet.pins.map((pin) => pin.name).sort()).toEqual(['Ember & Oak Steakhouse', 'Sushi Nami']);
    const steak = sheet.pins.find((pin) => pin.merge_id === 'steak')!;
    expect(steak.item_ids).toEqual(['second', 'first']);
    expect(sheet.lost).toEqual([]);
  });

  it('do not list the waiting row of a place that is on the map as “not on the map yet”', () => {
    expect(placesSheet([STEAK_1, STEAK_2], SAVES, { kind: 'all' }).lost).toEqual([]);
  });

  it('list it as not on the map while none of its rows was found, once', () => {
    const waiting = { lat: null, lng: null, geocode_status: 'pending' };
    const sheet = placesSheet([{ ...STEAK_1, ...waiting }, STEAK_2], SAVES, { kind: 'all' });
    expect(sheet.pins).toEqual([]);
    expect(sheet.lost).toHaveLength(1);
  });

  it('put it in every Area any of its saves is in, with all its saves', () => {
    for (const area of ['food', 'fun']) {
      const rows = placesInArea(ALL, LINKS, area);
      expect(rows.map((entry) => entry.id).sort()).toEqual(['s1', 's2']);
      const sheet = placesSheet(rows, SAVES, { kind: 'area', name: area, saveIds: savesInArea(LINKS, area) });
      expect(sheet.count).toBe('1 place');
      expect(sheet.pins[0]!.item_ids).toEqual(['second', 'first']);
    }
    expect(placesInArea(ALL, LINKS, 'travel').map((entry) => entry.id)).toEqual(['n1']);
  });

  it('list it under the save that is in the Area shown', () => {
    const food = placesSheet(placesInArea(ALL, LINKS, 'food'), SAVES, { kind: 'area', name: 'Food', saveIds: savesInArea(LINKS, 'food') });
    expect(food.groups.map((group) => [group.label, group.itemId])).toEqual([['A steakhouse in Thonglor', 'first']]);
    const fun = placesSheet(placesInArea(ALL, LINKS, 'fun'), SAVES, { kind: 'area', name: 'Fun', saveIds: savesInArea(LINKS, 'fun') });
    expect(fun.groups.map((group) => group.itemId)).toEqual(['second']);
  });

  it('offer a chip for every Area it is in', () => {
    expect(areaFilters(AREAS, LINKS, [STEAK_1, STEAK_2]).map((area) => area.id)).toEqual(['food', 'fun']);
  });

  it('drop a save that is gone from its saves, and the place with its last save', () => {
    const sheet = placesSheet(ALL, [SAVES[0]!, SAVES[2]!], { kind: 'all' });
    expect(sheet.pins.find((pin) => pin.merge_id === 'steak')!.item_ids).toEqual(['first']);
    expect(placesSheet(ALL, [SAVES[2]!], { kind: 'all' }).pins.map((pin) => pin.name)).toEqual(['Sushi Nami']);
  });
});

describe('a place’s name', () => {
  it('is tidied before it is kept', () => {
    expect(cleanPlaceName('  The   steak\nplace ')).toBe('The steak place');
    expect(cleanPlaceName('   ')).toBeNull();
    expect(cleanPlaceName('x'.repeat(PLACE_NAME_MAX + 30))).toHaveLength(PLACE_NAME_MAX);
  });
});

describe('what an edit writes', () => {
  it('removing sets the moment, and Undo clears it', () => {
    expect(removePatch('2026-12-29T10:00:00.000Z')).toEqual({ removed_at: '2026-12-29T10:00:00.000Z' });
    expect(restorePatch()).toEqual({ removed_at: null });
  });

  it('renaming keeps the name and marks the place as the person’s', () => {
    expect(renamePatch(' The steak place ')).toEqual({ name: 'The steak place', user_edited: true });
    expect(renamePatch('  ')).toBeNull();
  });

  it('moving puts the pin there, as found, and marks the place as the person’s', () => {
    expect(movePatch({ lat: 13.74, lng: 100.59 })).toEqual({ lat: 13.74, lng: 100.59, geocode_status: 'found', user_edited: true });
    expect(movePatch({ lat: 91, lng: 0 })).toBeNull();
    expect(movePatch({ lat: Number.NaN, lng: 0 })).toBeNull();
    expect(movePatch({ lat: 0, lng: 181 })).toBeNull();
  });
});

describe('looking for where a pin belongs', () => {
  it('says "Move pin" for a place on the map and "Place on map" for one that is not', () => {
    expect(moveLabel({ lat: 13.73, lng: 100.58 })).toBe('Move pin');
    expect(moveLabel({ lat: null, lng: null })).toBe('Place on map');
  });

  it('starts from the name and the neighbourhood, and looks around the pin when there is one', () => {
    expect(searchWords({ name: 'Ember & Oak', neighborhood: 'Thonglor' })).toBe('Ember & Oak, Thonglor');
    expect(searchWords({ name: 'Ember & Oak', neighborhood: null })).toBe('Ember & Oak');
    expect(searchAround({ lat: 13.73, lng: 100.58 })).toEqual({ latitude: 13.73, longitude: 100.58, span: 60 });
    expect(searchAround({ lat: null, lng: null })).toBeNull();
  });

  it('says how far an answer is from the pin, when there is a pin', () => {
    expect(hitLine({ latitude: 13.7391, longitude: 100.58 }, { lat: 13.73, lng: 100.58 })).toBe('1.0 km from the pin');
    expect(hitLine({ latitude: 13.73, longitude: 100.58 }, { lat: 13.73, lng: 100.58 })).toBe('Where the pin is now');
    expect(hitLine({ latitude: 13.73, longitude: 100.58 }, { lat: null, lng: null })).toBeNull();
  });
});

describe('the list, at once, after an edit', () => {
  it('loses every row of a removed place, and gets them back on Undo', () => {
    const after = editPlaces(ALL, 'steak', { kind: 'remove' });
    expect(after.map((entry) => entry.id)).toEqual(['n1']);
    const back = editPlaces(after, 'steak', { kind: 'restore', rows: [STEAK_1, STEAK_2] });
    expect(back.map((entry) => entry.id).sort()).toEqual(['n1', 's1', 's2']);
    // Hearing of them from the server in between does not double them.
    expect(editPlaces(back, 'steak', { kind: 'restore', rows: [STEAK_1] })).toHaveLength(3);
  });

  it('renames every row of the place', () => {
    const after = editPlaces(ALL, 'steak', { kind: 'rename', name: 'The steak place' });
    expect(after.filter((entry) => entry.merge_id === 'steak').map((entry) => [entry.name, entry.user_edited])).toEqual([
      ['The steak place', true],
      ['The steak place', true],
    ]);
    expect(after.find((entry) => entry.id === 'n1')).toBe(NAMI);
  });

  it('moves every row of the place onto the map', () => {
    const after = editPlaces(ALL, 'steak', { kind: 'move', lat: 13.74, lng: 100.59 });
    expect(after.filter((entry) => entry.merge_id === 'steak').every((entry) => entry.lat === 13.74 && entry.lng === 100.59 && entry.geocode_status === 'found' && entry.user_edited)).toBe(true);
  });

  it('is the same list when the edit cannot be made', () => {
    expect(editPlaces(ALL, 'steak', { kind: 'rename', name: '  ' })).toBe(ALL);
    expect(editPlaces(ALL, 'nobody', { kind: 'remove' })).toBe(ALL);
  });
});

describe('live changes, with merged and removed places', () => {
  const row = { id: 'p1', item_id: 'first', ord: 0, name: 'Ember & Oak Steakhouse', neighborhood: 'Thonglor', address: null, note: null, lat: 13.73, lng: 100.58, geocode_status: 'found', t_seconds: null, city: 'Bangkok', merge_id: 'steak', user_edited: true, removed_at: null };

  it('reads which real place a row is and whether the person edited it', () => {
    expect(toSavedPlace(row)).toMatchObject({ merge_id: 'steak', user_edited: true });
    expect(toSavedPlace({ ...row, merge_id: undefined, user_edited: undefined })).toMatchObject({ merge_id: 'p1', user_edited: false });
  });

  it('does not read a removed row as a place', () => {
    expect(toSavedPlace({ ...row, removed_at: '2026-12-29T10:00:00Z' })).toBeNull();
  });

  it('a row the person removed goes from the list, and comes back when the removal is undone', () => {
    const list = applyPlaceChange([], { eventType: 'INSERT', new: row, old: {} });
    const gone = applyPlaceChange(list, { eventType: 'UPDATE', new: { ...row, removed_at: '2026-12-29T10:00:00Z' }, old: { id: 'p1' } });
    expect(gone).toEqual([]);
    expect(applyPlaceChange(gone, { eventType: 'UPDATE', new: row, old: { id: 'p1' } })).toHaveLength(1);
    // Removed before it was ever listed: nothing changes.
    expect(applyPlaceChange(gone, { eventType: 'UPDATE', new: { ...row, removed_at: '2026-12-29T10:00:00Z' }, old: { id: 'p1' } })).toBe(gone);
  });

  it('a rename heard from the server shows', () => {
    const list = applyPlaceChange([], { eventType: 'INSERT', new: row, old: {} });
    expect(applyPlaceChange(list, { eventType: 'UPDATE', new: { ...row, name: 'The steak place' }, old: { id: 'p1' } })[0]!.name).toBe('The steak place');
  });
});

// Review round 1.
describe('a renamed place and its reminder', () => {
  const rows = [
    { item_id: 'first', name: 'Ember & Oak Steakhouse' },
    { item_id: 'second', name: 'Ember and Oak' },
  ];

  it('retitles "Go to …" on every save of the place, whichever of its names the reminder was made under', () => {
    expect(reminderRenames(rows, ' The steak  place ')).toEqual({
      itemIds: ['first', 'second'],
      from: ['Go to Ember & Oak Steakhouse', 'Go to Ember and Oak'],
      to: 'Go to The steak place',
    });
  });

  it('has nothing to do when the name is empty, unchanged, or the place has no rows', () => {
    expect(reminderRenames(rows, '  ')).toBeNull();
    expect(reminderRenames([{ item_id: 'first', name: 'Ember & Oak Steakhouse' }], 'Ember & Oak Steakhouse')).toBeNull();
    expect(reminderRenames([], 'The steak place')).toBeNull();
  });

  it('leaves out the title that is already right', () => {
    expect(reminderRenames(rows, 'Ember and Oak')).toEqual({ itemIds: ['first', 'second'], from: ['Go to Ember & Oak Steakhouse'], to: 'Go to Ember and Oak' });
  });

  it('is the title "Remind me" looks for afterwards', () => {
    const change = reminderRenames(rows, 'The steak place')!;
    const reminders = [{ id: 'r1', title: change.to, due_date: '2027-01-02', due_time: null, status: 'open', created_via: 'manual' }];
    expect(placeReminder({ reminders } as unknown as SaveDetail, 'The steak place', '2026-12-29')).toMatchObject({ set: true, reminderId: 'r1' });
  });
});

describe('the saves whose open pages hold a place', () => {
  const page = (...places: { id: string; merge_id?: string | null }[]) => ({ places });

  it('are every cached save with a row of it, not only the one being looked at', () => {
    const pages = [
      ['first', page({ id: 's1', merge_id: 'steak' }, { id: 'x', merge_id: 'other' })],
      ['second', page({ id: 's2', merge_id: 'steak' })],
      ['reel', page({ id: 'n1', merge_id: 'nami' })],
      ['loading', undefined],
      ['gone', null],
    ] as const;
    expect(savesHolding(pages, 'steak')).toEqual(['first', 'second']);
    expect(savesHolding(pages, 'nobody')).toEqual([]);
  });

  it('know a row written before places were merged by its own id', () => {
    expect(savesHolding([['old', page({ id: 'p9' })]], 'p9')).toEqual(['old']);
  });
});
