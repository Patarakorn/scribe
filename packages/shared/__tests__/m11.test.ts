// M11: one pin per real place. What the model is told about the places a person already has, what
// it may answer (`about`, `same_as`), what is kept of that, and how rows are matched for the clean-up.
import { describe, expect, it } from 'vitest';

import { FAKE_STEAK, fakeExtract, fakeTriageRaw, fakeUnderstandRaw } from '../src/fake-ai';
import { knownPlaceForKey, knownPlaceLines, knownPlaces, MAX_KNOWN_PLACES, mergePlan, placeLocation, placeNameKey, placesKeptApart, placeWhereKey, samePlace, sameSavedPlace, type StoredPlace } from '../src/places';
import { understandPrompt } from '../src/prompts';
import { normalizeUnderstand, UNDERSTAND_JSON_SCHEMA, type UnderstandContext } from '../src/understand';

const id = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const areas = [
  { id: id(1), name: 'Travel', emoji: '✈️' },
  { id: id(2), name: 'Fun', emoji: '🎈' },
];
const today = '2026-12-29';
const known = [
  { merge_id: id(7), name: 'Ember & Oak Steakhouse', neighborhood: 'Thonglor', city: 'Bangkok' },
  { merge_id: id(8), name: 'Sushi Nami', neighborhood: 'Yurakucho, under the tracks', city: 'Tokyo' },
];
const context = (over: Partial<UnderstandContext> = {}): UnderstandContext => ({ type: 'screenshot', areas, goals: [], turns: [], places: known, ...over });
const place = (over: Record<string, unknown> = {}) => ({ name: 'Ember and Oak', neighborhood: 'Thonglor', city: 'Bangkok', address: null, note: 'Dry-aged ribeye.', at: null, about: true, same_as: null, ...over });
const answer = (places: unknown[]) => ({
  title: 'A steakhouse in Thonglor',
  dek: null,
  kicker: null,
  view: 'article',
  blocks: [{ type: 'p', text: 'Dry-aged ribeye for two.' }],
  actionables: [],
  places,
  areas: ['a2'],
  new_area: null,
  goals: [],
  reminder: null,
  thread: null,
  event: null,
  transcript: null,
  follow_along: null,
  deck: null,
});
const row = (n: number, over: Partial<StoredPlace> = {}): StoredPlace => ({
  id: id(n),
  item_id: id(1),
  merge_id: id(n),
  name: 'Ember & Oak Steakhouse',
  neighborhood: 'Thonglor',
  city: 'Bangkok',
  lat: null,
  lng: null,
  geocode_status: 'pending',
  user_edited: false,
  removed_at: null,
  created_at: `2026-12-2${n}T10:00:00Z`,
  ...over,
});

describe('a place’s name, for telling two rows are the same place', () => {
  it('ignores case, accents, punctuation and “&” written out', () => {
    expect(placeNameKey('Ember & Oak Steakhouse')).toBe('ember and oak steakhouse');
    expect(placeNameKey('  EMBER and  Oak   Steakhouse. ')).toBe('ember and oak steakhouse');
    expect(placeNameKey('Café Kitsuné')).toBe(placeNameKey('Cafe Kitsune'));
  });

  it('keeps names that are not written in Latin letters', () => {
    expect(placeNameKey('ร้านเจ๊ไฝ')).not.toBe('');
    expect(placeNameKey('ร้านเจ๊ไฝ')).not.toBe(placeNameKey('ทิพย์สมัย'));
    expect(placeNameKey('すし波')).toBe('すし波');
  });

  it('is nothing for a name with no letters or numbers', () => {
    expect(placeNameKey(' – ')).toBe('');
  });
});

describe('where a place is, for telling two rows are the same place', () => {
  it('is the first part of the neighbourhood', () => {
    expect(placeWhereKey({ neighborhood: 'Yurakucho, under the tracks', city: 'Tokyo' })).toBe('yurakucho');
    expect(placeWhereKey({ neighborhood: ' THONGLOR ', city: null })).toBe('thonglor');
  });

  it('is the city when no neighbourhood is named, and nothing when neither is', () => {
    expect(placeWhereKey({ neighborhood: null, city: 'Bangkok' })).toBe('bangkok');
    expect(placeWhereKey({ neighborhood: '', city: null })).toBe('');
  });
});

describe('two rows are the same place', () => {
  it('when the name and the neighbourhood are the same once tidied', () => {
    expect(samePlace({ name: 'Ember and Oak Steakhouse', neighborhood: 'thonglor', city: null }, known[0])).toBe(true);
  });

  it('but not with another name, another neighbourhood, or no name', () => {
    expect(samePlace({ name: 'Ember & Oak', neighborhood: 'Thonglor', city: 'Bangkok' }, known[0])).toBe(false);
    expect(samePlace({ name: 'Ember & Oak Steakhouse', neighborhood: 'Ari', city: 'Bangkok' }, known[0])).toBe(false);
    expect(samePlace({ name: '!!', neighborhood: 'Thonglor', city: null }, { name: '??', neighborhood: 'Thonglor', city: null })).toBe(false);
  });
});

describe('the places the model is told about', () => {
  it('are one line each, keyed p1, p2, with the neighbourhood and the city', () => {
    expect(knownPlaceLines(known)).toBe('p1: Ember & Oak Steakhouse · Thonglor · Bangkok\np2: Sushi Nami · Yurakucho, under the tracks · Tokyo');
    expect(knownPlaceLines([{ name: 'Sanders Theatre', neighborhood: null, city: null }])).toBe('p1: Sanders Theatre');
  });

  it('are found again by their key, whatever its case', () => {
    expect(knownPlaceForKey('p2', known)).toBe(known[1]);
    expect(knownPlaceForKey(' P1 ', known)).toBe(known[0]);
    expect(knownPlaceForKey('p3', known)).toBeNull();
    expect(knownPlaceForKey('a1', known)).toBeNull();
    expect(knownPlaceForKey(null, known)).toBeNull();
    expect(knownPlaceForKey('p0', known)).toBeNull();
  });

  it('are one for each real place, without this save’s own and without removed ones', () => {
    const rows = [
      row(1, { item_id: id(1) }),
      row(2, { item_id: id(2), merge_id: id(1), name: 'Ember and Oak' }),
      row(3, { item_id: id(3), name: 'Sushi Nami', neighborhood: 'Yurakucho', city: 'Tokyo' }),
      row(4, { item_id: id(4), name: 'Gone', removed_at: '2026-12-28T00:00:00Z' }),
      row(5, { item_id: id(9), name: 'Its own' }),
    ];
    const list = knownPlaces(rows, { itemId: id(9), nearItemIds: new Set() });
    expect(list.map((entry) => entry.name).sort()).toEqual(['Ember & Oak Steakhouse', 'Sushi Nami']);
    expect(list.find((entry) => entry.name === 'Ember & Oak Steakhouse')?.merge_id).toBe(id(1));
  });

  it('start with the places of saves in the same Areas, then the most recent', () => {
    const rows = [
      row(1, { item_id: id(1), name: 'Old, same Area', created_at: '2026-01-01T00:00:00Z' }),
      row(2, { item_id: id(2), name: 'Newest, elsewhere', created_at: '2026-12-28T00:00:00Z' }),
      row(3, { item_id: id(3), name: 'Older, elsewhere', created_at: '2026-06-01T00:00:00Z' }),
    ];
    expect(knownPlaces(rows, { itemId: id(9), nearItemIds: new Set([id(1)]) }).map((entry) => entry.name)).toEqual(['Old, same Area', 'Newest, elsewhere', 'Older, elsewhere']);
  });

  it('stop at a number the prompt can carry', () => {
    const rows = Array.from({ length: MAX_KNOWN_PLACES + 20 }, (_, index) => row(1, { id: `row-${index}`, merge_id: `merge-${index}`, name: `Place ${index}`, item_id: id(2) }));
    expect(knownPlaces(rows, { itemId: id(9), nearItemIds: new Set() })).toHaveLength(MAX_KNOWN_PLACES);
  });

  it('take a renamed place’s name from the row the person edited', () => {
    const rows = [row(1, { name: 'Ember & Oak Steakhouse' }), row(2, { merge_id: id(1), name: 'The steak place', user_edited: true })];
    expect(knownPlaces(rows, { itemId: id(9), nearItemIds: new Set() })).toEqual([{ merge_id: id(1), name: 'The steak place', neighborhood: 'Thonglor', city: 'Bangkok' }]);
  });
});

describe('the understand prompt', () => {
  const base = { type: 'screenshot' as const, rawText: 'Ember & Oak Steakhouse, Thonglor', contextNote: null, areas, goals: [], today, weekday: 'Tuesday', hasTurns: false };

  it('asks whether the save is about each place, and whether it is one the person already has', () => {
    const { instructions } = understandPrompt(base);
    expect(instructions).toContain('about:');
    expect(instructions).toContain('same_as:');
    expect(instructions).toMatch(/passing|in passing/);
  });

  it('lists the person’s places as p1, p2 when there are any', () => {
    const { content } = understandPrompt({ ...base, places: known });
    const text = (content[0] as { text: string }).text;
    expect(text).toContain('Places the person already saved:\np1: Ember & Oak Steakhouse · Thonglor · Bangkok\np2: Sushi Nami');
  });

  it('says nothing of places when the person has none', () => {
    const text = (understandPrompt(base).content[0] as { text: string }).text;
    expect(text).not.toContain('Places the person already saved');
    expect((understandPrompt({ ...base, places: [] }).content[0] as { text: string }).text).not.toContain('Places the person already saved');
  });
});

describe('the answer’s places', () => {
  it('must each say about and same_as', () => {
    const items = (UNDERSTAND_JSON_SCHEMA.properties.places as { items: { properties: Record<string, unknown>; required: string[] } }).items;
    expect(items.properties.about).toEqual({ type: 'boolean' });
    expect(items.properties.same_as).toEqual({ type: ['string', 'null'] });
    expect(items.required).toEqual(expect.arrayContaining(['about', 'same_as']));
  });

  it('keep only the places the save is about', () => {
    const result = normalizeUnderstand(answer([place({ name: 'Ember & Oak Steakhouse' }), place({ name: 'Scribe HQ', about: false })]), context());
    expect(result?.places.map((entry) => entry.name)).toEqual(['Ember & Oak Steakhouse']);
  });

  it('never store the model’s own words about and same_as', () => {
    const [own, joined] = normalizeUnderstand(answer([place({ name: 'Gyukatsu Ichi' }), place({ same_as: 'p1' })]), context())!.places;
    expect(Object.keys(own).sort()).toEqual(['address', 'city', 'name', 'neighborhood', 'note', 't_seconds']);
    expect(Object.keys(joined).sort()).toEqual(['address', 'city', 'merge_id', 'name', 'neighborhood', 'note', 't_seconds']);
  });

  it('keep a place that does not say whether the save is about it', () => {
    const { about: _about, ...silent } = place();
    expect(normalizeUnderstand(answer([silent]), context())?.places).toHaveLength(1);
  });

  it('name the place the person already has, by its key', () => {
    const result = normalizeUnderstand(answer([place({ same_as: 'p1' }), place({ name: 'Gyukatsu Ichi', neighborhood: 'Shibuya', city: 'Tokyo' })]), context());
    expect(result?.places.map((entry) => entry.merge_id ?? null)).toEqual([id(7), null]);
  });

  it('ignore a key that names no place, and any key when the person has no places', () => {
    expect(normalizeUnderstand(answer([place({ same_as: 'p9' })]), context())?.places[0].merge_id ?? null).toBeNull();
    expect(normalizeUnderstand(answer([place({ same_as: 'p1' })]), context({ places: undefined }))?.places[0].merge_id ?? null).toBeNull();
  });

  it('do not join a place to one in another city', () => {
    expect(normalizeUnderstand(answer([place({ same_as: 'p2' })]), context())?.places[0].merge_id ?? null).toBeNull();
    // A city only one of them names is no reason to keep them apart.
    expect(normalizeUnderstand(answer([place({ same_as: 'p1', city: null })]), context())?.places[0].merge_id).toBe(id(7));
  });

  it('join only the first of two places that claim the same one', () => {
    const result = normalizeUnderstand(answer([place({ same_as: 'p1' }), place({ name: 'Ember & Oak Rooftop', same_as: 'p1' })]), context());
    expect(result?.places.map((entry) => entry.merge_id ?? null)).toEqual([id(7), null]);
  });

  it('do not count a passing mention towards a map', () => {
    const three = [place({ name: 'One' }), place({ name: 'Two', about: false }), place({ name: 'Three', about: false })];
    expect(normalizeUnderstand({ ...answer(three), view: 'map' }, context())?.view).toBe('article');
  });
});

describe('the stand-in model and places', () => {
  const input = { type: 'note' as const, rawText: 'Ember & Oak Steakhouse in Thonglor does a dry-aged ribeye worth the wait.', width: null, height: null, areas, today };

  it('reads the restaurant in a note as a place the save is about', () => {
    const raw = fakeUnderstandRaw(input) as { places: Record<string, unknown>[] };
    expect(raw.places).toEqual([{ ...FAKE_STEAK, at: null, about: true, same_as: null }]);
    expect(normalizeUnderstand(raw, context({ type: 'note', places: [] }))?.places).toHaveLength(1);
  });

  it('files that note in Fun', () => {
    expect(fakeTriageRaw({ type: 'note', text: input.rawText, areas, today })).toMatchObject({ areas: [{ key: 'a2' }] });
  });

  it('says it is the same place when the person already has it', () => {
    const raw = fakeUnderstandRaw({ ...input, rawText: 'Went back to Ember and Oak. Still the best ribeye.', places: [known[1], known[0]] }) as { places: Record<string, unknown>[] };
    expect(raw.places[0]).toMatchObject({ name: FAKE_STEAK.name, same_as: 'p2', about: true });
  });

  it('reads the two restaurant pictures as that place, and the screenshot of Scribe as a passing mention', () => {
    for (const [width, height] of [
      [1200, 1500],
      [1200, 1700],
    ]) {
      const rawText = fakeExtract({ type: 'screenshot', text: null, width, height, attempt: 1 }).text;
      const raw = fakeUnderstandRaw({ type: 'screenshot', rawText, width, height, areas, today, places: known }) as { places: Record<string, unknown>[] };
      expect(raw.places).toEqual([expect.objectContaining({ name: FAKE_STEAK.name, about: true, same_as: 'p1' })]);
    }
    const rawText = fakeExtract({ type: 'screenshot', text: null, width: 1200, height: 2600, attempt: 1 }).text;
    expect(rawText).toContain('Scribe');
    const raw = fakeUnderstandRaw({ type: 'screenshot', rawText, width: 1200, height: 2600, areas, today, places: known });
    expect((raw as { places: Record<string, unknown>[] }).places).toEqual([expect.objectContaining({ name: FAKE_STEAK.name, about: false })]);
    expect(normalizeUnderstand(raw, context())?.places).toEqual([]);
  });

  it('marks every place it finds as what the save is about', () => {
    const raw = fakeUnderstandRaw({ type: 'photo', rawText: '', width: 1080, height: 1620, areas, today }) as { places: Record<string, unknown>[] };
    expect(raw.places).toEqual([expect.objectContaining({ name: 'Sanders Theatre', about: true, same_as: null })]);
  });
});

describe('where a merged place is', () => {
  it('is where the person put it, else where it was found, else its neighbourhood', () => {
    const approximate = row(1, { lat: 13.7, lng: 100.5, geocode_status: 'approximate' });
    const found = row(2, { lat: 13.73, lng: 100.58, geocode_status: 'found' });
    const moved = row(3, { lat: 13.74, lng: 100.59, geocode_status: 'found', user_edited: true });
    expect(placeLocation([approximate, found])).toEqual({ lat: 13.73, lng: 100.58, geocode_status: 'found' });
    expect(placeLocation([found, moved, approximate])).toEqual({ lat: 13.74, lng: 100.59, geocode_status: 'found' });
    expect(placeLocation([approximate])).toEqual({ lat: 13.7, lng: 100.5, geocode_status: 'approximate' });
  });

  it('is where most rows say when they disagree, and the earliest of those that tie', () => {
    const a = row(1, { lat: 13.9, lng: 100.4, geocode_status: 'found' });
    const b = row(2, { lat: 13.73, lng: 100.58, geocode_status: 'found' });
    const c = row(3, { lat: 13.73, lng: 100.58, geocode_status: 'found' });
    expect(placeLocation([a, b, c])).toMatchObject({ lat: 13.73, lng: 100.58 });
    expect(placeLocation([b, a])).toMatchObject({ lat: 13.9, lng: 100.4 });
  });

  it('is unknown while no row has been found', () => {
    expect(placeLocation([row(1), row(2, { geocode_status: 'not_found' })])).toBeNull();
  });
});

describe('the clean-up of places saved before M11', () => {
  it('joins rows with the same name and neighbourhood, and gives them one position', () => {
    const rows = [
      row(1, { lat: 13.73, lng: 100.58, geocode_status: 'found' }),
      row(2, { item_id: id(2), name: 'Ember and Oak Steakhouse', neighborhood: 'thonglor' }),
      row(3, { item_id: id(3), lat: 13.9, lng: 100.4, geocode_status: 'approximate' }),
      row(4, { item_id: id(4), name: 'Sushi Nami', neighborhood: 'Yurakucho', city: 'Tokyo' }),
    ];
    const plan = mergePlan(rows);
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ name: 'Ember & Oak Steakhouse', where: 'thonglor', merge_id: id(1), ids: [id(1), id(2), id(3)], location: { lat: 13.73, lng: 100.58, geocode_status: 'found' } });
    expect(plan[0].changes).toEqual([
      { id: id(2), patch: { merge_id: id(1), lat: 13.73, lng: 100.58, geocode_status: 'found' } },
      { id: id(3), patch: { merge_id: id(1), lat: 13.73, lng: 100.58, geocode_status: 'found' } },
    ]);
  });

  it('leaves alone what is already one place, what the person removed, and names it cannot read', () => {
    expect(mergePlan([row(1), row(2, { merge_id: id(1) })])).toEqual([]);
    expect(mergePlan([row(1), row(2, { removed_at: '2026-12-28T00:00:00Z' })])).toEqual([]);
    expect(mergePlan([row(1, { name: '?!' }), row(2, { name: '!?' })])).toEqual([]);
    expect(mergePlan([row(1), row(2, { neighborhood: 'Ari' })])).toEqual([]);
  });

  it('does not move a place the person put somewhere, and takes that position for the others', () => {
    const rows = [row(1, { lat: 13.9, lng: 100.4, geocode_status: 'found' }), row(2, { lat: 13.74, lng: 100.59, geocode_status: 'found', user_edited: true })];
    const [merge] = mergePlan(rows);
    expect(merge.merge_id).toBe(id(2));
    expect(merge.changes).toEqual([{ id: id(1), patch: { merge_id: id(2), lat: 13.74, lng: 100.59, geocode_status: 'found' } }]);
  });

  it('keeps apart two places of one name that are far from each other', () => {
    const rows = [
      row(1, { neighborhood: null, city: null, lat: 13.73, lng: 100.58, geocode_status: 'found' }),
      row(2, { neighborhood: null, city: null, lat: 35.67, lng: 139.76, geocode_status: 'found' }),
    ];
    expect(mergePlan(rows)).toEqual([]);
  });

  it('is done after one run', () => {
    const rows = [row(1, { lat: 13.73, lng: 100.58, geocode_status: 'found' }), row(2), row(3)];
    const after = rows.map((entry) => ({ ...entry, ...(mergePlan(rows)[0].changes.find((change) => change.id === entry.id)?.patch ?? {}) }));
    expect(mergePlan(after as StoredPlace[])).toEqual([]);
  });
});

// Review round 1: a place stored without the model's word, and the clean-up on real data.
describe('two saved rows are the same place without the model saying so', () => {
  const steak = { name: 'Ember & Oak Steakhouse', neighborhood: 'Thonglor', city: 'Bangkok' };

  it('when the name and the neighbourhood are the same', () => {
    expect(sameSavedPlace(steak, { name: 'ember and oak steakhouse', neighborhood: 'Thonglor, Bangkok', city: null })).toBe(true);
    expect(sameSavedPlace({ ...steak, neighborhood: null }, { ...steak, neighborhood: null })).toBe(true);
  });

  it('never when both name a city and the cities differ', () => {
    expect(sameSavedPlace({ name: 'Blue Bottle', neighborhood: 'Downtown', city: 'Oakland' }, { name: 'Blue Bottle', neighborhood: 'Downtown', city: 'San Francisco' })).toBe(false);
    expect(sameSavedPlace({ name: 'Blue Bottle', neighborhood: 'Downtown', city: 'Oakland' }, { name: 'Blue Bottle', neighborhood: 'Downtown', city: null })).toBe(true);
  });

  it('never when neither a neighbourhood nor a city is named: a name alone is not a place', () => {
    expect(sameSavedPlace({ name: 'Blue Bottle', neighborhood: null, city: null }, { name: 'Blue Bottle', neighborhood: null, city: null })).toBe(false);
    expect(sameSavedPlace({ name: 'Blue Bottle', neighborhood: ' ', city: '' }, { name: 'Blue Bottle', neighborhood: null })).toBe(false);
  });
});

describe('the clean-up, on places the model already joined and on namesakes', () => {
  it('moves a whole place the model joined, not one row out of it', () => {
    // A and B are one place already (the model joined a short and a long name). C is an older stray with B's name.
    const rows = [
      row(2, { item_id: id(2), name: 'Ember & Oak', merge_id: id(9) }),
      row(3, { item_id: id(3), merge_id: id(9) }),
      row(1, { item_id: id(1), merge_id: id(7) }),
    ];
    const plan = mergePlan(rows);
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ merge_id: id(7), ids: [id(1), id(2), id(3)] });
    expect(plan[0].changes).toEqual([
      { id: id(2), patch: { merge_id: id(7) } },
      { id: id(3), patch: { merge_id: id(7) } },
    ]);
  });

  it('joins two places through a place the model joined, in one run', () => {
    // "Ember & Oak" and "Ember & Oak Steakhouse" are different names to the clean-up; the place the model joined has both.
    const rows = [
      row(1, { item_id: id(1), name: 'Ember & Oak' }),
      row(2, { item_id: id(2) }),
      row(3, { item_id: id(3), name: 'Ember & Oak', merge_id: id(9) }),
      row(4, { item_id: id(4), merge_id: id(9) }),
    ];
    const plan = mergePlan(rows);
    expect(plan).toHaveLength(1);
    expect(plan[0].ids).toEqual([id(1), id(2), id(3), id(4)]);
    const after = rows.map((entry) => ({ ...entry, ...(plan[0].changes.find((change) => change.id === entry.id)?.patch ?? {}) }));
    expect(mergePlan(after as StoredPlace[])).toEqual([]);
  });

  it('keeps apart one name and neighbourhood in two cities', () => {
    const rows = [
      row(1, { name: 'Blue Bottle', neighborhood: 'Downtown', city: 'Oakland', lat: 37.8044, lng: -122.2712, geocode_status: 'found' }),
      row(2, { item_id: id(2), name: 'Blue Bottle', neighborhood: 'Downtown', city: 'San Francisco', lat: 37.7879, lng: -122.4075, geocode_status: 'found' }),
    ];
    expect(mergePlan(rows)).toEqual([]);
    // Not through a third row that names no city either.
    const plan = mergePlan([...rows, row(3, { item_id: id(3), name: 'Blue Bottle', neighborhood: 'Downtown', city: null })]);
    expect(plan.map((merge) => merge.ids)).toEqual([[id(1), id(3)]]);
  });

  it('leaves alone a row with no position and neither neighbourhood nor city', () => {
    const bare = { name: 'Blue Bottle', neighborhood: null, city: null };
    const rows = [
      row(1, { ...bare, lat: 13.73, lng: 100.58, geocode_status: 'found' }),
      row(2, { ...bare, item_id: id(2), lat: 35.67, lng: 139.76, geocode_status: 'found' }),
      row(3, { ...bare, item_id: id(3) }),
    ];
    expect(mergePlan(rows)).toEqual([]);
    expect(mergePlan([row(1, bare), row(2, { ...bare, item_id: id(2) })])).toEqual([]);
    expect(mergePlan([row(1, { name: 'Blue Bottle' }), row(2, { ...bare, item_id: id(2) })])).toEqual([]);
  });

  it('joins rows that name no neighbourhood or city only when both are on the map at the same spot', () => {
    const bare = { name: 'Blue Bottle', neighborhood: null, city: null, geocode_status: 'found' };
    expect(mergePlan([row(1, { ...bare, lat: 13.73, lng: 100.58 }), row(2, { ...bare, item_id: id(2), lat: 13.7302, lng: 100.5801 })])).toHaveLength(1);
    expect(mergePlan([row(1, { ...bare, lat: 13.73, lng: 100.58 }), row(2, { ...bare, item_id: id(2), lat: 13.78, lng: 100.58 })])).toEqual([]);
  });

  it('lists every row of a place as it is now, for a person to read before anything is written', () => {
    const rows = [row(1, { lat: 13.73, lng: 100.58, geocode_status: 'found' }), row(2, { item_id: id(2), name: 'Ember and Oak Steakhouse', city: null })];
    expect(mergePlan(rows)[0].rows).toEqual([
      { id: id(1), item_id: id(1), merge_id: id(1), name: 'Ember & Oak Steakhouse', neighborhood: 'Thonglor', city: 'Bangkok', location: { lat: 13.73, lng: 100.58, geocode_status: 'found' } },
      { id: id(2), item_id: id(2), merge_id: id(2), name: 'Ember and Oak Steakhouse', neighborhood: 'Thonglor', city: null, location: null },
    ]);
  });

  it('says which rows of one name it keeps apart', () => {
    const rows = [
      row(1, { name: 'Blue Bottle', neighborhood: 'Downtown', city: 'Oakland' }),
      row(2, { item_id: id(2), name: 'Blue Bottle', neighborhood: 'Downtown', city: 'San Francisco' }),
      row(3, { item_id: id(3), name: 'Blue Bottle', neighborhood: 'Downtown', city: 'Oakland' }),
      row(4, { item_id: id(4), name: 'Sushi Nami', neighborhood: 'Yurakucho', city: 'Tokyo' }),
    ];
    const apart = placesKeptApart(rows);
    expect(apart).toHaveLength(1);
    expect(apart[0].name).toBe('Blue Bottle');
    expect(apart[0].places.map((place) => place.map((entry) => entry.id))).toEqual([[id(1), id(3)], [id(2)]]);
    expect(placesKeptApart([row(1), row(2, { item_id: id(2) })])).toEqual([]);
  });
});
