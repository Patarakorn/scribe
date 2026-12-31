// M14 and M15 together in the daily sweeper.
//
// M15 removes a save the share card made whose picture never arrived, after three hours. M14
// shows again a save that is out of the Areas behind nothing, after an hour. They meet at a card's
// save that is hidden: the person can make one a page from the app ("Add to this save" on it), and
// the save it is a page of can then go. The order is chosen: what can never be read is removed
// first, so it is never shown in an Area as a save that will not be read; what did arrive is left
// to M14's pass like any other page.
import { describe, expect, it } from 'vitest';

import type { Row } from '../src/pipeline/types';
import { CARD_PICTURE_AFTER_HOURS, STRANDED_AFTER_MINUTES, sweep } from '../src/sweeper-core';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const DEVICE = 'd0000001-0000-4000-8000-000000000000';
const FUN = 'a0000003-0000-4000-8000-000000000000';
const NOW = '2026-12-30T20:00:00.000Z';
const minutesAgo = (minutes: number) => new Date(Date.parse(NOW) - minutes * 60_000).toISOString();
const hoursAgo = (hours: number) => minutesAgo(hours * 60);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0]);
const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66c0${String(n).padStart(2, '0')}`;

/** A card's picture whose file never came, hidden as a page of a save that is there. */
const PAGE_NO_FILE = id(1);
/** A card's picture whose file never came, hidden behind a save deleted long ago. */
const ORPHAN_NO_FILE = id(2);
/** A card's picture whose file never came, hidden behind nothing at all. */
const STRANDED_NO_FILE = id(3);
/** A card's picture that arrived and was read, hidden behind nothing. */
const ARRIVED = id(4);
/** The app's own picture, still waiting for its file, hidden behind nothing. */
const APP_WAITING = id(5);
/** A card's picture with no file, hidden behind nothing, not yet three hours old. */
const YOUNG_NO_FILE = id(6);
/** The save PAGE_NO_FILE is a page of. */
const GUIDE = id(7);
/** The save ORPHAN_NO_FILE was a page of, deleted long ago. */
const GONE = id(8);

const save = (itemId: string, over: Row = {}): Row => ({
  id: itemId,
  user_id: USER,
  type: 'photo',
  status: 'queued',
  error: null,
  hidden_in_areas: true,
  original_path: `${USER}/${itemId}/original.jpg`,
  original_mime: 'image/jpeg',
  thumb_path: `${USER}/${itemId}/thumb.jpg`,
  source_url: null,
  triage: { areas: [{ area_id: FUN, confidence: 0.9 }] },
  card_device_id: DEVICE,
  captured_at: hoursAgo(5),
  created_at: hoursAgo(5),
  deleted_at: null,
  ...over,
});
const page = (parent: string, child: string): Row => ({ id: `${parent.slice(0, 30)}${child.slice(-6)}`, user_id: USER, parent_item_id: parent, child_item_id: child, kind: 'combined', status: 'accepted', in_guide: true });

function world() {
  const files: Record<string, Uint8Array> = {};
  for (const itemId of [PAGE_NO_FILE, ORPHAN_NO_FILE, STRANDED_NO_FILE, ARRIVED, APP_WAITING, YOUNG_NO_FILE]) files[`derived/${USER}/${itemId}/thumb.jpg`] = JPEG;
  files[`originals/${USER}/${ARRIVED}/original.jpg`] = JPEG;
  const store = memory(
    {
      profiles: [{ id: USER, delete_requested_at: null }],
      items: [
        save(GUIDE, { type: 'document', status: 'ready', hidden_in_areas: false, card_device_id: null, original_path: null, original_mime: null, thumb_path: null }),
        save(GONE, { type: 'document', status: 'ready', hidden_in_areas: false, card_device_id: null, original_path: null, original_mime: null, thumb_path: null, deleted_at: hoursAgo(4) }),
        save(PAGE_NO_FILE),
        save(ORPHAN_NO_FILE),
        save(STRANDED_NO_FILE),
        save(ARRIVED, { status: 'ready' }),
        save(APP_WAITING, { card_device_id: null }),
        save(YOUNG_NO_FILE, { created_at: hoursAgo(2), captured_at: hoursAgo(2) }),
      ],
      item_relations: [page(GUIDE, PAGE_NO_FILE), page(GONE, ORPHAN_NO_FILE)],
      item_areas: [{ item_id: GUIDE, area_id: FUN, user_id: USER, assigned_by: 'ai' }],
      item_goals: [],
      areas: [{ id: FUN, user_id: USER, name: 'Fun', emoji: '🎉', sort: 0, deleted_at: null }],
      job_log: [{ id: 'j-arrived', user_id: USER, item_id: ARRIVED, stage: 'ingest', status: 'done' }],
      reminders: [],
      conversations: [],
      devices: [],
      recording_segments: [],
      corrections: [],
    },
    files,
  );
  const row = (itemId: string) => store.table('items').find((entry) => entry.id === itemId);
  return { store, files, row, run: () => sweep({ db: store.db, now: () => NOW }) };
}

describe('the sweeper, where M14’s pass and M15’s meet', () => {
  it('waits longer before removing a card’s picture than before showing a hidden save', () => {
    // So a card's save that could be shown and removed is always old enough for M14 first: the
    // order of the two passes, not their times, decides what happens to it.
    expect(CARD_PICTURE_AFTER_HOURS * 60).toBeGreaterThan(STRANDED_AFTER_MINUTES);
  });

  it('removes a card’s picture that never arrived, though it is hidden: it is never shown first', async () => {
    const t = world();
    const result = await t.run();
    for (const itemId of [PAGE_NO_FILE, ORPHAN_NO_FILE, STRANDED_NO_FILE]) {
      expect(t.row(itemId), itemId).toBeUndefined();
      expect(t.files[`derived/${USER}/${itemId}/thumb.jpg`], itemId).toBeUndefined();
    }
    // Nothing of them was filed on the way out. (Of what M14 showed, only what was read is filed:
    // a save is filed when its read ends.)
    expect(t.store.table('item_areas').map((entry) => entry.item_id).sort()).toEqual([GUIDE, ARRIVED].sort());
    expect(result.removed).toBe(3);
  });

  it('shows again a card’s picture that did arrive, as M14 shows any save hidden behind nothing', async () => {
    const t = world();
    const result = await t.run();
    expect(t.row(ARRIVED)?.hidden_in_areas).toBe(false);
    expect(t.store.table('item_areas').filter((entry) => entry.item_id === ARRIVED).map((entry) => entry.area_id)).toEqual([FUN]);
    // And the app's own save that is still waiting for its file: shown, never removed. The card's
    // rule is for the card's saves alone; the app's outbox still has that picture.
    expect(t.row(APP_WAITING)?.hidden_in_areas).toBe(false);
    expect(t.row(APP_WAITING)?.deleted_at).toBeNull();
    // The third shown is the card's picture not yet three hours old, below.
    expect(result.shown).toBe(3);
  });

  it('leaves a card’s picture whose address may still be used, even hidden behind nothing for over an hour', async () => {
    // M14 would show it. It is shown: the file can still arrive, and if it does not, the next
    // day's pass removes it. What is not done is remove it before its three hours.
    const t = world();
    await t.run();
    expect(t.row(YOUNG_NO_FILE)?.deleted_at).toBeNull();
    expect(t.row(YOUNG_NO_FILE)?.hidden_in_areas).toBe(false);
    expect(t.files[`derived/${USER}/${YOUNG_NO_FILE}/thumb.jpg`]).toBeDefined();
  });

  it('removes such a picture the next day, though M14 showed it meanwhile', async () => {
    const t = world();
    await t.run();
    const tomorrow = new Date(Date.parse(NOW) + 24 * 60 * 60_000).toISOString();
    const result = await sweep({ db: t.store.db, now: () => tomorrow });
    expect(t.row(YOUNG_NO_FILE)).toBeUndefined();
    expect(result.removed).toBe(1);
    expect(result.shown).toBe(0);
  });

  it('leaves the save a removed picture was a page of where it is', async () => {
    const t = world();
    await t.run();
    expect([t.row(GUIDE)?.deleted_at, t.row(GUIDE)?.hidden_in_areas]).toEqual([null, false]);
  });

  it('changes nothing the second time', async () => {
    const t = world();
    await t.run();
    const before = JSON.stringify(t.store.table('items'));
    expect(await t.run()).toEqual({ audio_deleted: 0, closed: 0, removed: 0, shown: 0, accounts: 0, purged: 0, files: 0, devices: 0 });
    expect(JSON.stringify(t.store.table('items'))).toBe(before);
  });
});
