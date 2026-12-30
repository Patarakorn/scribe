// M14 after its first review, in the worker: no save stays hidden or locked with no way out.
//
//   * A save deleted while it was being written can come back (Undo). The job that finds it gone
//     leaves it unlocked, and what it was about to take as a page is a save of its own.
//   * A page that is still being read when the wait is over is not given back: it stays listed,
//     and the save it joined is written again when the page has been read.
//   * The sweeper shows again any save that is out of the Areas behind nothing.
import { TranscriptData } from '@scribe/shared/understand';
import { describe, expect, it, vi } from 'vitest';

import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { COMBINE_WAIT_ROUNDS, runCombine } from '../src/pipeline/combine';
import { runPipeline } from '../src/pipeline/run';
import { runRewrite } from '../src/pipeline/rewrite';
import type { Ai, PipelineDeps, Row } from '../src/pipeline/types';
import { STRANDED_AFTER_MINUTES, STUCK_PAGE_AFTER_HOURS, sweep } from '../src/sweeper-core';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const NOW = '2026-12-30T16:00:00.000Z';
const ago = (minutes: number) => new Date(Date.parse(NOW) - minutes * 60_000).toISOString();
const SCHOOL = 'a0000001-0000-4000-8000-000000000000';
const FUN = 'a0000002-0000-4000-8000-000000000000';
const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66af${String(n).padStart(2, '0')}`;
const LECTURE = id(1);
const PHOTO = id(2);
const SECOND = id(3);
const NOTE = id(4);
const GUIDE = id(9);

const save = (itemId: string, over: Row): Row => ({
  id: itemId,
  user_id: USER,
  status: 'ready',
  error: null,
  title: null,
  dek: null,
  context_note: null,
  title_edited: false,
  text_edited: false,
  rewriting: false,
  article: null,
  view: 'article',
  view_data: null,
  original_path: null,
  original_mime: null,
  original_name: null,
  original_width: null,
  original_height: null,
  thumb_path: null,
  source_url: null,
  duration_seconds: null,
  triage: null,
  hidden_in_areas: false,
  deleted_at: null,
  captured_at: '2026-12-30T15:00:00.000Z',
  created_at: '2026-12-30T15:00:00.000Z',
  ...over,
});
const page = (parent: string, child: string, over: Row = {}): Row => ({ id: `rel-${parent.slice(-2)}-${child.slice(-2)}`, user_id: USER, parent_item_id: parent, child_item_id: child, kind: 'combined', status: 'accepted', in_guide: true, t_seconds: null, ...over });
const picture = (itemId: string, over: Row = {}) => save(itemId, { type: 'photo', title: `Photo ${itemId.slice(-2)}`, raw_text: 'Species-area curve on the whiteboard.', original_mime: 'image/jpeg', original_path: `${USER}/${itemId}/original.jpg`, thumb_path: `${USER}/${itemId}/thumb.jpg`, ...over });
const note = (over: Row = {}) => save(NOTE, { type: 'note', title: 'To ask', raw_text: 'Ask about the exponent before the midterm.', hidden_in_areas: true, captured_at: '2026-12-30T15:30:00.000Z', ...over });
const pageOf = (itemId: string, label: string) => ({ label, path: null, bucket: null, item_id: itemId, note: null });
const written = (over: Row = {}) =>
  save(GUIDE, {
    type: 'document',
    title: 'Species-area, in one place',
    source_line: 'From 2 sources, saved Dec 30',
    raw_text: 'Source 1 of 2. …',
    article: { kicker: 'Guide', headline: 'Species-area, in one place', dek: null, source_line: 'From 2 sources, saved Dec 30', hero: { path: `${USER}/${PHOTO}/original.jpg`, caption: null, focus: 'center' }, blocks: [{ type: 'p', text: 'Old words.' }], marks: [], pages: [pageOf(PHOTO, 'Photo: Photo 02'), pageOf(SECOND, 'Photo: Photo 03')] },
    ...over,
  });
const lecture = (over: Row = {}) =>
  save(LECTURE, { type: 'recording', title: 'Lecture 14', view: 'transcript', raw_text: 'Transcript:\n[0:00] Today, islands.\n[1:00] And tables.', duration_seconds: 121, view_data: { summary: ['A lecture.'], key_points: [], chapters: [{ t_start: 0, title: 'Opening', summary: null }] }, ...over });

function setup(seed: { items: Row[]; relations?: Row[]; job?: Row; extra?: Record<string, Row[]> }, ai: Partial<Ai> = {}) {
  const store = memory({
    profiles: [{ id: USER, timezone: 'America/New_York', settings: { suggestions_on: true } }],
    areas: [
      { id: SCHOOL, user_id: USER, name: 'School', emoji: '🎓', created_by: 'user', sort: 0, deleted_at: null },
      { id: FUN, user_id: USER, name: 'Fun', emoji: '🎈', created_by: 'user', sort: 1, deleted_at: null },
    ],
    goals: [],
    items: seed.items,
    item_relations: seed.relations ?? [],
    item_areas: [],
    item_chunks: [],
    actionables: [],
    places: [],
    item_goals: [],
    reminders: [],
    memory_facts: [],
    recording_notes: [],
    recording_segments: [],
    devices: [],
    conversations: [],
    job_log: [seed.job ?? { id: JOB, user_id: USER, item_id: GUIDE, stage: 'combine', status: 'queued' }],
    ...seed.extra,
  });
  const fake = createFakeAi();
  const understand = vi.fn(fake.understand);
  const deps: PipelineDeps = { db: store.db, ai: { ...fake, understand, ...ai }, links: createFakeResolver(), now: () => NOW };
  const row = (itemId: string) => store.table('items').find((entry) => entry.id === itemId)!;
  const pages = (parent: string) => store.table('item_relations').filter((entry) => entry.parent_item_id === parent && entry.in_guide === true).map((entry) => entry.child_item_id).sort();
  const areasOf = (itemId: string) => store.table('item_areas').filter((entry) => entry.item_id === itemId).map((entry) => entry.area_id);
  const shown = (parent: string) => {
    const data = row(parent);
    return data.type === 'recording' ? (TranscriptData.parse(data.view_data).attached ?? []).map((entry) => entry.item_id) : (data.article as { pages: { item_id: string }[] }).pages.map((entry) => entry.item_id);
  };
  return { store, deps, row, pages, areasOf, shown, understand };
}
const guideJob = { job_id: JOB, item_id: GUIDE, user_id: USER };
const lectureJob = { job_id: JOB, item_id: LECTURE, user_id: USER };
const noteJob = { job_id: JOB, item_id: NOTE, user_id: USER };
const noWait = { step: <T>(_name: string, run: () => Promise<T>) => run(), wait: async () => {} };
const filed = (itemId: string, areaId: string, by = 'user'): Row => ({ item_id: itemId, area_id: areaId, user_id: USER, assigned_by: by });
const GONE = ago(1);

// ------------------------------------------------------------------ deleted while it was being written

describe('a save deleted while it was being written, which Undo can bring back', () => {
  it('a guide that was taking a page is not left being written, and the page it had not taken is a save of its own where the guide was', async () => {
    const t = setup({
      items: [written({ rewriting: true, deleted_at: GONE }), picture(PHOTO, { hidden_in_areas: true, deleted_at: GONE }), picture(SECOND, { hidden_in_areas: true, deleted_at: GONE }), note({ deleted_at: GONE })],
      relations: [page(GUIDE, PHOTO), page(GUIDE, SECOND), page(GUIDE, NOTE)],
      extra: { item_areas: [filed(GUIDE, SCHOOL)] },
    });
    expect(await runCombine(guideJob, async () => t.deps, noWait)).toEqual({ item_id: GUIDE, status: 'skipped' });
    expect(t.understand).not.toHaveBeenCalled();
    expect(t.row(GUIDE).rewriting).toBe(false);
    expect(t.pages(GUIDE)).toEqual([PHOTO, SECOND].sort());
    expect([t.row(NOTE).hidden_in_areas, t.row(PHOTO).hidden_in_areas]).toEqual([false, true]);
    expect(t.areasOf(NOTE)).toEqual([SCHOOL]);
    // Still deleted: only Undo brings any of it back.
    expect([t.row(GUIDE).deleted_at, t.row(NOTE).deleted_at]).toEqual([GONE, GONE]);
  });

  it('a recording that was taking an attachment is not left being written, and the attachment is a save of its own', async () => {
    const t = setup({
      items: [lecture({ rewriting: true, deleted_at: GONE }), picture(PHOTO, { hidden_in_areas: true, deleted_at: GONE })],
      relations: [page(LECTURE, PHOTO, { t_seconds: 5 })],
      job: { id: JOB, user_id: USER, item_id: LECTURE, stage: 'combine', status: 'queued' },
    });
    expect(await runCombine(lectureJob, async () => t.deps, noWait)).toEqual({ item_id: LECTURE, status: 'skipped' });
    expect([t.row(LECTURE).rewriting, t.pages(LECTURE), t.row(PHOTO).hidden_in_areas]).toEqual([false, [], false]);
  });

  it('a new save that was never written gives its pages back, and is marked as one that could not be made', async () => {
    const t = setup({
      items: [save(GUIDE, { type: 'document', status: 'queued', deleted_at: GONE }), picture(PHOTO, { deleted_at: GONE }), note({ deleted_at: GONE })],
      relations: [page(GUIDE, PHOTO), page(GUIDE, NOTE)],
    });
    expect(await runCombine(guideJob, async () => t.deps, noWait)).toEqual({ item_id: GUIDE, status: 'skipped' });
    expect([t.pages(GUIDE), t.row(NOTE).hidden_in_areas, t.row(PHOTO).hidden_in_areas]).toEqual([[], false, false]);
    expect(t.row(GUIDE).status).toBe('failed');
  });

  it('a save that was being rewritten (M12) is not left being written', async () => {
    const t = setup({ items: [picture(PHOTO, { rewriting: true, deleted_at: GONE })], job: { id: JOB, user_id: USER, item_id: PHOTO, stage: 'rewrite', status: 'queued' } });
    expect(await runRewrite({ job_id: JOB, item_id: PHOTO, user_id: USER }, async () => t.deps)).toEqual({ item_id: PHOTO, status: 'skipped' });
    expect(t.row(PHOTO).rewriting).toBe(false);
  });

  it('a save that was never read says it could not be read, so that "Try again" is there if it comes back', async () => {
    const t = setup({ items: [note({ status: 'queued', hidden_in_areas: false, deleted_at: GONE })], job: { id: JOB, user_id: USER, item_id: NOTE, stage: 'ingest', status: 'queued' } });
    expect(await runPipeline(noteJob, async () => t.deps, noWait)).toEqual({ item_id: NOTE, status: 'skipped' });
    expect(t.row(NOTE).status).toBe('failed');
    expect(t.understand).not.toHaveBeenCalled();
  });

  it('a save that is simply not there is skipped as before', async () => {
    const t = setup({ items: [], job: { id: JOB, user_id: USER, item_id: NOTE, stage: 'ingest', status: 'queued' } });
    expect(await runPipeline(noteJob, async () => t.deps, noWait)).toEqual({ item_id: NOTE, status: 'skipped' });
  });
});

// ------------------------------------------------------------------ the picture at the top

describe('a guide written again without a page', () => {
  it('no longer shows the picture of the page that was taken out at its top', async () => {
    const t = setup({ items: [written({ rewriting: true, article: { ...(written().article as object), pages: [pageOf(PHOTO, 'Photo: Photo 02'), pageOf(SECOND, 'Photo: Photo 03'), pageOf(NOTE, 'Note: To ask')] } }), picture(PHOTO), picture(SECOND, { hidden_in_areas: true }), note()], relations: [page(GUIDE, SECOND), page(GUIDE, NOTE)] });
    expect(await runCombine(guideJob, async () => t.deps, noWait)).toEqual({ item_id: GUIDE, status: 'ready' });
    expect((t.row(GUIDE).article as { hero: { path: string } | null }).hero?.path).toBe(`${USER}/${SECOND}/original.jpg`);
  });

  it('keeps the picture at its top when that page is still there', async () => {
    const t = setup({ items: [written({ rewriting: true }), picture(PHOTO, { hidden_in_areas: true }), picture(SECOND, { hidden_in_areas: true }), note()], relations: [page(GUIDE, PHOTO), page(GUIDE, SECOND), page(GUIDE, NOTE)] });
    await runCombine(guideJob, async () => t.deps, noWait);
    expect((t.row(GUIDE).article as { hero: { path: string } | null }).hero?.path).toBe(`${USER}/${PHOTO}/original.jpg`);
  });
});

// ------------------------------------------------------------------ a page that is read late

describe('a page that is still being read when the wait is over', () => {
  const job = { id: JOB, user_id: USER, item_id: LECTURE, stage: 'combine', status: 'queued' };

  it('is not given back by a recording: it stays listed and out of the Area, and the recording is written without it for now', async () => {
    const t = setup({ items: [lecture({ rewriting: true }), picture(PHOTO, { hidden_in_areas: true, status: 'extracting' })], relations: [page(LECTURE, PHOTO, { t_seconds: 5 })], job });
    expect(await runCombine(lectureJob, async () => t.deps, noWait)).toEqual({ item_id: LECTURE, status: 'ready' });
    expect([t.pages(LECTURE), t.row(PHOTO).hidden_in_areas, t.shown(LECTURE), t.row(LECTURE).rewriting]).toEqual([[PHOTO], true, [], false]);
  });

  it('is not given back by a written guide either', async () => {
    const t = setup({ items: [written({ rewriting: true }), picture(PHOTO, { hidden_in_areas: true }), picture(SECOND, { hidden_in_areas: true }), note({ status: 'understanding' }), save(id(5), { type: 'note', title: 'Another', raw_text: 'Another note.', hidden_in_areas: true })], relations: [page(GUIDE, PHOTO), page(GUIDE, SECOND), page(GUIDE, NOTE), page(GUIDE, id(5))] });
    expect(await runCombine(guideJob, async () => t.deps, noWait)).toEqual({ item_id: GUIDE, status: 'ready' });
    expect(t.pages(GUIDE)).toEqual([PHOTO, SECOND, NOTE, id(5)].sort());
    expect(t.shown(GUIDE)).toEqual([PHOTO, SECOND, id(5)]);
    expect([t.row(NOTE).hidden_in_areas, t.row(GUIDE).rewriting]).toEqual([true, false]);
  });

  it('counts a save whose read is queued as being read, and one whose file never arrived as not: that one is given back', async () => {
    const waiting = setup({ items: [lecture({ rewriting: true }), note({ status: 'queued' })], relations: [page(LECTURE, NOTE)], job, extra: { job_log: [job, { id: 'read-note', user_id: USER, item_id: NOTE, stage: 'ingest', status: 'queued' }] } });
    await runCombine(lectureJob, async () => waiting.deps, noWait);
    expect([waiting.pages(LECTURE), waiting.row(NOTE).hidden_in_areas]).toEqual([[NOTE], true]);

    const never = setup({ items: [lecture({ rewriting: true }), note({ status: 'queued' })], relations: [page(LECTURE, NOTE)], job });
    await runCombine(lectureJob, async () => never.deps, noWait);
    expect([never.pages(LECTURE), never.row(NOTE).hidden_in_areas]).toEqual([[], false]);
  });

  it('has the recording written again with it when its own read ends', async () => {
    const t = setup({ items: [lecture(), note({ status: 'queued' })], relations: [page(LECTURE, NOTE)], job: { id: JOB, user_id: USER, item_id: NOTE, stage: 'ingest', status: 'queued' }, extra: { item_areas: [filed(LECTURE, SCHOOL)] } });
    expect(await runPipeline(noteJob, async () => t.deps, noWait)).toEqual({ item_id: NOTE, status: 'ready' });
    expect(t.shown(LECTURE)).toEqual([NOTE]);
    expect([t.row(LECTURE).rewriting, t.row(LECTURE).type, t.row(NOTE).hidden_in_areas]).toEqual([false, 'recording', true]);
    // The job that read the note is still the job that read the note.
    expect(t.store.table('job_log')[0]).toMatchObject({ stage: 'ingest', item_id: NOTE });
  });

  it('has the guide written again with it when its own read ends', async () => {
    const t = setup({ items: [written(), picture(PHOTO, { hidden_in_areas: true }), picture(SECOND, { hidden_in_areas: true }), note({ status: 'queued' })], relations: [page(GUIDE, PHOTO), page(GUIDE, SECOND), page(GUIDE, NOTE)], job: { id: JOB, user_id: USER, item_id: NOTE, stage: 'ingest', status: 'queued' } });
    expect(await runPipeline(noteJob, async () => t.deps, noWait)).toEqual({ item_id: NOTE, status: 'ready' });
    expect(t.shown(GUIDE)).toEqual([PHOTO, SECOND, NOTE]);
    expect([t.row(GUIDE).rewriting, t.row(NOTE).hidden_in_areas]).toEqual([false, true]);
  });

  it('leaves the save it joined alone while that save is being written: the job that writes it looks again when it is done', async () => {
    const t = setup({ items: [lecture({ rewriting: true }), note({ status: 'queued' })], relations: [page(LECTURE, NOTE)], job: { id: JOB, user_id: USER, item_id: NOTE, stage: 'ingest', status: 'queued' } });
    await runPipeline(noteJob, async () => t.deps, noWait);
    expect([t.shown(LECTURE), t.row(LECTURE).rewriting, t.pages(LECTURE)]).toEqual([[], true, [NOTE]]);
  });

  it('is taken in by the job that was writing the save, when it was read while that job ran', async () => {
    const t = setup({ items: [lecture({ rewriting: true }), picture(PHOTO, { hidden_in_areas: true, status: 'extracting' })], relations: [page(LECTURE, PHOTO, { t_seconds: 5 })], job });
    const fake = createFakeAi();
    let calls = 0;
    t.deps.ai.understand = async (input) => {
      // Read while the recording is being written up without it.
      if (++calls === 1) t.row(PHOTO).status = 'ready';
      return fake.understand(input);
    };
    expect(await runCombine(lectureJob, async () => t.deps, noWait)).toEqual({ item_id: LECTURE, status: 'ready' });
    expect([calls, t.shown(LECTURE), t.row(LECTURE).rewriting]).toEqual([2, [PHOTO], false]);
  });

  it('that could not be read after all is a save of its own, listed on nothing', async () => {
    const t = setup({ items: [lecture(), note({ status: 'queued' })], relations: [page(LECTURE, NOTE)], job: { id: JOB, user_id: USER, item_id: NOTE, stage: 'ingest', status: 'queued' } }, { understand: async () => { throw new Error('the model is down'); } });
    expect(await runPipeline(noteJob, async () => t.deps, noWait)).toEqual({ item_id: NOTE, status: 'failed' });
    expect([t.pages(LECTURE), t.row(NOTE).hidden_in_areas, t.row(NOTE).status]).toEqual([[], false, 'failed']);
  });
});

describe('a new save waiting for the one thing that makes it a save of pages', () => {
  const fresh = () => save(GUIDE, { type: 'document', status: 'queued', captured_at: '2026-12-30T15:59:00.000Z' });

  it('waits longer than the first three minutes for a source that is still being read', async () => {
    const t = setup({ items: [fresh(), picture(PHOTO), note({ status: 'extracting' })], relations: [page(GUIDE, PHOTO), page(GUIDE, NOTE)] });
    let waits = 0;
    const runner = { step: <T>(_name: string, run: () => Promise<T>) => run(), wait: async () => { if (++waits === COMBINE_WAIT_ROUNDS + 5) t.row(NOTE).status = 'ready'; } };
    expect(await runCombine(guideJob, async () => t.deps, runner)).toEqual({ item_id: GUIDE, status: 'ready' });
    expect(t.shown(GUIDE)).toEqual([PHOTO, NOTE]);
    expect(waits).toBeGreaterThan(COMBINE_WAIT_ROUNDS);
  });

  it('gives up in the end, and then both are saves of their own', async () => {
    const t = setup({ items: [fresh(), picture(PHOTO), note({ status: 'extracting' })], relations: [page(GUIDE, PHOTO), page(GUIDE, NOTE)] });
    expect(await runCombine(guideJob, async () => t.deps, noWait)).toEqual({ item_id: GUIDE, status: 'failed' });
    expect([t.pages(GUIDE), t.row(NOTE).hidden_in_areas, t.row(PHOTO).hidden_in_areas]).toEqual([[], false, false]);
  });

  it('with two sources read is written from those, and the third joins when it has been read', async () => {
    const t = setup({ items: [fresh(), picture(PHOTO), picture(SECOND), note({ status: 'extracting' })], relations: [page(GUIDE, PHOTO), page(GUIDE, SECOND), page(GUIDE, NOTE)] });
    expect(await runCombine(guideJob, async () => t.deps, noWait)).toEqual({ item_id: GUIDE, status: 'ready' });
    expect([t.shown(GUIDE), t.pages(GUIDE), t.row(NOTE).hidden_in_areas]).toEqual([[PHOTO, SECOND], [PHOTO, SECOND, NOTE].sort(), true]);
  });
});

// ------------------------------------------------------------------ the sweeper

describe('the sweeper, for a save that is out of the Areas behind nothing', () => {
  const old = ago(STRANDED_AFTER_MINUTES + 5);
  const run = (t: ReturnType<typeof setup>) => sweep({ db: t.store.db, now: () => NOW });

  it('shows it again, where Scribe had filed it or, if it never was filed, in an Area', async () => {
    const t = setup({ items: [note({ created_at: old }), picture(PHOTO, { hidden_in_areas: true, created_at: old })], extra: { item_areas: [filed(NOTE, FUN, 'ai')] } });
    const result = await run(t);
    expect(result.shown).toBe(2);
    expect([t.row(NOTE).hidden_in_areas, t.row(PHOTO).hidden_in_areas]).toEqual([false, false]);
    expect(t.areasOf(NOTE)).toEqual([FUN]);
    expect(t.areasOf(PHOTO)).toHaveLength(1);
  });

  it('leaves one that became hidden a moment ago: the request that adds it may still be on its way', async () => {
    const t = setup({ items: [note({ created_at: ago(STRANDED_AFTER_MINUTES - 5) })] });
    expect((await run(t)).shown).toBe(0);
    expect(t.row(NOTE).hidden_in_areas).toBe(true);
  });

  it('never touches a page of a save that is there, a voice note still being recorded, or a deleted save', async () => {
    const t = setup({
      items: [lecture(), note({ created_at: old }), picture(PHOTO, { type: 'recording', status: 'recording', hidden_in_areas: true, created_at: old }), picture(SECOND, { hidden_in_areas: true, created_at: old, deleted_at: GONE })],
      relations: [page(LECTURE, NOTE)],
    });
    expect((await run(t)).shown).toBe(0);
    expect([t.row(NOTE).hidden_in_areas, t.row(PHOTO).hidden_in_areas, t.row(SECOND).hidden_in_areas, t.pages(LECTURE)]).toEqual([true, true, true, [NOTE]]);
  });

  it('gives back the page of a save that was removed, where that save was if the page was never filed', async () => {
    const t = setup({ items: [lecture({ deleted_at: old }), note({ created_at: old })], relations: [page(LECTURE, NOTE)], extra: { item_areas: [filed(LECTURE, SCHOOL)] } });
    const result = await run(t);
    // The same pass then removes the save for good: the page was given back first, while the save still said where it was.
    expect([result.shown, result.purged]).toEqual([1, 1]);
    expect([t.row(NOTE).hidden_in_areas, t.pages(LECTURE), t.areasOf(NOTE)]).toEqual([false, [], [SCHOOL]]);
  });

  it('leaves the page of a save deleted a moment ago: Undo can still bring both back together', async () => {
    const t = setup({ items: [lecture({ deleted_at: GONE }), note({ created_at: old })], relations: [page(LECTURE, NOTE)] });
    expect((await run(t)).shown).toBe(0);
    expect([t.row(NOTE).hidden_in_areas, t.pages(LECTURE)]).toEqual([true, [NOTE]]);
  });

  it('gives back a page that could not be read, though the save it was added to is there', async () => {
    const t = setup({ items: [lecture(), note({ status: 'failed', created_at: old })], relations: [page(LECTURE, NOTE)] });
    expect((await run(t)).shown).toBe(1);
    expect([t.row(NOTE).hidden_in_areas, t.pages(LECTURE)]).toEqual([false, []]);
  });

  it('is not misled by an accepted offer’s own rows: a page whose guide is gone is given back though the offer still names it', async () => {
    const t = setup({ items: [picture(PHOTO, { hidden_in_areas: true, created_at: old }), note({ created_at: old })], relations: [page(PHOTO, NOTE, { in_guide: false })] });
    expect((await run(t)).shown).toBe(2);
  });

  it('gives back a page that has not been read a day after it was saved: its read was lost', async () => {
    const t = setup({ items: [lecture(), note({ status: 'queued', created_at: ago(STUCK_PAGE_AFTER_HOURS * 60 + 5) }), picture(PHOTO, { status: 'extracting', hidden_in_areas: true, created_at: ago(STUCK_PAGE_AFTER_HOURS * 60 - 5) })], relations: [page(LECTURE, NOTE), page(LECTURE, PHOTO)] });
    expect((await run(t)).shown).toBe(1);
    expect([t.row(NOTE).hidden_in_areas, t.row(PHOTO).hidden_in_areas, t.pages(LECTURE)]).toEqual([false, true, [PHOTO]]);
  });

  it('gives back what was attached to a recording it removes because nothing was ever recorded', async () => {
    const t = setup({ items: [lecture({ status: 'recording', captured_at: ago(49 * 60), created_at: ago(49 * 60) }), picture(PHOTO, { hidden_in_areas: true, created_at: ago(49 * 60) })], relations: [page(LECTURE, PHOTO, { t_seconds: 3 })] });
    const result = await run(t);
    expect(result.removed).toBe(1);
    expect([t.row(PHOTO).hidden_in_areas, t.row(PHOTO).deleted_at, t.pages(LECTURE)]).toEqual([false, null, []]);
  });

  it('changes nothing the second time', async () => {
    const t = setup({ items: [note({ created_at: old })] });
    await run(t);
    const before = JSON.stringify(t.store.table('items'));
    expect((await run(t)).shown).toBe(0);
    expect(JSON.stringify(t.store.table('items'))).toBe(before);
  });
});
