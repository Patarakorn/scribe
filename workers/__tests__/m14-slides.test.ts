// M14, part 3, in the worker: a lecture with its slides attached. When the recording is written
// up, the model is asked once which slide was up when, and the answer is kept in the recording's
// view. It is kept as it is while the transcript and the deck stay the same, asked again when
// either changes, and never stands in the way of the recording being written.
import { fakeSlideMatchRaw, fakeTranscript } from '@scribe/shared/fake-ai';
import { FAKE_TABLE_SLIDES } from '@scribe/shared/fake-deck';
import { clockLabel, parseTimedText } from '@scribe/shared/links';
import { recordingRawText, stitchSegments } from '@scribe/shared/recording';
import { SLIDE_WINDOW_CHARS } from '@scribe/shared/slides';
import { TranscriptData } from '@scribe/shared/understand';
import { describe, expect, it, vi } from 'vitest';

import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { runCombine } from '../src/pipeline/combine';
import { runRewrite } from '../src/pipeline/rewrite';
import { runPipeline } from '../src/pipeline/run';
import type { Ai, PipelineDeps, Row } from '../src/pipeline/types';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const NOW = '2026-12-30T16:00:00.000Z';
const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66ae${String(n).padStart(2, '0')}`;
const LECTURE = id(1);
const DECK = id(2);
const PHOTO = id(3);
const OTHER_DECK = id(4);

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

const TITLES = FAKE_TABLE_SLIDES.map(([title]) => title);
const slide = (n: number, title: string) => ({ n, image_path: `${USER}/${DECK}/deck/page-${n}.jpg`, thumb_path: `${USER}/${DECK}/deck/thumb-${n}.jpg`, title, notes: `Notes on slide ${n}.`, terms: [] });
const deck = (itemId = DECK, over: Row = {}) =>
  save(itemId, {
    type: 'document',
    title: 'Lecture 14 slides',
    view: 'deck',
    raw_text: TITLES.join('\n'),
    original_mime: 'application/pdf',
    original_path: `${USER}/${itemId}/original.pdf`,
    hidden_in_areas: true,
    view_data: { page_count: TITLES.length, key_points: [], pages: TITLES.map((title, index) => slide(index + 1, title)) },
    captured_at: '2026-12-30T15:05:00.000Z',
    ...over,
  });
const transcript = (minutes: number) => recordingRawText(stitchSegments(Array.from({ length: minutes }, (_, ord) => ({ ord, t_start: ord * 60, t_end: ord * 60 + 60, overlap: 0, gap: 0, text: fakeTranscript(ord) }))));
const TRANSCRIPT = transcript(3);
const lecture = (over: Row = {}) =>
  save(LECTURE, { type: 'recording', title: 'Lecture 14', view: 'transcript', raw_text: TRANSCRIPT, duration_seconds: 180, rewriting: true, view_data: { summary: ['A lecture.'], key_points: [], chapters: [{ t_start: 0, title: 'Opening', summary: null }] }, ...over });

function setup(seed: { items: Row[]; relations?: Row[]; job?: Row; extra?: Record<string, Row[]> }, ai: Partial<Ai> = {}) {
  const store = memory({
    profiles: [{ id: USER, timezone: 'America/New_York', settings: { suggestions_on: true } }],
    areas: [],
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
    job_log: [seed.job ?? { id: JOB, user_id: USER, item_id: LECTURE, stage: 'combine', status: 'queued' }],
    ...seed.extra,
  });
  const fake = createFakeAi();
  const matchSlides = vi.fn(ai.matchSlides ?? fake.matchSlides!);
  const deps: PipelineDeps = { db: store.db, ai: { ...fake, ...ai, matchSlides }, links: createFakeResolver(), now: () => NOW };
  const row = (itemId: string) => store.table('items').find((entry) => entry.id === itemId)!;
  const slides = () => TranscriptData.parse(row(LECTURE).view_data).slides;
  return { store, deps, row, slides, matchSlides };
}
const job = { job_id: JOB, item_id: LECTURE, user_id: USER };
const noWait = { step: <T>(_name: string, run: () => Promise<T>) => run(), wait: async () => {} };
const withDeck = (over: Row = {}, more: { items?: Row[]; relations?: Row[] } = {}) => ({ items: [lecture(over), deck(), ...(more.items ?? [])], relations: [page(LECTURE, DECK, { t_seconds: 4 }), ...(more.relations ?? [])] });

describe('a lecture with its slides attached', () => {
  it('is written with which slide was up when: in slide order, each at the start of a line that was said', async () => {
    const t = setup(withDeck());
    expect(await runCombine(job, async () => t.deps)).toEqual({ item_id: LECTURE, status: 'ready' });
    const slides = t.slides()!;
    expect(slides.item_id).toBe(DECK);
    expect(slides.spans.map((span) => span.n)).toEqual([1, 2, 4, 5]);
    const starts = parseTimedText(TRANSCRIPT).map((line) => line.t);
    for (const span of slides.spans) expect(starts).toContain(span.t);
    expect(slides.spans.every((span, index) => index === 0 || span.t >= slides.spans[index - 1].t)).toBe(true);
    // It is still a recording, and what was attached is still listed.
    const row = t.row(LECTURE);
    expect([row.type, row.view, row.raw_text, row.rewriting]).toEqual(['recording', 'transcript', TRANSCRIPT, false]);
    expect(TranscriptData.parse(row.view_data).attached?.map((entry) => entry.item_id)).toEqual([DECK]);
  });

  it('shows the model every slide by its number, title and note, and the lines that were said', async () => {
    const t = setup(withDeck());
    await runCombine(job, async () => t.deps);
    expect(t.matchSlides).toHaveBeenCalledTimes(1);
    const given = t.matchSlides.mock.calls[0][0];
    expect(given.title).toBe('Lecture 14');
    expect(given.slides).toEqual(TITLES.map((title, index) => ({ n: index + 1, title, text: `Notes on slide ${index + 1}.` })));
    expect(given.lines).toEqual(parseTimedText(TRANSCRIPT));
  });

  it('logs what the question cost, as its own stage', async () => {
    const t = setup(withDeck());
    await runCombine(job, async () => t.deps);
    expect(t.store.table('job_log').filter((entry) => entry.stage === 'slides')).toMatchObject([{ item_id: LECTURE, status: 'done', model: 'stand-in' }]);
  });

  it('keeps the answer when it is written again and nothing it was made from changed', async () => {
    const t = setup(withDeck());
    await runCombine(job, async () => t.deps);
    const first = t.slides();
    t.row(LECTURE).rewriting = true;
    t.store.table('job_log').push({ id: id(90), user_id: USER, item_id: LECTURE, stage: 'rewrite', status: 'queued' });
    expect(await runRewrite({ ...job, job_id: id(90) }, async () => t.deps)).toMatchObject({ status: 'ready' });
    expect(t.matchSlides).toHaveBeenCalledTimes(1);
    expect(t.slides()).toEqual(first);
  });

  it('asks again when the transcript changed ("Transcribe again")', async () => {
    const t = setup(withDeck());
    await runCombine(job, async () => t.deps);
    const first = t.slides()!;
    Object.assign(t.row(LECTURE), { rewriting: true, raw_text: transcript(2) });
    await runCombine(job, async () => t.deps);
    expect(t.matchSlides).toHaveBeenCalledTimes(2);
    expect(t.slides()!.key).not.toBe(first.key);
    const starts = parseTimedText(transcript(2)).map((line) => line.t);
    for (const span of t.slides()!.spans) expect(starts).toContain(span.t);
  });

  it('is written all the same when the question fails: the slides are listed with no times, and it is asked again next time', async () => {
    const t = setup(withDeck(), { matchSlides: async () => Promise.reject(new Error('the model is away')) });
    expect(await runCombine(job, async () => t.deps)).toEqual({ item_id: LECTURE, status: 'ready' });
    expect(t.slides()).toEqual({ item_id: DECK, key: '', spans: [] });
    expect(t.row(LECTURE).rewriting).toBe(false);
    t.row(LECTURE).rewriting = true;
    await runCombine(job, async () => t.deps);
    expect(t.matchSlides).toHaveBeenCalledTimes(2);
  });

  it('keeps nothing of an answer that is not one', async () => {
    const t = setup(withDeck(), { matchSlides: async () => ({ raw: { slides: [{ n: 99, at: 'never' }, 'slide 2'] }, usage: { model: 'stand-in', input_tokens: 0, output_tokens: 0 } }) });
    await runCombine(job, async () => t.deps);
    expect(t.slides()!.spans).toEqual([]);
  });

  it('has no slides when nothing attached is a deck, and the model is not asked', async () => {
    const photo = save(PHOTO, { type: 'photo', title: 'Whiteboard', raw_text: 'A table of answers, on the board.', original_mime: 'image/jpeg', original_path: `${USER}/${PHOTO}/original.jpg`, hidden_in_areas: true });
    const t = setup({ items: [lecture(), photo], relations: [page(LECTURE, PHOTO, { t_seconds: 4 })] });
    await runCombine(job, async () => t.deps);
    expect(t.slides()).toBeUndefined();
    expect(t.matchSlides).not.toHaveBeenCalled();
  });

  it('loses them when the deck is taken out again', async () => {
    const t = setup(withDeck());
    await runCombine(job, async () => t.deps);
    expect(t.slides()).toBeDefined();
    const relations = t.store.table('item_relations');
    relations.splice(0, relations.length);
    t.row(LECTURE).rewriting = true;
    await runCombine(job, async () => t.deps);
    expect(t.slides()).toBeUndefined();
  });

  it('goes by the first deck when two are attached', async () => {
    const t = setup(withDeck({}, { items: [deck(OTHER_DECK, { title: 'Another deck', captured_at: '2026-12-30T15:06:00.000Z' })], relations: [page(LECTURE, OTHER_DECK, { t_seconds: 90 })] }));
    await runCombine(job, async () => t.deps);
    expect(t.slides()!.item_id).toBe(DECK);
    expect(t.matchSlides).toHaveBeenCalledTimes(1);
  });

  it('works with a model that cannot be asked: the slides are listed with no times', async () => {
    const t = setup(withDeck());
    const { matchSlides: _none, ...rest } = t.deps.ai;
    expect(await runCombine(job, async () => ({ ...t.deps, ai: rest }))).toEqual({ item_id: LECTURE, status: 'ready' });
    expect(t.slides()).toEqual({ item_id: DECK, key: '', spans: [] });
  });
});

describe('a long lecture with its slides attached (after M14\'s first review)', () => {
  // Six hundred lines, one every ten seconds: about seventy thousand characters, so three parts.
  const filler = 'and so we carry on with the argument, one step after another, until the whole of it is on the board for everyone to see';
  const SAID: Record<number, number> = { 0: 0, 250: 1, 598: 3 };
  const long = `Transcript:\n${Array.from({ length: 600 }, (_, index) => `[${clockLabel(index * 10)}] ${index in SAID ? `Now, ${TITLES[SAID[index]].toLowerCase()}.` : filler}`).join('\n')}`;
  const chars = (lines: readonly { text: string }[]) => lines.reduce((sum, line) => sum + line.text.length, 0);

  it('is asked about in parts, each told which slide the speaker was on, and the slide that came up at the very end is found', async () => {
    const t = setup(withDeck({ raw_text: long, duration_seconds: 6000 }));
    expect(await runCombine(job, async () => t.deps)).toEqual({ item_id: LECTURE, status: 'ready' });
    const calls = t.matchSlides.mock.calls.map(([input]) => input);
    expect(calls.length).toBeGreaterThan(1);
    for (const call of calls) expect(chars(call.lines)).toBeLessThanOrEqual(SLIDE_WINDOW_CHARS);
    expect(calls.flatMap((call) => call.lines)).toHaveLength(600);
    expect(calls.map((call) => [call.part, call.parts])).toEqual(calls.map((_, index) => [index + 1, calls.length]));
    // Every part is shown the whole deck; the last is told the speaker was on slide 2.
    for (const call of calls) expect(call.slides).toHaveLength(TITLES.length);
    expect([calls[0].on, calls.at(-1)!.on]).toEqual([null, 2]);
    expect(t.slides()!.spans).toEqual([{ n: 1, t: 0 }, { n: 2, t: 2500 }, { n: 4, t: 5980 }]);
  });

  it('logs what all the parts cost together', async () => {
    const t = setup(withDeck({ raw_text: long, duration_seconds: 6000 }), { matchSlides: async (input) => ({ raw: fakeSlideMatchRaw(input), usage: { model: 'stand-in', input_tokens: 100, output_tokens: 10 } }) });
    await runCombine(job, async () => t.deps);
    const parts = t.matchSlides.mock.calls.length;
    expect(t.store.table('job_log').filter((entry) => entry.stage === 'slides')).toMatchObject([{ input_tokens: 100 * parts, output_tokens: 10 * parts }]);
  });

  it('takes from a part only what it says about its own lines', async () => {
    // Every part answers that slide 5 came up at 0:10, and slide 3 at its own first line.
    const t = setup(withDeck({ raw_text: long, duration_seconds: 6000 }), { matchSlides: async (input) => ({ raw: { slides: [{ n: 5, at: '0:10' }, { n: 3, at: clockLabel(input.lines[0].t) }] }, usage: { model: 'stand-in', input_tokens: 0, output_tokens: 0 } }) });
    await runCombine(job, async () => t.deps);
    // The first part's own answers are kept (slide 3 at 0:00; slide 5 would be on a later line); the later parts' "0:10" is not theirs to give.
    expect(t.slides()!.spans).toEqual([{ n: 3, t: 0 }, { n: 5, t: 10 }]);
  });
});

describe('a lecture read for the first time with its slides already attached', () => {
  const segment = (ord: number): Row => ({ id: `seg-${ord}`, item_id: LECTURE, user_id: USER, ord, t_start_seconds: ord * 60, t_end_seconds: ord * 60 + 60, overlap_seconds: 0, gap_seconds: 0, audio_path: `${USER}/${LECTURE}/seg-${String(ord).padStart(4, '0')}.m4a`, status: 'done', attempts: 1, error: null, text: fakeTranscript(ord) });

  it('has them matched by the end of that read', async () => {
    const t = setup({
      items: [lecture({ status: 'queued', rewriting: false, raw_text: null, view_data: null, view: null }), deck()],
      relations: [page(LECTURE, DECK, { t_seconds: 4 })],
      job: { id: JOB, user_id: USER, item_id: LECTURE, stage: 'ingest', status: 'queued' },
      extra: { recording_segments: [segment(0), segment(1), segment(2)] },
    });
    expect(await runPipeline(job, async () => t.deps, noWait)).toEqual({ item_id: LECTURE, status: 'ready' });
    expect(t.slides()!.spans.map((span) => span.n)).toEqual([1, 2, 4, 5]);
    expect(t.matchSlides).toHaveBeenCalledTimes(1);
  });
});
