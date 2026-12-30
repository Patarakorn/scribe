// Cover art (PRD 6.4, 10.5): one picture when an Area gets its first save, four when the person
// asks for new ones, never more than ten generations a day, and never at the cost of the save.
import { describe, expect, it, vi } from 'vitest';

import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { firstCovers, regenerateCover } from '../src/pipeline/cover';
import { runPipeline } from '../src/pipeline/run';
import type { Ai, PipelineDeps, Row } from '../src/pipeline/types';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OTHER = '11111111-2222-4333-8444-555555555555';
const ITEM = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const FUN = 'a0000003-0000-4000-8000-000000000000';
const THEIRS = 'a0000009-0000-4000-8000-000000000000';
const NOW = '2026-12-24T15:00:30.000Z';
const DAY = '2026-12-24';
const job = { job_id: JOB, item_id: ITEM, user_id: USER };
const coverJob = { job_id: JOB, area_id: FUN, user_id: USER };

const area = (over: Row = {}): Row => ({
  id: FUN,
  user_id: USER,
  name: 'Fun',
  emoji: '🎈',
  created_by: 'user',
  cover_style: 'sketch',
  cover_path: null,
  cover_alternates: [],
  cover_status: 'none',
  cover_focus: null,
  cover_job_id: null,
  deleted_at: null,
  ...over,
});

function setup(seed: Record<string, Row[]> = {}, ai: Partial<Ai> = {}) {
  const store = memory({
    profiles: [{ id: USER, timezone: 'America/New_York', settings: {} }],
    areas: [area(), area({ id: THEIRS, user_id: OTHER, name: 'Secret Plans' })],
    items: [{ id: ITEM, user_id: USER, type: 'note', status: 'ready', title: 'Hot pot night groceries', raw_text: 'Hot pot.', created_at: '2026-12-24T15:00:00.000Z', captured_at: '2026-12-24T15:00:00.000Z', deleted_at: null }],
    item_areas: [{ item_id: ITEM, area_id: FUN, user_id: USER, assigned_by: 'ai' }],
    job_log: [],
    usage_daily: [],
    ...seed,
  });
  const fake = createFakeAi();
  const model: Ai = { ...fake, ...ai };
  const paint = vi.spyOn(model, 'paint');
  const deps: PipelineDeps = { db: store.db, ai: model, links: createFakeResolver(), now: () => NOW };
  const fun = () => store.table('areas').find((row) => row.id === FUN)!;
  const covers = () => Object.keys(store.files).filter((path) => path.startsWith('covers/'));
  return { store, deps, paint, fun, covers };
}

describe('the first cover', () => {
  it('paints one picture for an Area that has none, in the style the person chose', async () => {
    const t = setup();
    expect(await firstCovers(job, t.deps)).toEqual({ painted: 1 });

    expect(t.paint).toHaveBeenCalledTimes(1);
    const call = t.paint.mock.calls[0][0];
    expect(call.count).toBe(1);
    expect(call.prompt.toLowerCase()).toContain('ink');
    expect(t.covers()).toHaveLength(1);
    expect(t.covers()[0]).toMatch(new RegExp(`^covers/${USER}/${FUN}/[0-9a-f-]+\\.jpg$`));
    expect(t.fun()).toMatchObject({ cover_path: t.covers()[0].replace('covers/', ''), cover_status: 'ready', cover_style: 'sketch', cover_focus: 'center', cover_alternates: [], cover_job_id: null });
    expect(t.store.table('usage_daily')).toEqual([{ user_id: USER, day: DAY, cover_generations: 1 }]);
    const logged = t.store.table('job_log').find((row) => row.stage === 'cover')!;
    expect(logged).toMatchObject({ user_id: USER, item_id: ITEM, area_id: FUN, status: 'done', model: 'stand-in' });
  });

  it('lets Scribe choose the style for an Area it created itself', async () => {
    const t = setup({ areas: [area({ created_by: 'ai', cover_style: 'painting' })] }, { pickCover: async () => ({ raw: { subject: 'A paper lantern', style: 'print', focus: 'left' }, usage: { model: 'stand-in', input_tokens: 0, output_tokens: 0 } }) });
    await firstCovers(job, t.deps);
    expect(t.paint.mock.calls[0][0].prompt.toLowerCase()).toContain('poster');
    expect(t.fun()).toMatchObject({ cover_style: 'print', cover_focus: 'left', cover_status: 'ready' });
  });

  it('never paints over a cover that is there, and never twice for the same save', async () => {
    const covered = setup({ areas: [area({ cover_path: `${USER}/${FUN}/old.jpg`, cover_status: 'ready' })] });
    expect(await firstCovers(job, covered.deps)).toEqual({ painted: 0 });
    expect(covered.paint).not.toHaveBeenCalled();

    const t = setup();
    await firstCovers(job, t.deps);
    await firstCovers(job, t.deps);
    expect(t.paint).toHaveBeenCalledTimes(1);
    expect(t.covers()).toHaveLength(1);
    expect(t.store.table('usage_daily')[0].cover_generations).toBe(1);
  });

  it('leaves an Area alone while someone else is painting it, and picks its own work back up', async () => {
    const busy = setup({ areas: [area({ cover_status: 'painting', cover_job_id: 'another-job' })] });
    expect(await firstCovers(job, busy.deps)).toEqual({ painted: 0 });
    expect(busy.fun().cover_status).toBe('painting');

    // The same job again after a crash half way: the claim is its own, so it finishes.
    const mine = setup({ areas: [area({ cover_status: 'painting', cover_job_id: JOB })] });
    expect(await firstCovers(job, mine.deps)).toEqual({ painted: 1 });
    expect(mine.fun().cover_status).toBe('ready');
  });

  it('stops at ten generations a day', async () => {
    const t = setup({ usage_daily: [{ user_id: USER, day: DAY, cover_generations: 10 }] });
    expect(await firstCovers(job, t.deps)).toEqual({ painted: 0 });
    expect(t.paint).not.toHaveBeenCalled();
    expect(t.fun()).toMatchObject({ cover_status: 'none', cover_path: null, cover_job_id: null });
    expect(t.store.table('usage_daily')[0].cover_generations).toBe(10);
  });

  it('marks the cover failed, and never the save, when painting does not work', async () => {
    const t = setup({}, { paint: async () => Promise.reject(new Error('images request failed with 500')) });
    await expect(firstCovers(job, t.deps)).resolves.toEqual({ painted: 0 });
    expect(t.fun()).toMatchObject({ cover_status: 'failed', cover_path: null, cover_job_id: null });
    expect(t.store.table('items')[0].status).toBe('ready');
    expect(t.store.table('job_log').find((row) => row.stage === 'cover')).toMatchObject({ status: 'failed', area_id: FUN });
  });

  it('names the owner in everything it reads and writes', async () => {
    const t = setup({ item_areas: [{ item_id: ITEM, area_id: FUN, user_id: USER, assigned_by: 'ai' }, { item_id: ITEM, area_id: THEIRS, user_id: OTHER, assigned_by: 'ai' }] });
    await firstCovers(job, t.deps);
    for (const entry of t.store.log.filter((op) => ['areas', 'items', 'item_areas'].includes(op.table) && op.op !== 'insert')) {
      expect(entry.filter?.user_id, `${entry.op} ${entry.table}`).toBe(USER);
    }
    expect(t.store.table('areas').find((row) => row.id === THEIRS)).toMatchObject({ cover_status: 'none', cover_path: null });
    expect(t.covers().every((path) => path.startsWith(`covers/${USER}/`))).toBe(true);
  });

  it('runs once the save is ready, before the look for related saves, and cannot fail it', async () => {
    const t = setup({ items: [{ id: ITEM, user_id: USER, type: 'note', status: 'queued', error: null, raw_text: 'Trivia night with the team.', context_note: null, title: null, title_edited: false, original_path: null, original_mime: null, original_name: null, original_width: null, original_height: null, triage: null, captured_at: '2026-12-24T15:00:00.000Z', created_at: '2026-12-24T15:00:00.000Z', deleted_at: null }], job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'ingest', status: 'queued' }] });
    const names: string[] = [];
    const result = await runPipeline(job, async () => t.deps, { step: (name, run) => (names.push(name), run()), wait: async () => {} });
    expect(result.status).toBe('ready');
    // M13 adds the Area summary after them: it is a bonus too. M14 looks last for attachments that arrived late (a recording's),
    // and for a save this one was added to before it had been read.
    expect(names.slice(-5)).toEqual(['cover', 'relate', 'area-summary', 'attach-late', 'page-late']);
    expect(t.fun().cover_status).toBe('ready');

    const broken = setup({ job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'ingest', status: 'queued' }] });
    const failing = { step: <T,>(name: string, run: () => Promise<T>) => (name === 'cover' ? Promise.reject(new Error('step ran out of tries')) : run()), wait: async () => {}, isStageFailure: () => true };
    expect((await runPipeline(job, async () => broken.deps, failing)).status).toBe('ready');
    expect(broken.store.table('items')[0].status).toBe('ready');
  });
});

describe('Regenerate cover', () => {
  const claimed = (over: Row = {}) => area({ cover_path: `${USER}/${FUN}/old.jpg`, cover_status: 'painting', cover_job_id: JOB, ...over });
  const queued = { id: JOB, user_id: USER, area_id: FUN, item_id: null, stage: 'cover', status: 'queued' };

  it('paints four, makes the first the cover and keeps all four to choose from', async () => {
    const t = setup({ areas: [claimed()], job_log: [queued], usage_daily: [{ user_id: USER, day: DAY, cover_generations: 3 }] });
    expect(await regenerateCover(coverJob, t.deps)).toEqual({ status: 'ready' });
    expect(t.paint).toHaveBeenCalledTimes(1);
    expect(t.paint.mock.calls[0][0].count).toBe(4);
    expect(t.covers()).toHaveLength(4);
    const alternates = t.fun().cover_alternates as string[];
    expect(alternates).toHaveLength(4);
    expect(new Set(alternates).size).toBe(4);
    expect(t.fun()).toMatchObject({ cover_path: alternates[0], cover_status: 'ready', cover_job_id: null });
    // Counted once, when it was asked for (by `capture`), not again here.
    expect(t.store.table('usage_daily')[0].cover_generations).toBe(3);
    expect(t.store.table('job_log')[0]).toMatchObject({ status: 'done', model: 'stand-in' });
  });

  it('paints one picture when the Area has never had a cover', async () => {
    // Asked for by the app when a save is filed by hand into an Area with a plain cover.
    const t = setup({ areas: [claimed({ cover_path: null })], job_log: [queued] });
    expect(await regenerateCover(coverJob, t.deps)).toEqual({ status: 'ready' });
    expect(t.paint.mock.calls[0][0].count).toBe(1);
    expect(t.covers()).toHaveLength(1);
    expect(t.fun()).toMatchObject({ cover_status: 'ready', cover_job_id: null });
    expect(t.fun().cover_path).toBeTruthy();
    // Nothing to choose from until Regenerate cover is asked for.
    expect(t.fun().cover_alternates ?? []).toEqual([]);
  });

  it('does nothing for a job that no longer holds the claim', async () => {
    const t = setup({ areas: [claimed({ cover_job_id: 'a-newer-job' })], job_log: [queued] });
    expect(await regenerateCover(coverJob, t.deps)).toEqual({ status: 'skipped' });
    expect(t.paint).not.toHaveBeenCalled();
    const done = setup({ areas: [claimed({ cover_status: 'ready', cover_job_id: null })], job_log: [queued] });
    expect(await regenerateCover(coverJob, done.deps)).toEqual({ status: 'skipped' });
  });

  it('keeps the old cover when painting does not work', async () => {
    const t = setup({ areas: [claimed()], job_log: [queued] }, { paint: async () => Promise.reject(new Error('images request failed with 500')) });
    expect(await regenerateCover(coverJob, t.deps)).toEqual({ status: 'failed' });
    expect(t.fun()).toMatchObject({ cover_path: `${USER}/${FUN}/old.jpg`, cover_status: 'ready', cover_job_id: null });
    expect(t.store.table('job_log')[0].status).toBe('failed');
  });

  it('cannot be pointed at another person’s Area', async () => {
    const t = setup({ areas: [area({ id: THEIRS, user_id: OTHER, cover_status: 'painting', cover_job_id: JOB })] });
    expect(await regenerateCover({ job_id: JOB, area_id: THEIRS, user_id: USER }, t.deps)).toEqual({ status: 'skipped' });
    expect(t.paint).not.toHaveBeenCalled();
    expect(t.store.table('areas')[0].cover_status).toBe('painting');
  });
});
