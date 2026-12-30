// M15, after its first review: what the worker does with a picture the share card saved.
//
// The card has no session. Its picture goes to an address the server signed, and Storage checks
// only what the file was declared as, so the worker looks at the bytes before a model does. And a
// save the card made whose picture never arrived is taken away again after a few hours.
import { describe, expect, it, vi } from 'vitest';

import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { runPipeline } from '../src/pipeline/run';
import type { PipelineDeps, Row } from '../src/pipeline/types';
import { CARD_PICTURE_AFTER_HOURS, sweep } from '../src/sweeper-core';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OTHER = '11111111-2222-4333-8444-555555555555';
const ITEM = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const DEVICE = 'd0000001-0000-4000-8000-000000000000';
const NOW = '2026-12-29T20:00:00.000Z';
const hoursAgo = (hours: number) => new Date(Date.parse(NOW) - hours * 60 * 60 * 1000).toISOString();
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0]);
const text = (value: string) => new TextEncoder().encode(value);

const picture = (id: string, over: Row = {}): Row => ({
  id,
  user_id: USER,
  type: 'photo',
  status: 'queued',
  error: null,
  raw_text: null,
  context_note: null,
  title: null,
  title_edited: false,
  original_path: `${USER}/${id}/original.jpg`,
  original_mime: 'image/jpeg',
  original_name: 'IMG_0412.jpg',
  original_width: 1536,
  original_height: 2048,
  thumb_path: `${USER}/${id}/thumb.jpg`,
  source_url: null,
  triage: null,
  card_device_id: DEVICE,
  captured_at: hoursAgo(5),
  created_at: hoursAgo(5),
  deleted_at: null,
  ...over,
});

describe('a picture from the share card, before it is read', () => {
  function setup(bytes: Uint8Array, over: Row = {}) {
    const store = memory(
      {
        profiles: [{ id: USER, timezone: 'America/New_York', settings: { suggestions_on: true } }],
        areas: [],
        items: [picture(ITEM, { created_at: hoursAgo(0), captured_at: hoursAgo(0), ...over })],
        item_areas: [],
        job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'ingest', status: 'queued' }],
      },
      { [`originals/${USER}/${ITEM}/original.jpg`]: bytes },
    );
    const ai = createFakeAi();
    const read = vi.spyOn(ai, 'read');
    const deps: PipelineDeps = { db: store.db, ai, links: createFakeResolver(), now: () => NOW };
    const runner = { step: <T>(_name: string, fn: () => Promise<T>) => fn(), wait: async () => {} };
    const run = () => runPipeline({ job_id: JOB, item_id: ITEM, user_id: USER }, async () => deps, runner);
    return { ...store, run, read, saved: () => store.table('items').find((row) => row.id === ITEM)! };
  }

  it.each([
    ['a PDF', text('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>')],
    ['a PNG', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])],
    ['a HEIC', new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63])],
    ['a web page', text('<!doctype html><script>alert(1)</script>')],
    ['three megabytes of one letter', new Uint8Array(3_000_000).fill(0x41)],
    ['nothing', new Uint8Array(0)],
  ])('fails %s as not a picture, and no model sees it', async (_what, bytes) => {
    const t = setup(bytes);
    expect((await t.run()).status).toBe('failed');
    expect(t.saved()).toMatchObject({ status: 'failed', error: 'This isn’t a picture Scribe can read.', raw_text: null });
    expect(t.read).not.toHaveBeenCalled();
  });

  it('reads one that begins as a JPEG does', async () => {
    const t = setup(JPEG);
    expect((await t.run()).status).toBe('ready');
    expect(t.read).toHaveBeenCalledTimes(1);
  });

  it('is not what it does to a picture the app sent: that one came with a session', async () => {
    // The app converts on the phone and uploads as the person; what it stores is theirs to answer for.
    const t = setup(new Uint8Array([1, 2, 3]), { card_device_id: null });
    expect((await t.run()).status).toBe('ready');
    expect(t.read).toHaveBeenCalledTimes(1);
  });
});

describe('the sweeper and a card’s picture that never arrived', () => {
  const LEFT = '3fa85f64-5717-4562-b3fc-2c963f66af01';
  const FRESH = '3fa85f64-5717-4562-b3fc-2c963f66af02';
  const ARRIVED = '3fa85f64-5717-4562-b3fc-2c963f66af03';
  const QUEUED = '3fa85f64-5717-4562-b3fc-2c963f66af04';
  const APP = '3fa85f64-5717-4562-b3fc-2c963f66af05';
  const THEIRS = '3fa85f64-5717-4562-b3fc-2c963f66af06';
  const LINK = '3fa85f64-5717-4562-b3fc-2c963f66af07';
  const READ = '3fa85f64-5717-4562-b3fc-2c963f66af08';

  function world() {
    const files: Record<string, Uint8Array> = {
      [`derived/${USER}/${LEFT}/thumb.jpg`]: JPEG,
      [`derived/${USER}/${FRESH}/thumb.jpg`]: JPEG,
      [`derived/${USER}/${ARRIVED}/thumb.jpg`]: JPEG,
      [`originals/${USER}/${ARRIVED}/original.jpg`]: JPEG,
      [`derived/${USER}/${QUEUED}/thumb.jpg`]: JPEG,
      [`originals/${USER}/${QUEUED}/original.jpg`]: JPEG,
      [`derived/${OTHER}/${THEIRS}/thumb.jpg`]: JPEG,
      [`derived/${USER}/${READ}/thumb.jpg`]: JPEG,
      [`originals/${USER}/${READ}/original.jpg`]: JPEG,
    };
    const store = memory(
      {
        profiles: [
          { id: USER, delete_requested_at: null },
          { id: OTHER, delete_requested_at: null },
        ],
        items: [
          // Saved by the card five hours ago; the picture never came.
          picture(LEFT),
          // Saved a moment ago: its address still works.
          picture(FRESH, { created_at: hoursAgo(1), captured_at: hoursAgo(1) }),
          // The picture is there, and nobody said so yet: Scribe finishes it when it is next opened.
          picture(ARRIVED),
          // The picture is there and its read was queued.
          picture(QUEUED),
          // The app's own, waiting in its outbox for a connection. Not this sweep's.
          picture(APP, { card_device_id: null }),
          // Another person's, left the same way: removed too, as theirs.
          picture(THEIRS, { user_id: OTHER, original_path: `${OTHER}/${THEIRS}/original.jpg`, thumb_path: `${OTHER}/${THEIRS}/thumb.jpg` }),
          // A link the card saved has no file to wait for.
          picture(LINK, { type: 'article', original_path: null, original_mime: null, thumb_path: null, source_url: 'https://example.com/a' }),
          // Read long ago.
          picture(READ, { status: 'ready' }),
        ],
        item_areas: [
          { item_id: LEFT, area_id: 'a0000001-0000-4000-8000-000000000000', user_id: USER },
          { item_id: FRESH, area_id: 'a0000001-0000-4000-8000-000000000000', user_id: USER },
        ],
        job_log: [
          { id: 'j-triage', user_id: USER, item_id: LEFT, stage: 'triage', status: 'done' },
          { id: 'j-ingest', user_id: USER, item_id: QUEUED, stage: 'ingest', status: 'queued' },
        ],
        areas: [],
        reminders: [],
        conversations: [],
        devices: [],
        recording_segments: [],
      },
      files,
    );
    return { store, files, run: () => sweep({ db: store.db, now: () => NOW }) };
  }

  it('waits longer than the upload address lasts', () => {
    // Storage signs an upload address for two hours.
    expect(CARD_PICTURE_AFTER_HOURS).toBeGreaterThan(2);
    expect(CARD_PICTURE_AFTER_HOURS).toBeLessThanOrEqual(6);
  });

  it('removes the save and its thumbnail, so nothing is left to show a picture that is not there', async () => {
    const { store, files, run } = world();
    const result = await run();
    const left = store.table('items').map((row) => row.id);
    expect(left).not.toContain(LEFT);
    expect(left).not.toContain(THEIRS);
    expect(files[`derived/${USER}/${LEFT}/thumb.jpg`]).toBeUndefined();
    expect(files[`derived/${OTHER}/${THEIRS}/thumb.jpg`]).toBeUndefined();
    expect(result.removed).toBe(2);
  });

  it('names the owner in everything it removes', async () => {
    const { store, run } = world();
    await run();
    const removals = store.log.filter((entry) => entry.op === 'remove' && entry.table === 'items');
    expect(removals.map((entry) => entry.filter)).toEqual([
      { id: LEFT, user_id: USER, status: 'queued', deleted_at: null },
      { id: THEIRS, user_id: OTHER, status: 'queued', deleted_at: null },
    ]);
  });

  it('leaves a new one, one whose picture arrived, the app’s own, links and what was read', async () => {
    const { store, files, run } = world();
    await run();
    expect(store.table('items').map((row) => row.id).sort()).toEqual([FRESH, ARRIVED, QUEUED, APP, LINK, READ].sort());
    for (const id of [FRESH, ARRIVED, QUEUED, READ]) expect(files[`derived/${USER}/${id}/thumb.jpg`], id).toBeDefined();
    expect(files[`originals/${USER}/${ARRIVED}/original.jpg`]).toBeDefined();
  });

  it('removes the files before the row, so a run that stops halfway finds the save again', async () => {
    const { store, run } = world();
    await run();
    const order = store.log.filter((entry) => (entry.op === 'discard' && entry.table === 'derived') || (entry.op === 'remove' && entry.table === 'items')).map((entry) => entry.op);
    expect(order.slice(0, 2)).toEqual(['discard', 'remove']);
  });

  it('can run twice and change nothing the second time', async () => {
    const { run } = world();
    await run();
    expect(await run()).toEqual({ audio_deleted: 0, closed: 0, removed: 0, shown: 0, accounts: 0, purged: 0, files: 0, devices: 0 });
  });
});
