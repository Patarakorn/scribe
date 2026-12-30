// M14 in the worker: saves made of more than photos. A guide is written from a long recording's
// write-up and from the words a person edited; a page saved hidden from the start is still new to
// its guide; a page can be taken out again; and a recording that something is added to stays a
// recording, with what was added in its write-up, in what search reads, and in its view.
import { fakeTranscript } from '@scribe/shared/fake-ai';
import { TranscriptData } from '@scribe/shared/understand';
import { describe, expect, it, vi } from 'vitest';

import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { runCombine } from '../src/pipeline/combine';
import { runPipeline } from '../src/pipeline/run';
import { runRewrite } from '../src/pipeline/rewrite';
import type { Ai, PipelineDeps, Row } from '../src/pipeline/types';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OTHER = '11111111-2222-4333-8444-555555555555';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const NOW = '2026-12-30T16:00:00.000Z';
const SCHOOL = 'a0000001-0000-4000-8000-000000000000';
const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66ae${String(n).padStart(2, '0')}`;
const LECTURE = id(1);
const PHOTO = id(2);
const PDF = id(3);
const NOTE = id(4);
const VOICE = id(5);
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
const photo = (over: Row = {}) => save(PHOTO, { type: 'photo', title: 'Whiteboard', raw_text: 'Species-area curve: S = cA^z, drawn on the whiteboard.', original_mime: 'image/jpeg', original_path: `${USER}/${PHOTO}/original.jpg`, thumb_path: `${USER}/${PHOTO}/thumb.jpg`, captured_at: '2026-12-30T15:12:00.000Z', ...over });
const pdf = (over: Row = {}) => save(PDF, { type: 'document', title: 'Problem set 4', raw_text: 'Problem set 4: estimate z for the Galapagos data.', original_mime: 'application/pdf', original_path: `${USER}/${PDF}/original.pdf`, captured_at: '2026-12-30T15:20:00.000Z', ...over });
const TRANSCRIPT = `Transcript:\n[0:00] ${fakeTranscript(0)}\n[1:00] ${fakeTranscript(1, 1)}`;
const lecture = (over: Row = {}) =>
  save(LECTURE, { type: 'recording', title: 'Lecture 14', view: 'transcript', raw_text: TRANSCRIPT, duration_seconds: 121, view_data: { summary: ['A lecture.'], key_points: [], chapters: [{ t_start: 0, title: 'Opening', summary: null }] }, ...over });

function setup(seed: { items: Row[]; relations?: Row[]; job?: Row; extra?: Record<string, Row[]> }, ai: Partial<Ai> = {}) {
  const store = memory({
    profiles: [{ id: USER, timezone: 'America/New_York', settings: { suggestions_on: true } }],
    areas: [{ id: SCHOOL, user_id: USER, name: 'School', emoji: '🎓', created_by: 'user', sort: 0, deleted_at: null }],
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
    job_log: [seed.job ?? { id: JOB, user_id: USER, item_id: GUIDE, stage: 'combine', status: 'queued' }],
    ...seed.extra,
  });
  const fake = createFakeAi();
  const understand = vi.fn(fake.understand);
  const deps: PipelineDeps = { db: store.db, ai: { ...fake, understand, ...ai }, links: createFakeResolver(), now: () => NOW };
  const row = (itemId: string) => store.table('items').find((entry) => entry.id === itemId)!;
  const pages = (parent: string) => store.table('item_relations').filter((entry) => entry.parent_item_id === parent && entry.in_guide === true).map((entry) => entry.child_item_id).sort();
  return { store, deps, row, pages, understand };
}
const said = (t: ReturnType<typeof setup>, call = 0) => t.understand.mock.calls[call][0];
const guideJob = { job_id: JOB, item_id: GUIDE, user_id: USER };
const lectureJob = { job_id: JOB, item_id: LECTURE, user_id: USER };
const noWait = { step: <T>(_name: string, run: () => Promise<T>) => run(), wait: async () => {} };

// ------------------------------------------------------------------ what a guide is written from

describe('a guide over more than photos', () => {
  const newGuide = () => save(GUIDE, { type: 'document', status: 'queued', captured_at: '2026-12-30T15:59:00.000Z' });

  it('is written from a PDF, a note and a short voice note as they were read, each under its label', async () => {
    const t = setup({
      items: [newGuide(), pdf(), save(NOTE, { type: 'note', title: 'To ask', raw_text: 'Ask about the exponent.', captured_at: '2026-12-30T15:30:00.000Z' }), save(VOICE, { type: 'recording', title: 'Voice note', view: 'transcript', raw_text: 'Transcript:\n[0:00] The exponent is about a quarter.', captured_at: '2026-12-30T15:40:00.000Z' })],
      relations: [page(GUIDE, PDF), page(GUIDE, NOTE), page(GUIDE, VOICE)],
    });
    expect(await runCombine(guideJob, async () => t.deps)).toEqual({ item_id: GUIDE, status: 'ready' });
    expect(t.row(GUIDE).raw_text).toBe(
      'Source 1 of 3. PDF: Problem set 4\nProblem set 4: estimate z for the Galapagos data.\n\nSource 2 of 3. Note: To ask\nAsk about the exponent.\n\nSource 3 of 3. Recording: Voice note\nTranscript:\n[0:00] The exponent is about a quarter.',
    );
    expect((t.row(GUIDE).article as { pages: { label: string }[] }).pages.map((entry) => entry.label)).toEqual(['PDF: Problem set 4', 'Note: To ask', 'Recording: Voice note']);
    expect([t.row(PDF).hidden_in_areas, t.row(NOTE).hidden_in_areas, t.row(VOICE).hidden_in_areas]).toEqual([true, true, true]);
  });

  it('takes a long recording as its write-up, not as an hour of lines', async () => {
    const long = `Transcript:\n${Array.from({ length: 900 }, (_, n) => `[${Math.floor(n / 6)}:${String((n % 6) * 10).padStart(2, '0')}] ${fakeTranscript(n % 5)}`).join('\n')}`;
    const t = setup({
      items: [
        newGuide(),
        pdf(),
        save(VOICE, {
          type: 'recording',
          title: 'Lecture 14',
          dek: 'How island size sets the number of species.',
          view: 'transcript',
          raw_text: long,
          view_data: { summary: ['Bigger islands hold more species.'], key_points: ['z is about a quarter.'], chapters: [{ t_start: 0, title: 'The curve', summary: 'Where S = cA^z comes from.' }, { t_start: 1500, title: 'Galapagos', summary: null }] },
          captured_at: '2026-12-30T15:40:00.000Z',
        }),
      ],
      relations: [page(GUIDE, PDF), page(GUIDE, VOICE)],
    });
    expect(await runCombine(guideJob, async () => t.deps)).toEqual({ item_id: GUIDE, status: 'ready' });
    const text = String(t.row(GUIDE).raw_text);
    expect(text.length).toBeLessThan(6000);
    expect(text).toContain('Source 2 of 2. Recording: Lecture 14\nA recording, given here as its write-up.\nHow island size sets the number of species.\nBigger islands hold more species.\n- z is about a quarter.\n[0:00] The curve: Where S = cA^z comes from.\n[25:00] Galapagos');
    expect(text).not.toContain(fakeTranscript(3));
  });

  it('is given the words a person edited on a source, beside what Scribe read there', async () => {
    const t = setup({
      items: [
        newGuide(),
        pdf(),
        photo({ text_edited: true, dek: 'My own line about the curve.', article: { kicker: null, headline: 'Whiteboard', dek: 'My own line about the curve.', source_line: null, hero: null, blocks: [{ type: 'p', text: 'The exponent z is the slope on log axes.' }], marks: [], pages: [] } }),
      ],
      relations: [page(GUIDE, PDF), page(GUIDE, PHOTO)],
    });
    expect(await runCombine(guideJob, async () => t.deps)).toEqual({ item_id: GUIDE, status: 'ready' });
    const text = String(t.row(GUIDE).raw_text);
    expect(text).toContain('Species-area curve: S = cA^z, drawn on the whiteboard.\nThe person rewrote Scribe’s write-up of this one. Their words:\nMy own line about the curve.\nThe exponent z is the slope on log axes.');
    expect(String(said(t).rawText)).toContain('The exponent z is the slope on log axes.');
    // A source nobody edited is given as it was read, with nothing added.
    expect(text).toContain('Source 2 of 2. PDF: Problem set 4\nProblem set 4: estimate z for the Galapagos data.');
  });
});

// ------------------------------------------------------------------ a written guide, added to and taken from

describe('a written guide', () => {
  const written = (over: Row = {}) =>
    save(GUIDE, {
      type: 'document',
      title: 'Species-area, in one place',
      rewriting: true,
      source_line: 'From 2 sources, saved Dec 30',
      raw_text: 'Source 1 of 2. …',
      article: { kicker: 'Guide', headline: 'Species-area, in one place', dek: null, source_line: 'From 2 sources, saved Dec 30', hero: null, blocks: [{ type: 'p', text: 'Old words.' }], marks: [], pages: [{ label: 'Photo: Whiteboard', path: null, bucket: null, item_id: PHOTO, note: null }, { label: 'PDF: Problem set 4', path: null, bucket: null, item_id: PDF, note: null }] },
      ...over,
    });
  const added = () => save(NOTE, { type: 'note', title: 'To ask', raw_text: 'Ask about the exponent.', hidden_in_areas: true, captured_at: '2026-12-30T15:30:00.000Z' });

  it('takes a page that was saved hidden from the start: it is new to the guide all the same', async () => {
    const t = setup({ items: [written(), photo({ hidden_in_areas: true }), pdf({ hidden_in_areas: true }), added()], relations: [page(GUIDE, PHOTO), page(GUIDE, PDF), page(GUIDE, NOTE)] });
    expect(await runCombine(guideJob, async () => t.deps)).toEqual({ item_id: GUIDE, status: 'ready' });
    const guide = t.row(GUIDE);
    expect((guide.article as { pages: { item_id: string }[] }).pages.map((entry) => entry.item_id)).toEqual([PHOTO, PDF, NOTE]);
    expect(String(guide.raw_text)).toContain('Source 3 of 3. Note: To ask\nAsk about the exponent.');
    expect([guide.rewriting, guide.status]).toEqual([false, 'ready']);
  });

  it('has its new page out of the Area before it says it is done, so "done" means all of it', async () => {
    const t = setup({ items: [written(), photo({ hidden_in_areas: true }), pdf({ hidden_in_areas: true }), save(NOTE, { type: 'note', title: 'To ask', raw_text: 'Ask about the exponent.' })], relations: [page(GUIDE, PHOTO), page(GUIDE, PDF), page(GUIDE, NOTE)] });
    await runCombine(guideJob, async () => t.deps);
    const updates = t.store.log.filter((entry) => entry.op === 'update' && entry.table === 'items');
    const hidden = updates.findIndex((entry) => (entry.patch as Row).hidden_in_areas === true);
    const done = updates.findIndex((entry) => (entry.patch as Row).rewriting === false);
    expect(hidden).toBeGreaterThanOrEqual(0);
    expect(done).toBeGreaterThan(hidden);
    expect(t.row(NOTE).hidden_in_areas).toBe(true);
  });

  it('is written again without a page that was taken out', async () => {
    const t = setup({
      items: [written({ article: { ...(written().article as object), pages: [...(written().article as { pages: unknown[] }).pages, { label: 'Note: To ask', path: null, bucket: null, item_id: NOTE, note: null }] } }), photo({ hidden_in_areas: true }), pdf({ hidden_in_areas: true }), save(NOTE, { type: 'note', raw_text: 'Ask about the exponent.' })],
      relations: [page(GUIDE, PHOTO), page(GUIDE, PDF)],
    });
    expect(await runCombine(guideJob, async () => t.deps)).toEqual({ item_id: GUIDE, status: 'ready' });
    const guide = t.row(GUIDE);
    expect((guide.article as { pages: { item_id: string }[] }).pages.map((entry) => entry.item_id)).toEqual([PHOTO, PDF]);
    expect(String(guide.raw_text)).not.toContain('Ask about the exponent.');
    expect(guide.source_line).toBe('From 2 sources, saved Dec 30');
    expect([guide.rewriting, t.row(NOTE).hidden_in_areas]).toEqual([false, false]);
  });

  it('with nothing added and nothing taken out is left exactly as it was', async () => {
    const t = setup({ items: [written(), photo({ hidden_in_areas: true }), pdf({ hidden_in_areas: true })], relations: [page(GUIDE, PHOTO), page(GUIDE, PDF)] });
    expect(await runCombine(guideJob, async () => t.deps)).toEqual({ item_id: GUIDE, status: 'failed' });
    expect(t.understand).not.toHaveBeenCalled();
    expect([t.row(GUIDE).rewriting, t.row(GUIDE).deleted_at, t.pages(GUIDE)]).toEqual([false, null, [PHOTO, PDF].sort()]);
  });

  it('that cannot be written again gives the new page back as a save of its own, though it was saved hidden', async () => {
    const t = setup(
      { items: [written(), photo({ hidden_in_areas: true }), pdf({ hidden_in_areas: true }), added()], relations: [page(GUIDE, PHOTO), page(GUIDE, PDF), page(GUIDE, NOTE)], extra: { item_areas: [{ item_id: GUIDE, area_id: SCHOOL, user_id: USER, assigned_by: 'user' }] } },
      { understand: async () => { throw new Error('the model is down'); } },
    );
    expect(await runCombine(guideJob, async () => t.deps)).toEqual({ item_id: GUIDE, status: 'failed' });
    expect(t.pages(GUIDE)).toEqual([PHOTO, PDF].sort());
    expect([t.row(NOTE).hidden_in_areas, t.row(PHOTO).hidden_in_areas, t.row(GUIDE).rewriting]).toEqual([false, true, false]);
    expect(t.store.table('item_areas').filter((entry) => entry.item_id === NOTE).map((entry) => entry.area_id)).toEqual([SCHOOL]);
    expect((t.row(GUIDE).article as { blocks: { text: string }[] }).blocks[0].text).toBe('Old words.');
  });
});

// ------------------------------------------------------------------ a recording that something is added to

describe('a recording with things added to it', () => {
  const job = { id: JOB, user_id: USER, item_id: LECTURE, stage: 'combine', status: 'queued' };
  const attached = (t: ReturnType<typeof setup>) => TranscriptData.parse(t.row(LECTURE).view_data).attached ?? [];

  it('stays a recording: its transcript is untouched, and what was added is in its view, its write-up and what search reads', async () => {
    const t = setup({ items: [lecture({ rewriting: true }), photo({ hidden_in_areas: true, context_note: 'the curve from the board' }), pdf({ hidden_in_areas: true })], relations: [page(LECTURE, PHOTO, { t_seconds: 42.6 }), page(LECTURE, PDF)], job });
    expect(await runCombine(lectureJob, async () => t.deps)).toEqual({ item_id: LECTURE, status: 'ready' });

    const row = t.row(LECTURE);
    expect([row.type, row.view, row.raw_text, row.status, row.rewriting]).toEqual(['recording', 'transcript', TRANSCRIPT, 'ready', false]);
    expect((row.article as { pages: unknown[] } | null)?.pages ?? []).toEqual([]);
    expect(attached(t)).toEqual([
      { item_id: PHOTO, label: 'Photo: Whiteboard', t: 42, path: `${USER}/${PHOTO}/original.jpg`, bucket: 'originals', note: 'the curve from the board' },
      { item_id: PDF, label: 'PDF: Problem set 4', t: null, path: null, bucket: null, note: null },
    ]);
    // The model is shown each thing with its time, and the transcript as before.
    expect(said(t).rawText).toBe(TRANSCRIPT);
    expect(said(t).combined).toBeUndefined();
    expect(said(t).attached).toEqual([
      { label: 'Photo: Whiteboard', at: 42, text: 'Species-area curve: S = cA^z, drawn on the whiteboard.', note: 'the curve from the board' },
      { label: 'PDF: Problem set 4', at: null, text: 'Problem set 4: estimate z for the Galapagos data.', note: null },
    ]);
    expect(JSON.stringify(row.article)).toContain('Species-area curve');
    const chunks = t.store.table('item_chunks').filter((chunk) => chunk.item_id === LECTURE).map((chunk) => String(chunk.content)).join('\n');
    expect(chunks).toContain('(Attached at 0:42. Photo: Whiteboard (the curve from the board): Species-area curve: S = cA^z, drawn on the whiteboard.)');
    expect(chunks).toContain('(Added later. PDF: Problem set 4: Problem set 4: estimate z for the Galapagos data.)');
    expect([t.row(PHOTO).hidden_in_areas, t.row(PDF).hidden_in_areas]).toEqual([true, true]);
    expect(t.store.table('job_log')[0]).toMatchObject({ status: 'done', finished_at: NOW });
  });

  it('has what was added out of its Area before it says it is done', async () => {
    const t = setup({ items: [lecture({ rewriting: true }), photo()], relations: [page(LECTURE, PHOTO, { t_seconds: 5 })], job });
    await runCombine(lectureJob, async () => t.deps);
    const updates = t.store.log.filter((entry) => entry.op === 'update' && entry.table === 'items');
    const hidden = updates.findIndex((entry) => (entry.patch as Row).hidden_in_areas === true);
    const done = updates.findIndex((entry) => (entry.patch as Row).rewriting === false);
    expect(hidden).toBeGreaterThanOrEqual(0);
    expect(done).toBeGreaterThan(hidden);
  });

  it('waits for what is still being read, and leaves out what could not be read, which is a save of its own again', async () => {
    const t = setup({ items: [lecture({ rewriting: true }), photo({ hidden_in_areas: true, status: 'extracting' }), pdf({ hidden_in_areas: true, status: 'failed' })], relations: [page(LECTURE, PHOTO, { t_seconds: 5 }), page(LECTURE, PDF)], job });
    let rounds = 0;
    const runner = { step: <T>(_name: string, run: () => Promise<T>) => run(), wait: async () => { if (++rounds === 2) t.row(PHOTO).status = 'ready'; } };
    expect(await runCombine(lectureJob, async () => t.deps, runner)).toEqual({ item_id: LECTURE, status: 'ready' });
    expect(attached(t).map((entry) => entry.item_id)).toEqual([PHOTO]);
    expect(t.pages(LECTURE)).toEqual([PHOTO]);
    expect(t.row(PDF).hidden_in_areas).toBe(false);
  });

  it('is written again when its last attachment was taken out, and has none then', async () => {
    const t = setup({ items: [lecture({ rewriting: true, view_data: { summary: ['A lecture.'], key_points: [], chapters: [{ t_start: 0, title: 'Opening', summary: null }], attached: [{ item_id: PHOTO, label: 'Photo: Whiteboard', t: 42, path: null, bucket: null, note: null }] } }), photo()], relations: [], job });
    expect(await runCombine(lectureJob, async () => t.deps)).toEqual({ item_id: LECTURE, status: 'ready' });
    expect(attached(t)).toEqual([]);
    expect(said(t).attached).toBeUndefined();
    expect(t.row(LECTURE).rewriting).toBe(false);
  });

  it('that cannot be written again is as it was, and what was being added is a save of its own', async () => {
    const before = lecture({ rewriting: true });
    const t = setup({ items: [before, photo({ hidden_in_areas: true })], relations: [page(LECTURE, PHOTO, { t_seconds: 5 })], job }, { understand: async () => { throw new Error('the model is down'); } });
    expect(await runCombine(lectureJob, async () => t.deps)).toEqual({ item_id: LECTURE, status: 'failed' });
    expect([t.row(LECTURE).rewriting, t.row(LECTURE).deleted_at, t.row(LECTURE).view_data]).toEqual([false, null, before.view_data]);
    expect([t.pages(LECTURE), t.row(PHOTO).hidden_in_areas]).toEqual([[], false]);
    expect(t.store.table('job_log')[0]).toMatchObject({ status: 'failed' });
  });

  it('never takes an accepted offer’s rows, or another person’s, for attachments', async () => {
    const t = setup({
      items: [lecture({ rewriting: true }), photo({ hidden_in_areas: true }), pdf(), save(id(20), { user_id: OTHER, type: 'photo', raw_text: 'Someone else’s photo.' })],
      relations: [page(LECTURE, PHOTO), page(LECTURE, PDF, { in_guide: false }), page(LECTURE, id(20), { user_id: OTHER })],
      job,
    });
    expect(await runCombine(lectureJob, async () => t.deps)).toEqual({ item_id: LECTURE, status: 'ready' });
    expect(attached(t).map((entry) => entry.item_id)).toEqual([PHOTO]);
    expect([t.row(PDF).hidden_in_areas, t.row(id(20)).hidden_in_areas]).toEqual([false, false]);
  });

  it('keeps what was added when it is written again for another reason', async () => {
    const t = setup({ items: [lecture({ rewriting: true }), photo({ hidden_in_areas: true })], relations: [page(LECTURE, PHOTO, { t_seconds: 42 })], job: { id: JOB, user_id: USER, item_id: LECTURE, stage: 'rewrite', status: 'queued' } });
    expect(await runRewrite(lectureJob, async () => t.deps)).toMatchObject({ status: 'ready' });
    expect(attached(t).map((entry) => [entry.item_id, entry.t])).toEqual([[PHOTO, 42]]);
    expect(said(t).attached).toHaveLength(1);
  });

  it('gives the model at most twelve thousand characters of what was added, and at most fifteen hundred of one thing', async () => {
    const many = Array.from({ length: 12 }, (_, n) => save(id(30 + n), { type: 'photo', title: `Slide ${n + 1}`, raw_text: 'x'.repeat(4000), hidden_in_areas: true, captured_at: `2026-12-30T15:${String(10 + n)}:00.000Z` }));
    const t = setup({ items: [lecture({ rewriting: true }), ...many], relations: many.map((entry, n) => page(LECTURE, String(entry.id), { t_seconds: n * 10 })), job });
    expect(await runCombine(lectureJob, async () => t.deps)).toEqual({ item_id: LECTURE, status: 'ready' });
    const given = said(t).attached ?? [];
    expect(given).toHaveLength(12);
    expect(Math.max(...given.map((entry) => entry.text.length))).toBeLessThanOrEqual(1500);
    expect(given.reduce((sum, entry) => sum + entry.text.length, 0)).toBeLessThanOrEqual(12_000);
    expect(attached(t)).toHaveLength(12);
  });
});

// ------------------------------------------------------------------ attached before the recording was read

describe('a recording read for the first time', () => {
  const segment = (ord: number): Row => ({ id: `seg-${ord}`, item_id: LECTURE, user_id: USER, ord, t_start_seconds: ord * 60, t_end_seconds: ord * 60 + 61, overlap_seconds: ord === 0 ? 0 : 1, gap_seconds: 0, audio_path: `${USER}/${LECTURE}/seg-${String(ord).padStart(4, '0')}.m4a`, status: 'done', attempts: 1, error: null, text: fakeTranscript(ord, ord === 0 ? 0 : 1) });
  const stopped = () => lecture({ status: 'queued', raw_text: null, view_data: null, view: null });
  const ingest = { id: JOB, user_id: USER, item_id: LECTURE, stage: 'ingest', status: 'queued' };

  it('takes in what was attached while it ran, once that has been read too', async () => {
    const t = setup({ items: [stopped(), photo({ hidden_in_areas: true })], relations: [page(LECTURE, PHOTO, { t_seconds: 61.2 })], job: ingest, extra: { recording_segments: [segment(0), segment(1)] } });
    expect(await runPipeline(lectureJob, async () => t.deps, noWait)).toEqual({ item_id: LECTURE, status: 'ready' });
    const data = TranscriptData.parse(t.row(LECTURE).view_data);
    expect(data.attached?.map((entry) => [entry.item_id, entry.t])).toEqual([[PHOTO, 61]]);
    expect([t.row(LECTURE).type, t.row(LECTURE).status, t.row(LECTURE).rewriting]).toEqual(['recording', 'ready', false]);
    expect(t.row(PHOTO).hidden_in_areas).toBe(true);
    // Read once: the photo was ready, so the first write-up already had it.
    expect(t.understand).toHaveBeenCalledTimes(1);
  });

  it('is written once more for an attachment that was still being read when its own read ended', async () => {
    const t = setup({ items: [stopped(), photo({ hidden_in_areas: true, status: 'extracting' })], relations: [page(LECTURE, PHOTO, { t_seconds: 61 })], job: ingest, extra: { recording_segments: [segment(0), segment(1)] } });
    let waits = 0;
    const runner = { step: <T>(_name: string, run: () => Promise<T>) => run(), wait: async (name: string) => { if (name.startsWith('combine-wait') && ++waits === 1) t.row(PHOTO).status = 'ready'; } };
    expect(await runPipeline(lectureJob, async () => t.deps, runner)).toEqual({ item_id: LECTURE, status: 'ready' });
    expect(TranscriptData.parse(t.row(LECTURE).view_data).attached?.map((entry) => entry.item_id)).toEqual([PHOTO]);
    expect(t.understand).toHaveBeenCalledTimes(2);
    expect(said(t, 0).attached).toBeUndefined();
    expect(said(t, 1).attached).toHaveLength(1);
    expect([t.row(LECTURE).rewriting, t.row(LECTURE).status]).toEqual([false, 'ready']);
    // The job that read the recording is still the job that read the recording.
    expect(t.store.table('job_log')[0].stage).toBe('ingest');
  });

  it('that fails gives back what was attached to it: nothing stays hidden behind a recording that cannot be opened', async () => {
    const t = setup({ items: [stopped(), photo({ hidden_in_areas: true })], relations: [page(LECTURE, PHOTO, { t_seconds: 3 })], job: ingest, extra: { recording_segments: [] } });
    expect(await runPipeline(lectureJob, async () => t.deps, noWait)).toEqual({ item_id: LECTURE, status: 'failed' });
    expect([t.pages(LECTURE), t.row(PHOTO).hidden_in_areas]).toEqual([[], false]);
  });
});
