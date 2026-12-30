// M11: one pin per real place. The read of a save is told the places the person already has, a
// place it says is the same one shares that place's merge_id and position, a passing mention is not
// stored, a rewrite leaves alone the places of a save the person edited, and the one-off clean-up.
import { FAKE_STEAK } from '@scribe/shared/fake-ai';
import { describe, expect, it } from 'vitest';

import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { describeMerges } from '../src/merge-places';
import { mergeSavedPlaces } from '../src/pipeline/places';
import { runRewrite } from '../src/pipeline/rewrite';
import { understand } from '../src/pipeline/stages';
import type { PipelineDeps, Row, UnderstandCall } from '../src/pipeline/types';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OTHER = '11111111-2222-4333-8444-555555555555';
const ITEM = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const FIRST = '3fa85f64-5717-4562-b3fc-2c963f66afa1';
const TOKYO = '3fa85f64-5717-4562-b3fc-2c963f66afa2';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const MERGE = 'aaaaaaaa-0000-4000-8000-000000000001';
const NOW = '2026-12-29T16:00:00.000Z';
const FUN = 'a0000001-0000-4000-8000-000000000000';
const TRAVEL = 'a0000002-0000-4000-8000-000000000000';
const job = { job_id: JOB, item_id: ITEM, user_id: USER };

const item = (over: Row = {}): Row => ({
  id: ITEM,
  user_id: USER,
  type: 'note',
  status: 'understanding',
  raw_text: 'Went back to Ember & Oak Steakhouse in Thonglor. Still the best ribeye.',
  context_note: null,
  title: null,
  title_edited: false,
  dek: null,
  article: null,
  original_path: null,
  original_mime: null,
  original_name: null,
  original_width: null,
  original_height: null,
  source_url: null,
  triage: null,
  captured_at: '2026-12-29T15:00:00.000Z',
  created_at: '2026-12-29T15:00:00.000Z',
  deleted_at: null,
  ...over,
});

const place = (id: string, over: Row = {}): Row => ({
  id,
  item_id: FIRST,
  user_id: USER,
  ord: 0,
  name: FAKE_STEAK.name,
  neighborhood: 'Thonglor',
  city: 'Bangkok',
  address: null,
  note: null,
  lat: null,
  lng: null,
  geocode_status: 'pending',
  t_seconds: null,
  merge_id: id,
  user_edited: false,
  removed_at: null,
  created_at: '2026-12-28T10:00:00.000Z',
  ...over,
});

/** Something that happens in the table while a save's places are stored: another job, or the person on their phone. */
type Meanwhile = { beforeRemove?: (table: Row[]) => void; beforeInsert?: (table: Row[]) => void };

function setup(seed: Record<string, Row[]> = {}, script?: (input: UnderstandCall, raw: Record<string, unknown>) => unknown, meanwhile?: Meanwhile) {
  const store = memory({
    profiles: [{ id: USER, timezone: 'Asia/Bangkok', settings: { suggestions_on: true } }],
    areas: [
      { id: FUN, user_id: USER, name: 'Fun', emoji: '🎈', created_by: 'user', deleted_at: null },
      { id: TRAVEL, user_id: USER, name: 'Travel', emoji: '✈️', created_by: 'user', deleted_at: null },
    ],
    goals: [],
    memory_facts: [],
    items: [item(), item({ id: FIRST, raw_text: 'Ember & Oak Steakhouse, first visit.' }), item({ id: TOKYO, raw_text: 'Sushi in Tokyo.' })],
    item_areas: [
      { item_id: ITEM, area_id: FUN, user_id: USER, assigned_by: 'ai' },
      { item_id: FIRST, area_id: FUN, user_id: USER, assigned_by: 'ai' },
      { item_id: TOKYO, area_id: TRAVEL, user_id: USER, assigned_by: 'ai' },
    ],
    item_relations: [],
    item_goals: [],
    actionables: [],
    places: [],
    reminders: [],
    item_chunks: [],
    job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'ingest', status: 'running' }],
    ...seed,
  });
  const fake = createFakeAi();
  const calls: UnderstandCall[] = [];
  // With `meanwhile`, rows are written as the database writes them (it stamps when), and the
  // table can change between the worker's steps.
  const db: PipelineDeps['db'] = meanwhile
    ? {
        ...store.db,
        remove: async (name, filter) => {
          if (name === 'places') meanwhile.beforeRemove?.(store.table('places'));
          return store.db.remove(name, filter);
        },
        insert: async (name, rows, options) => {
          if (name !== 'places') return store.db.insert(name, rows, options);
          meanwhile.beforeInsert?.(store.table('places'));
          return store.db.insert(name, (Array.isArray(rows) ? rows : [rows]).map((row) => ({ ...row, created_at: NOW })), options);
        },
      }
    : store.db;
  const deps: PipelineDeps = {
    db,
    ai: {
      ...fake,
      understand: async (input) => {
        calls.push(input);
        const answer = await fake.understand(input);
        return script ? { ...answer, raw: script(input, answer.raw as Record<string, unknown>) } : answer;
      },
    },
    links: createFakeResolver(),
    now: () => NOW,
  };
  const rewrite = async (note: string) => {
    store.table('items').find((row) => row.id === ITEM)!.context_note = note;
    store.table('job_log').push({ id: 'rewrite-1', user_id: USER, item_id: ITEM, stage: 'rewrite', status: 'queued' });
    return runRewrite({ ...job, job_id: 'rewrite-1' }, async () => deps);
  };
  const mine = () => store.table('places').filter((row) => row.item_id === ITEM);
  return { store, deps, calls, rewrite, mine };
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('understand: the places the person already has', () => {
  it('are given to the model, those of saves in the same Areas first', async () => {
    const t = setup({
      places: [
        place('p-tokyo', { item_id: TOKYO, name: 'Sushi Nami', neighborhood: 'Yurakucho', city: 'Tokyo', created_at: '2026-12-29T09:00:00.000Z' }),
        place('p-steak', { merge_id: MERGE }),
      ],
    });
    await understand(job, t.deps);
    expect(t.calls[0].places).toEqual([
      { merge_id: MERGE, name: FAKE_STEAK.name, neighborhood: 'Thonglor', city: 'Bangkok' },
      { merge_id: 'p-tokyo', name: 'Sushi Nami', neighborhood: 'Yurakucho', city: 'Tokyo' },
    ]);
  });

  it('are only the person’s own, never removed ones, and never this save’s own', async () => {
    const t = setup({
      places: [
        place('p-theirs', { user_id: OTHER, name: 'Somebody else’s place' }),
        place('p-gone', { name: 'Removed place', removed_at: '2026-12-28T12:00:00.000Z' }),
        place('p-own', { item_id: ITEM, name: 'From an earlier read of this save' }),
      ],
    });
    await understand(job, t.deps);
    expect(t.calls[0].places ?? []).toEqual([]);
  });

  it('use the Areas triage chose while the save is not filed yet', async () => {
    const t = setup({
      items: [item({ triage: { areas: [{ area_id: TRAVEL }] } }), item({ id: FIRST }), item({ id: TOKYO })],
      item_areas: [
        { item_id: FIRST, area_id: FUN, user_id: USER, assigned_by: 'ai' },
        { item_id: TOKYO, area_id: TRAVEL, user_id: USER, assigned_by: 'ai' },
      ],
      places: [place('p-steak', { created_at: '2026-12-29T09:00:00.000Z' }), place('p-tokyo', { item_id: TOKYO, name: 'Sushi Nami', neighborhood: 'Yurakucho', city: 'Tokyo', created_at: '2026-12-01T09:00:00.000Z' })],
    });
    await understand(job, t.deps);
    expect(t.calls[0].places?.map((entry) => entry.name)).toEqual(['Sushi Nami', FAKE_STEAK.name]);
  });
});

describe('understand: the same place in a second save', () => {
  it('shares the first save’s merge_id and takes its position', async () => {
    const t = setup({ places: [place('p-steak', { merge_id: MERGE, lat: 13.7301, lng: 100.5812, geocode_status: 'found' })] });
    await understand(job, t.deps);
    expect(t.mine()).toHaveLength(1);
    expect(t.mine()[0]).toMatchObject({ name: FAKE_STEAK.name, merge_id: MERGE, lat: 13.7301, lng: 100.5812, geocode_status: 'found' });
    // The first save's row is not touched.
    expect(t.store.table('places').find((row) => row.id === 'p-steak')).toMatchObject({ item_id: FIRST, merge_id: MERGE });
  });

  it('waits to be found with it when the first has not been found yet', async () => {
    const t = setup({ places: [place('p-steak', { merge_id: MERGE })] });
    await understand(job, t.deps);
    expect(t.mine()[0]).toMatchObject({ merge_id: MERGE, lat: null, lng: null, geocode_status: 'pending' });
  });

  it('is its own place when the person has nothing like it', async () => {
    const t = setup({ places: [place('p-tokyo', { item_id: TOKYO, name: 'Sushi Nami', neighborhood: 'Yurakucho', city: 'Tokyo' })] });
    await understand(job, t.deps);
    const [row] = t.mine();
    expect(row.merge_id).toMatch(uuid);
    expect(row.merge_id).not.toBe('p-tokyo');
    expect(row).toMatchObject({ lat: null, lng: null, geocode_status: 'pending' });
  });

  it('never stores what the model said about it beyond the place itself', async () => {
    const t = setup({ places: [place('p-steak', { merge_id: MERGE })] });
    await understand(job, t.deps);
    expect(Object.keys(t.mine()[0]).sort()).toEqual(['address', 'city', 'geocode_status', 'id', 'item_id', 'lat', 'lng', 'merge_id', 'name', 'neighborhood', 'note', 'ord', 't_seconds', 'user_edited', 'user_id']);
  });

  it('stays joined when the save is written again', async () => {
    const t = setup({ places: [place('p-steak', { merge_id: MERGE, lat: 13.7301, lng: 100.5812, geocode_status: 'found' })] });
    await understand(job, t.deps);
    expect(await t.rewrite('For the anniversary.')).toMatchObject({ status: 'ready' });
    expect(t.mine()).toHaveLength(1);
    expect(t.mine()[0]).toMatchObject({ merge_id: MERGE, lat: 13.7301, lng: 100.5812, geocode_status: 'found' });
  });

  it('stays joined on a rewrite even when the model no longer says so', async () => {
    let asked = 0;
    const t = setup({ places: [place('p-steak', { merge_id: MERGE })] }, (_input, raw) => {
      asked += 1;
      return asked === 1 ? raw : { ...raw, places: (raw.places as Row[]).map((entry) => ({ ...entry, same_as: null })) };
    });
    await understand(job, t.deps);
    await t.rewrite('Again.');
    expect(asked).toBe(2);
    expect(t.mine()[0].merge_id).toBe(MERGE);
  });

  it('keeps its own merge_id and position across a rewrite when it is nobody else’s', async () => {
    const t = setup();
    await understand(job, t.deps);
    const before = t.mine()[0].merge_id;
    Object.assign(t.mine()[0], { lat: 13.73, lng: 100.58, geocode_status: 'found' });
    await t.rewrite('Again.');
    expect(t.mine()[0]).toMatchObject({ merge_id: before, lat: 13.73, lng: 100.58, geocode_status: 'found' });
  });
});

describe('understand: a passing mention', () => {
  it('makes no place', async () => {
    const t = setup({}, (_input, raw) => ({ ...raw, places: (raw.places as Row[]).map((entry) => ({ ...entry, about: false })) }));
    await understand(job, t.deps);
    expect(t.mine()).toEqual([]);
  });

  it('makes no place for the screenshot of Scribe that shows the restaurant’s name', async () => {
    const t = setup({ items: [item({ type: 'screenshot', raw_text: 'Scribe\nApp Notes\nEmber & Oak Steakhouse\nThe pin for this place shows twice.', original_width: 1200, original_height: 2600 }), item({ id: FIRST })] });
    await understand(job, t.deps);
    expect(t.mine()).toEqual([]);
  });
});

describe('understand again: places the person edited', () => {
  const own = (over: Row = {}) => place('p-own', { item_id: ITEM, merge_id: 'own-merge', ...over });

  it('are kept as they are: a renamed place keeps its name', async () => {
    const t = setup({ places: [own({ name: 'The steak place', user_edited: true, lat: 13.73, lng: 100.58, geocode_status: 'found' })] });
    await t.rewrite('Again.');
    expect(t.mine()).toEqual([expect.objectContaining({ id: 'p-own', name: 'The steak place', user_edited: true, lat: 13.73, lng: 100.58 })]);
  });

  it('are kept as they are: a removed place stays removed and is not made again', async () => {
    const t = setup({ places: [own({ removed_at: '2026-12-29T12:00:00.000Z' })] });
    await t.rewrite('Again.');
    expect(t.mine()).toEqual([expect.objectContaining({ id: 'p-own', removed_at: '2026-12-29T12:00:00.000Z' })]);
  });

  it('are still replaced when nothing was edited', async () => {
    const t = setup({ places: [own({ name: 'A name from an earlier read' })] });
    await t.rewrite('Again.');
    expect(t.mine().map((row) => row.name)).toEqual([FAKE_STEAK.name]);
  });

  it('do not stop another save’s places being written', async () => {
    const t = setup({ places: [place('p-steak', { merge_id: MERGE, lat: 13.74, lng: 100.59, geocode_status: 'found', user_edited: true })] });
    await understand(job, t.deps);
    expect(t.mine()).toHaveLength(1);
    expect(t.mine()[0].merge_id).toBe(MERGE);
    // The edit is the other save's: this one's row is the model's own, and a later rewrite may replace it.
    expect(t.mine()[0].user_edited ?? false).toBe(false);
  });
});

describe('the clean-up of places saved before M11', () => {
  const seed = () => ({
    places: [
      place('p1', { item_id: FIRST, lat: 13.7301, lng: 100.5812, geocode_status: 'found', created_at: '2026-12-20T10:00:00.000Z' }),
      place('p2', { item_id: ITEM, name: 'Ember and Oak Steakhouse', created_at: '2026-12-21T10:00:00.000Z' }),
      place('p3', { item_id: TOKYO, lat: 13.9, lng: 100.4, geocode_status: 'approximate', created_at: '2026-12-22T10:00:00.000Z' }),
      place('p4', { item_id: TOKYO, name: 'Sushi Nami', neighborhood: 'Yurakucho', city: 'Tokyo' }),
      place('p5', { user_id: OTHER, created_at: '2026-12-19T10:00:00.000Z' }),
    ],
  });

  it('only says what it would do unless told to write', async () => {
    const t = setup(seed());
    const before = JSON.stringify(t.store.table('places'));
    const result = await mergeSavedPlaces(t.deps.db, USER, { write: false });
    expect(result).toEqual([expect.objectContaining({ name: FAKE_STEAK.name, merge_id: 'p1', ids: ['p1', 'p2', 'p3'] })]);
    expect(JSON.stringify(t.store.table('places'))).toBe(before);
  });

  it('joins the person’s rows and gives them one position, and touches nobody else’s', async () => {
    const t = setup(seed());
    await mergeSavedPlaces(t.deps.db, USER, { write: true });
    const rows = t.store.table('places');
    for (const id of ['p1', 'p2', 'p3']) expect(rows.find((row) => row.id === id)).toMatchObject({ merge_id: 'p1', lat: 13.7301, lng: 100.5812, geocode_status: 'found' });
    expect(rows.find((row) => row.id === 'p4')).toMatchObject({ merge_id: 'p4', geocode_status: 'pending' });
    expect(rows.find((row) => row.id === 'p5')).toMatchObject({ merge_id: 'p5', user_id: OTHER, lat: null });
    // Every write names the owner.
    const writes = t.store.log.filter((entry) => entry.op === 'update' && entry.table === 'places');
    expect(writes.length).toBeGreaterThan(0);
    expect(writes.every((entry) => (entry.filter as Row).user_id === USER)).toBe(true);
  });

  it('has nothing left to do on a second run', async () => {
    const t = setup(seed());
    await mergeSavedPlaces(t.deps.db, USER, { write: true });
    expect(await mergeSavedPlaces(t.deps.db, USER, { write: true })).toEqual([]);
  });
});

// ---------------------------------------------------------------- review round 1

/** The model's answer with nothing said about which place it is: as when the other save was not there to be shown. */
const silent = (_input: UnderstandCall, raw: Record<string, unknown>) => ({ ...raw, places: (raw.places as Row[]).map((entry) => ({ ...entry, same_as: null })) });
const LOCATED = { lat: 13.7301, lng: 100.5812, geocode_status: 'found' };

describe('understand: the same place in two saves read at the same moment', () => {
  it('joins the other save’s place when it was written while the model was reading this one', async () => {
    // The other save's place is not there when the known places are read, and is when these are stored.
    const t = setup({}, (input, raw) => {
      expect(input.places ?? []).toEqual([]);
      t.store.table('places').push(place('p-steak', { merge_id: MERGE, ...LOCATED }));
      return raw;
    });
    await understand(job, t.deps);
    expect(t.mine()).toHaveLength(1);
    expect(t.mine()[0]).toMatchObject({ merge_id: MERGE, ...LOCATED });
  });

  it('joins a place of the same name and neighbourhood when the model leaves it unsaid', async () => {
    const t = setup({ places: [place('p-steak', { merge_id: MERGE, name: 'ember and oak steakhouse', neighborhood: 'Thonglor, Bangkok', city: null })] }, silent);
    await understand(job, t.deps);
    expect(t.mine()[0]).toMatchObject({ merge_id: MERGE, geocode_status: 'pending' });
  });

  it('does not join a namesake in another city, or one with no neighbourhood or city to go by', async () => {
    const elsewhere = setup({ places: [place('p-steak', { merge_id: MERGE, city: 'Chiang Mai' })] }, silent);
    await understand(job, elsewhere.deps);
    expect(elsewhere.mine()[0].merge_id).not.toBe(MERGE);

    const bare = setup({ places: [place('p-steak', { merge_id: MERGE, neighborhood: null, city: null })] }, (_input, raw) => ({
      ...raw,
      places: (raw.places as Row[]).map((entry) => ({ ...entry, same_as: null, neighborhood: null, city: null })),
    }));
    await understand(job, bare.deps);
    expect(bare.mine()[0].merge_id).not.toBe(MERGE);
  });

  it('does not join a place the person removed, another person’s, or one of a save in the trash', async () => {
    for (const over of [{ removed_at: '2026-12-28T12:00:00.000Z' }, { user_id: OTHER }]) {
      const t = setup({ places: [place('p-steak', { merge_id: MERGE, ...over })] }, silent);
      await understand(job, t.deps);
      expect(t.mine()[0].merge_id).not.toBe(MERGE);
    }
    const t = setup({ items: [item(), item({ id: FIRST, deleted_at: '2026-12-29T12:00:00.000Z' })], places: [place('p-steak', { merge_id: MERGE })] }, silent);
    await understand(job, t.deps);
    expect(t.mine()[0].merge_id).not.toBe(MERGE);
  });

  it('prefers what the model said, then what the place was before a rewrite, to a place of the same name', async () => {
    const other = 'bbbbbbbb-0000-4000-8000-000000000002';
    const t = setup({
      places: [place('p-steak', { merge_id: MERGE }), place('p-stray', { item_id: TOKYO, merge_id: other, created_at: '2026-12-01T10:00:00.000Z' })],
    });
    await understand(job, t.deps);
    // The model is shown the most recently saved first and says the place is that one.
    expect(t.mine()[0].merge_id).toBe(t.calls[0].places![0].merge_id);
  });

  it('settles on one place when both saves stored theirs at once: the later row joins the earlier', async () => {
    // The other job's row lands after this one looked and before it wrote. It was written first, so this one joins it.
    const t = setup({}, undefined, {
      beforeInsert: (table) => void table.push(place('p-steak', { merge_id: MERGE, ...LOCATED, created_at: '2026-12-29T15:59:59.990Z' })),
    });
    await understand(job, t.deps);
    expect(t.mine()).toHaveLength(1);
    expect(t.mine()[0]).toMatchObject({ merge_id: MERGE, ...LOCATED });
  });

  it('keeps its own place when its row was the first written: the other save joins this one', async () => {
    const t = setup({}, undefined, {
      beforeInsert: (table) => void table.push(place('p-steak', { merge_id: MERGE, created_at: '2026-12-29T16:00:00.010Z' })),
    });
    await understand(job, t.deps);
    expect(t.mine()[0].merge_id).not.toBe(MERGE);
    expect(t.mine()[0].merge_id).toMatch(uuid);
  });
});

describe('understand: the places the person already has, of saves that are still theirs to see', () => {
  it('leaves out the places of a save in the trash and of a save that failed', async () => {
    const t = setup({
      items: [item(), item({ id: FIRST, deleted_at: '2026-12-29T12:00:00.000Z' }), item({ id: TOKYO, status: 'failed' })],
      places: [place('p-steak', { merge_id: MERGE }), place('p-tokyo', { item_id: TOKYO, name: 'Sushi Nami', neighborhood: 'Yurakucho', city: 'Tokyo' })],
    });
    await understand(job, t.deps);
    expect(t.calls[0].places ?? []).toEqual([]);
    expect(t.mine()[0].merge_id).not.toBe(MERGE);
  });

  it('keeps the places of a save that is still being read', async () => {
    const t = setup({ items: [item(), item({ id: FIRST, status: 'understanding' })], places: [place('p-steak', { merge_id: MERGE })] });
    await understand(job, t.deps);
    expect(t.calls[0].places).toEqual([{ merge_id: MERGE, name: FAKE_STEAK.name, neighborhood: 'Thonglor', city: 'Bangkok' }]);
  });
});

describe('understand again: an edit that lands while the places are being stored', () => {
  const own = (id: string, over: Row = {}) => place(id, { item_id: ITEM, merge_id: `${id}-merge`, ...over });
  const two = (_input: UnderstandCall, raw: Record<string, unknown>) => ({ ...raw, places: [...(raw.places as Row[]), { name: 'Sushi Nami', neighborhood: 'Yurakucho', city: 'Tokyo', address: null, note: null, at: null, about: true, same_as: null }] });

  it('a rename is kept, and the place is not written a second time', async () => {
    const t = setup({ places: [own('p-own')] }, undefined, {
      beforeRemove: (table) => void Object.assign(table.find((row) => row.id === 'p-own')!, { name: 'The steak place', user_edited: true }),
    });
    await t.rewrite('Again.');
    expect(t.mine()).toEqual([expect.objectContaining({ id: 'p-own', name: 'The steak place', user_edited: true, merge_id: 'p-own-merge' })]);
  });

  it('a removal is kept, and the place does not come back', async () => {
    const t = setup({ places: [own('p-own')] }, undefined, {
      beforeRemove: (table) => void Object.assign(table.find((row) => row.id === 'p-own')!, { removed_at: '2026-12-29T15:59:59.000Z' }),
    });
    await t.rewrite('Again.');
    expect(t.mine()).toEqual([expect.objectContaining({ id: 'p-own', removed_at: '2026-12-29T15:59:59.000Z' })]);
  });

  it('the save’s other places are still written, once each', async () => {
    const t = setup({ places: [own('p-own'), own('p-nami', { ord: 1, name: 'Sushi Nami', neighborhood: 'Yurakucho', city: 'Tokyo' })] }, two, {
      beforeRemove: (table) => void Object.assign(table.find((row) => row.id === 'p-own')!, { name: 'The steak place', user_edited: true }),
    });
    await t.rewrite('Again.');
    expect(t.mine().map((row) => [row.name, row.merge_id]).sort()).toEqual([
      ['Sushi Nami', 'p-nami-merge'],
      ['The steak place', 'p-own-merge'],
    ]);
  });

  it('only rows nobody edited are deleted, and the filter says so', async () => {
    const t = setup({ places: [own('p-own')] });
    await t.rewrite('Again.');
    const removals = t.store.log.filter((entry) => entry.op === 'remove' && entry.table === 'places');
    expect(removals).toHaveLength(1);
    expect(removals[0].filter).toMatchObject({ item_id: ITEM, user_id: USER, user_edited: false, removed_at: null });
  });
});

describe('the clean-up, read by a person before it writes', () => {
  const seed = () => ({
    items: [
      item({ title: 'Back at the steak place' }),
      item({ id: FIRST, title: 'A steakhouse in Thonglor', captured_at: '2026-12-20T09:00:00.000Z' }),
      item({ id: TOKYO, title: null, deleted_at: '2026-12-28T09:00:00.000Z' }),
    ],
    places: [
      place('p1', { item_id: FIRST, ...LOCATED, created_at: '2026-12-20T10:00:00.000Z' }),
      place('p2', { item_id: ITEM, name: 'Ember and Oak Steakhouse', city: null, created_at: '2026-12-21T10:00:00.000Z' }),
      place('p3', { item_id: TOKYO, lat: 13.9, lng: 100.4, geocode_status: 'approximate', created_at: '2026-12-22T10:00:00.000Z' }),
      place('p4', { item_id: FIRST, name: 'Blue Bottle', neighborhood: 'Downtown', city: 'Oakland' }),
      place('p5', { item_id: ITEM, name: 'Blue Bottle', neighborhood: 'Downtown', city: 'San Francisco' }),
    ],
  });

  it('shows each row’s name, neighbourhood, city, position and save under the place it would become', async () => {
    const t = setup(seed());
    const lines = await describeMerges(t.deps.db, USER, await mergeSavedPlaces(t.deps.db, USER, { write: false }));
    expect(lines).toEqual([
      '  Ember & Oak Steakhouse · Thonglor · Bangkok: 3 rows become one place, found at 13.7301, 100.5812',
      '    stays    Ember & Oak Steakhouse · Thonglor · Bangkok · found at 13.7301, 100.5812 · in "A steakhouse in Thonglor"',
      '    joins    Ember and Oak Steakhouse · Thonglor · (no city) · not on the map · in "Back at the steak place"',
      '    joins    Ember & Oak Steakhouse · Thonglor · Bangkok · approximate at 13.9000, 100.4000, moves 27.2 km · in an untitled save (in the trash)',
      '  Same name, kept apart:',
      '    Blue Bottle · Downtown · Oakland · not on the map · in "A steakhouse in Thonglor"',
      '    Blue Bottle · Downtown · San Francisco · not on the map · in "Back at the steak place"',
    ]);
  });

  it('reads only the person’s own saves for it', async () => {
    const t = setup({ ...seed(), items: [...seed().items, item({ id: 'theirs', user_id: OTHER, title: 'Not yours' })] });
    await describeMerges(t.deps.db, USER, await mergeSavedPlaces(t.deps.db, USER, { write: false }));
    const reads = t.store.log.filter((entry) => entry.op === 'select' && entry.table === 'items' && !(entry.filter as Row).user_id);
    expect(reads).toEqual([]);
  });
});
