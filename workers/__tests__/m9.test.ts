// M9 on the server: the alert for a suggested reminder, deleting an account, and the sweeper's
// purge of what was deleted (PRD 6.10, 14, 3.5).
import { JOB_VERSION, type AccountJob } from '@scribe/shared/jobs';
import { describe, expect, it, vi } from 'vitest';

import { accountJob } from '../../supabase/functions/_shared/job-message';
import { LEAVE_GRACE_SECONDS, purgeAccount, runAccount } from '../src/pipeline/account';
import { alert } from '../src/pipeline/alert';
import type { PipelineDeps, Row } from '../src/pipeline/types';
import { createExpoPush, type PushMessage, type PushSender } from '../src/push';
import { DEVICE_STALE_DAYS, PURGE_AFTER_MINUTES, sweep } from '../src/sweeper-core';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OTHER = '11111111-2222-4333-8444-555555555555';
const ITEM = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const GONE = '3fa85f64-5717-4562-b3fc-2c963f66afa7';
const AREA = 'a0000001-0000-4000-8000-000000000000';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const REMINDER = 'd0000001-0000-4000-8000-000000000000';
const NOW = '2026-12-29T20:00:00.000Z';
const ASKED = '2026-12-29T19:59:30.000Z';
const BYTES = new Uint8Array([1]);
const TOKEN_A = 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]';
const TOKEN_B = 'ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]';

const hoursAgo = (hours: number) => new Date(Date.parse(NOW) - hours * 60 * 60 * 1000).toISOString();
const daysAgo = (days: number) => hoursAgo(days * 24);

// ------------------------------------------------------------------ the alert

describe('the alert for a suggested reminder', () => {
  const job = { job_id: JOB, item_id: ITEM, user_id: USER };

  function world(over: { reminder?: Row; settings?: Row; devices?: Row[] } = {}) {
    const store = memory({
      profiles: [{ id: USER, timezone: 'America/New_York', settings: { suggestions_on: true, ...over.settings } }],
      items: [{ id: ITEM, user_id: USER, type: 'note', title: 'Hot pot Saturday', deleted_at: null }],
      reminders: [{ id: REMINDER, user_id: USER, source_item_id: ITEM, title: 'Hot pot Saturday', due_date: '2027-01-02', due_time: '09:00:00', status: 'suggested', alerted_at: null, deleted_at: null, ...over.reminder }],
      devices: over.devices ?? [
        { id: 'dev-1', user_id: USER, push_token: TOKEN_A },
        { id: 'dev-2', user_id: USER, push_token: TOKEN_B },
        { id: 'dev-3', user_id: USER, push_token: null },
        { id: 'dev-9', user_id: OTHER, push_token: 'ExponentPushToken[zzzzzzzzzzzzzzzzzzzzzz]' },
      ],
    });
    const sent: PushMessage[][] = [];
    const push = vi.fn<PushSender>(async (messages) => {
      sent.push(messages);
      return messages.map((message) => ({ token: message.to, ok: true, gone: false }));
    });
    const deps = { db: store.db, push, now: () => NOW } as unknown as PipelineDeps;
    return { store, sent, push, deps };
  }

  it('goes once to each of the person’s phones, worded as the board is', async () => {
    const { store, sent, deps } = world();
    expect(await alert(job, deps)).toEqual({ sent: 2 });
    expect(sent).toHaveLength(1);
    expect(sent[0].map((message) => message.to)).toEqual([TOKEN_A, TOKEN_B]);
    expect(sent[0][0]).toMatchObject({
      title: 'Remind you Saturday morning?',
      body: 'Scribe found a date in the note you typed, “Hot pot Saturday.”',
      categoryId: 'suggestion',
      data: { kind: 'suggestion', reminderId: REMINDER, itemId: ITEM },
    });
    expect(store.table('reminders')[0].alerted_at).toBe(NOW);
  });

  it('is not sent twice when the stage runs again', async () => {
    const { push, deps } = world();
    await alert(job, deps);
    expect(await alert(job, deps)).toEqual({ sent: 0 });
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('is not sent once the person has added or dismissed the suggestion', async () => {
    for (const status of ['open', 'dismissed', 'done']) {
      const { push, deps } = world({ reminder: { status } });
      expect(await alert(job, deps)).toEqual({ sent: 0 });
      expect(push).not.toHaveBeenCalled();
    }
  });

  it('is not sent when suggestions are switched off', async () => {
    const { store, push, deps } = world({ settings: { suggestions_on: false } });
    expect(await alert(job, deps)).toEqual({ sent: 0 });
    expect(push).not.toHaveBeenCalled();
    expect(store.table('reminders')[0].alerted_at).toBeNull();
  });

  it('is not sent, and nothing is marked, when no phone has a token', async () => {
    const { store, push, deps } = world({ devices: [{ id: 'dev-3', user_id: USER, push_token: null }] });
    expect(await alert(job, deps)).toEqual({ sent: 0 });
    expect(push).not.toHaveBeenCalled();
    expect(store.table('reminders')[0].alerted_at).toBeNull();
  });

  it('forgets a token the push service says is gone', async () => {
    const { store, deps } = world();
    (deps as unknown as { push: PushSender }).push = async (messages) => messages.map((message) => ({ token: message.to, ok: message.to !== TOKEN_B, gone: message.to === TOKEN_B }));
    expect(await alert(job, deps)).toEqual({ sent: 1 });
    expect(store.table('devices').map((device) => device.push_token)).toEqual([TOKEN_A, null, null, 'ExponentPushToken[zzzzzzzzzzzzzzzzzzzzzz]']);
  });

  it('can be tried again when the push service could not be reached', async () => {
    const { store, deps } = world();
    (deps as unknown as { push: PushSender }).push = async () => {
      throw new Error('push failed with 503');
    };
    await expect(alert(job, deps)).rejects.toThrow('503');
    expect(store.table('reminders')[0].alerted_at).toBeNull();
  });

  it('leaves a row in the job log for a send, and one that says why when it failed', async () => {
    const sent = world();
    await alert(job, sent.deps);
    await alert(job, sent.deps);
    expect(sent.store.table('job_log')).toHaveLength(1);
    expect(sent.store.table('job_log')[0]).toMatchObject({ user_id: USER, item_id: ITEM, stage: 'alert', status: 'done' });

    const failed = world();
    (failed.deps as unknown as { push: PushSender }).push = async () => {
      throw new Error('push failed with 503');
    };
    await expect(alert(job, failed.deps)).rejects.toThrow('503');
    expect(failed.store.table('job_log')).toHaveLength(1);
    expect(failed.store.table('job_log')[0]).toMatchObject({ item_id: ITEM, stage: 'alert', status: 'failed', error: 'push failed with 503' });

    const off = world({ settings: { suggestions_on: false } });
    await alert(job, off.deps);
    expect(off.store.table('job_log')).toHaveLength(0);
  });

  it('does nothing without a push sender (a build with no push)', async () => {
    const { store, deps } = world();
    delete (deps as unknown as { push?: PushSender }).push;
    expect(await alert(job, deps)).toEqual({ sent: 0 });
    expect(store.table('reminders')[0].alerted_at).toBeNull();
  });
});

describe('the Expo push sender', () => {
  const message = (to: string): PushMessage => ({ to, title: 'Remind you Saturday morning?', body: 'Body.', sound: 'default', categoryId: 'suggestion', data: { kind: 'suggestion', reminderId: REMINDER, itemId: ITEM } });

  it('posts the messages and reads a ticket for each', async () => {
    const calls: { url: string; body: unknown }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ data: [{ status: 'ok', id: 'ticket-1' }, { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const results = await createExpoPush(fetchImpl)([message(TOKEN_A), message(TOKEN_B)]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://exp.host/--/api/v2/push/send');
    expect(calls[0].body).toEqual([message(TOKEN_A), message(TOKEN_B)]);
    expect(results).toEqual([
      { token: TOKEN_A, ok: true, gone: false },
      { token: TOKEN_B, ok: false, gone: true },
    ]);
  });

  it('throws when the service does not answer, naming only the status', async () => {
    const fetchImpl = (async () => new Response('secret detail', { status: 503 })) as unknown as typeof fetch;
    await expect(createExpoPush(fetchImpl)([message(TOKEN_A)])).rejects.toThrow('push failed with 503');
  });

  it('sends nothing for an empty list', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    expect(await createExpoPush(fetchImpl)([])).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------------------ deleting an account

function library() {
  const files: Record<string, Uint8Array> = {
    [`originals/${USER}/${ITEM}/original.jpg`]: BYTES,
    [`derived/${USER}/${ITEM}/thumb.jpg`]: BYTES,
    [`derived/${USER}/${ITEM}/page-001.jpg`]: BYTES,
    [`covers/${USER}/${AREA}/one.jpg`]: BYTES,
    [`audio/${USER}/${ITEM}/seg-0000.m4a`]: BYTES,
    [`originals/${OTHER}/${ITEM}/original.jpg`]: BYTES,
    [`covers/${OTHER}/${AREA}/one.jpg`]: BYTES,
  };
  const store = memory(
    {
      profiles: [
        { id: USER, delete_requested_at: ASKED },
        { id: OTHER, delete_requested_at: null },
      ],
      items: [
        { id: ITEM, user_id: USER, deleted_at: null },
        { id: 'theirs', user_id: OTHER, deleted_at: null },
      ],
      reminders: [{ id: REMINDER, user_id: USER, deleted_at: null }],
      devices: [
        { id: 'dev-1', user_id: USER, push_token: TOKEN_A, last_used_at: NOW },
        { id: 'dev-9', user_id: OTHER, push_token: null, last_used_at: NOW },
      ],
      job_log: [{ id: JOB, user_id: USER, stage: 'account', status: 'queued' }],
    },
    files,
  );
  return { store, files };
}

describe('deleting an account', () => {
  const job: AccountJob = { v: JOB_VERSION, kind: 'account', job_id: JOB, user_id: USER, requested_at: ASKED };
  const instant = { step: <T>(_name: string, run: () => Promise<T>) => run(), wait: vi.fn(async () => {}) };

  it('is built by the Edge Function in the shape the worker reads', () => {
    expect(accountJob(JOB, USER, ASKED)).toEqual(job);
  });

  it('waits out the Undo, then removes the files in all four buckets and the person', async () => {
    const { store, files } = library();
    const wait = vi.fn(async () => {});
    const result = await runAccount(job, async () => ({ db: store.db, now: () => NOW }) as unknown as PipelineDeps, { ...instant, wait });
    expect(wait).toHaveBeenCalledWith('leave-grace', LEAVE_GRACE_SECONDS);
    expect(LEAVE_GRACE_SECONDS).toBeGreaterThanOrEqual(15);
    expect(result).toEqual({ user_id: USER, status: 'removed' });
    expect(Object.keys(files).sort()).toEqual([`covers/${OTHER}/${AREA}/one.jpg`, `originals/${OTHER}/${ITEM}/original.jpg`]);
    expect(store.removed).toEqual([USER]);
    expect(store.table('items').map((row) => row.id)).toEqual(['theirs']);
    expect(store.table('devices').map((row) => row.id)).toEqual(['dev-9']);
    expect(store.table('profiles').map((row) => row.id)).toEqual([OTHER]);
    // Its own row let go of the person first, so it is still there as the record that this ran.
    expect(store.table('job_log')).toEqual([expect.objectContaining({ id: JOB, user_id: null, status: 'done' })]);
  });

  it('removes the files before the person, so a run that stops halfway can finish later', async () => {
    const { store } = library();
    await runAccount(job, async () => ({ db: store.db, now: () => NOW }) as unknown as PipelineDeps, instant);
    const order = store.log.map((entry) => entry.op);
    expect(order.lastIndexOf('discard')).toBeLessThan(order.indexOf('removeUser'));
  });

  it('stops when the person tapped Undo', async () => {
    const { store, files } = library();
    store.table('profiles')[0].delete_requested_at = null;
    const result = await runAccount(job, async () => ({ db: store.db, now: () => NOW }) as unknown as PipelineDeps, instant);
    expect(result).toEqual({ user_id: USER, status: 'kept' });
    expect(store.removed).toEqual([]);
    expect(Object.keys(files)).toHaveLength(7);
    expect(store.table('job_log')[0]).toMatchObject({ status: 'done' });
  });

  it('stops when this is an older request than the one on the account', async () => {
    const { store } = library();
    // Undo, then Delete again a little later: only the job that carries the newer moment may act.
    store.table('profiles')[0].delete_requested_at = '2026-12-29T19:59:50+00:00';
    expect((await runAccount(job, async () => ({ db: store.db, now: () => NOW }) as unknown as PipelineDeps, instant)).status).toBe('kept');
    expect(store.removed).toEqual([]);
  });

  it('reads the same moment whether the database writes it with Z or +00:00', async () => {
    const { store } = library();
    store.table('profiles')[0].delete_requested_at = '2026-12-29T19:59:30+00:00';
    expect((await runAccount(job, async () => ({ db: store.db, now: () => NOW }) as unknown as PipelineDeps, instant)).status).toBe('removed');
  });

  it('can run again after the person is gone and change nothing', async () => {
    const { store, files } = library();
    await purgeAccount(USER, { db: store.db });
    await purgeAccount(USER, { db: store.db });
    expect(store.removed).toEqual([USER, USER]);
    expect(Object.keys(files)).toHaveLength(2);
  });
});

// ------------------------------------------------------------------ the sweeper's purge

describe('the sweeper’s purge', () => {
  const KEPT_COVER = `${USER}/${AREA}/kept.jpg`;
  const ALT_COVER = `${USER}/${AREA}/alt.jpg`;
  const OLD_COVER = `${USER}/${AREA}/replaced.jpg`;
  const DEAD_AREA = 'a0000009-0000-4000-8000-000000000000';
  const PAINTING = 'a0000008-0000-4000-8000-000000000000';
  const STRAY = '99999999-0000-4000-8000-000000000000';

  function world() {
    const files: Record<string, Uint8Array> = {
      [`originals/${USER}/${ITEM}/original.jpg`]: BYTES,
      [`derived/${USER}/${ITEM}/thumb.jpg`]: BYTES,
      [`originals/${USER}/${GONE}/original.pdf`]: BYTES,
      [`derived/${USER}/${GONE}/thumb.jpg`]: BYTES,
      [`derived/${USER}/${GONE}/page-001.jpg`]: BYTES,
      [`audio/${USER}/${GONE}/seg-0000.m4a`]: BYTES,
      [`originals/${USER}/recent/original.jpg`]: BYTES,
      [`covers/${KEPT_COVER}`]: BYTES,
      [`covers/${ALT_COVER}`]: BYTES,
      [`covers/${OLD_COVER}`]: BYTES,
      [`covers/${USER}/${DEAD_AREA}/one.jpg`]: BYTES,
      [`covers/${USER}/${PAINTING}/fresh.jpg`]: BYTES,
      [`derived/${USER}/${STRAY}/thumb.jpg`]: BYTES,
      [`originals/${OTHER}/theirs/original.jpg`]: BYTES,
    };
    const store = memory(
      {
        profiles: [
          { id: USER, delete_requested_at: null },
          { id: OTHER, delete_requested_at: null },
        ],
        items: [
          { id: ITEM, user_id: USER, type: 'photo', status: 'ready', deleted_at: null },
          { id: GONE, user_id: USER, type: 'document', status: 'ready', deleted_at: hoursAgo(3) },
          { id: 'recent', user_id: USER, type: 'photo', status: 'ready', deleted_at: hoursAgo(0.2) },
          { id: 'theirs', user_id: OTHER, type: 'photo', status: 'ready', deleted_at: null },
        ],
        areas: [
          { id: AREA, user_id: USER, cover_path: KEPT_COVER, cover_alternates: [ALT_COVER], cover_status: 'ready', deleted_at: null },
          { id: DEAD_AREA, user_id: USER, cover_path: `${USER}/${DEAD_AREA}/one.jpg`, cover_alternates: [], cover_status: 'ready', deleted_at: hoursAgo(30) },
          { id: PAINTING, user_id: USER, cover_path: null, cover_alternates: [], cover_status: 'painting', deleted_at: null },
        ],
        reminders: [
          { id: 'r-live', user_id: USER, deleted_at: null },
          { id: 'r-gone', user_id: USER, deleted_at: hoursAgo(2) },
        ],
        conversations: [
          { id: 'c-live', user_id: USER, deleted_at: null },
          { id: 'c-gone', user_id: USER, deleted_at: hoursAgo(2) },
        ],
        devices: [
          { id: 'dev-live', user_id: USER, last_used_at: daysAgo(3), created_at: daysAgo(200) },
          { id: 'dev-stale', user_id: USER, last_used_at: daysAgo(DEVICE_STALE_DAYS + 1), created_at: daysAgo(200) },
          { id: 'dev-never', user_id: USER, last_used_at: null, created_at: daysAgo(DEVICE_STALE_DAYS + 1) },
          { id: 'dev-new', user_id: USER, last_used_at: null, created_at: daysAgo(1) },
        ],
        recording_segments: [],
        job_log: [],
      },
      files,
    );
    return { store, files, run: () => sweep({ db: store.db, now: () => NOW }) };
  }

  it('gives a deleted thing an hour before it goes for good', () => {
    expect(PURGE_AFTER_MINUTES).toBe(60);
  });

  it('removes saves deleted more than an hour ago, with every file they had', async () => {
    const { store, files, run } = world();
    const result = await run();
    expect(store.table('items').map((row) => row.id).sort()).toEqual([ITEM, 'recent', 'theirs'].sort());
    for (const key of Object.keys(files)) expect(key).not.toContain(`/${GONE}/`);
    expect(files[`originals/${USER}/${ITEM}/original.jpg`]).toBeDefined();
    expect(files[`originals/${USER}/recent/original.jpg`]).toBeDefined();
    expect(result.purged).toBe(4);
  });

  it('removes deleted Areas with their covers, and deleted reminders and conversations', async () => {
    const { store, files, run } = world();
    await run();
    expect(store.table('areas').map((row) => row.id).sort()).toEqual([AREA, PAINTING].sort());
    expect(files[`covers/${USER}/${DEAD_AREA}/one.jpg`]).toBeUndefined();
    expect(store.table('reminders').map((row) => row.id)).toEqual(['r-live']);
    expect(store.table('conversations').map((row) => row.id)).toEqual(['c-live']);
  });

  it('removes covers no Area points at any more, but never while one is being painted', async () => {
    const { files, run } = world();
    await run();
    expect(files[`covers/${KEPT_COVER}`]).toBeDefined();
    expect(files[`covers/${ALT_COVER}`]).toBeDefined();
    expect(files[`covers/${OLD_COVER}`]).toBeUndefined();
    expect(files[`covers/${USER}/${PAINTING}/fresh.jpg`]).toBeDefined();
  });

  it('removes folders whose save no longer exists, and leaves other people’s alone', async () => {
    const { files, run } = world();
    const result = await run();
    expect(files[`derived/${USER}/${STRAY}/thumb.jpg`]).toBeUndefined();
    expect(files[`originals/${OTHER}/theirs/original.jpg`]).toBeDefined();
    expect(result.files).toBe(2);
  });

  it('removes a phone’s row once nothing has used it for 90 days', async () => {
    const { store, run } = world();
    const result = await run();
    expect(store.table('devices').map((row) => row.id)).toEqual(['dev-live', 'dev-new']);
    expect(result.devices).toBe(2);
  });

  it('finishes an account deletion whose job never ran', async () => {
    const { store, files, run } = world();
    store.table('profiles')[1].delete_requested_at = hoursAgo(2);
    const result = await run();
    expect(result.accounts).toBe(1);
    expect(store.removed).toEqual([OTHER]);
    expect(files[`originals/${OTHER}/theirs/original.jpg`]).toBeUndefined();
  });

  it('leaves an account whose Undo may still be on screen', async () => {
    const { store, run } = world();
    store.table('profiles')[1].delete_requested_at = hoursAgo(0.5);
    expect((await run()).accounts).toBe(0);
    expect(store.removed).toEqual([]);
  });

  it('can run twice and change nothing the second time', async () => {
    const { run } = world();
    await run();
    expect(await run()).toEqual({ audio_deleted: 0, closed: 0, removed: 0, shown: 0, accounts: 0, purged: 0, files: 0, devices: 0 });
  });
});
