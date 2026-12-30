// Recording on the server (PRD 8.3, 8.4): one segment at a time while it runs, the whole
// recording once at Stop, Transcribe again, and the sweeper that deletes audio after 7 days.
import { fakeTranscript } from '@scribe/shared/fake-ai';
import { executionName, JOB_VERSION, parseJobMessage } from '@scribe/shared/jobs';
import { parseTimedText } from '@scribe/shared/links';
import { audioPath, BUCKET_AUDIO, gapLine, MISSING_LINE } from '@scribe/shared/recording';
import type { SQSEvent } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';

import { retranscribeJob, segmentJob } from '../../supabase/functions/_shared/job-message';
import { createDispatchHandler } from '../src/dispatch';
import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { runRetranscribe } from '../src/pipeline/retranscribe';
import { runPipeline } from '../src/pipeline/run';
import { transcribeSegment } from '../src/pipeline/segment';
import { PermanentError, type Ai, type PipelineDeps, type Row } from '../src/pipeline/types';
import { createSegmentHandler } from '../src/segment';
import { sweep } from '../src/sweeper-core';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OTHER = '11111111-2222-4333-8444-555555555555';
const ITEM = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const NOW = '2026-12-20T16:00:00.000Z';
const SCHOOL = 'a0000001-0000-4000-8000-000000000000';
const FUN = 'a0000003-0000-4000-8000-000000000000';
const AUDIO = new Uint8Array([1, 2, 3]);

const recording = (over: Row = {}): Row => ({
  id: ITEM,
  user_id: USER,
  type: 'recording',
  status: 'recording',
  error: null,
  raw_text: null,
  context_note: null,
  title: 'Recording Dec 20',
  title_edited: false,
  dek: null,
  rewriting: false,
  original_path: null,
  original_mime: null,
  original_name: null,
  original_width: null,
  original_height: null,
  source_url: null,
  duration_seconds: null,
  audio_delete_after: null,
  audio_deleted_at: null,
  recovered_seconds: null,
  triage: null,
  captured_at: '2026-12-20T15:00:00.000Z',
  created_at: '2026-12-20T15:00:00.000Z',
  deleted_at: null,
  ...over,
});

const part = (ord: number, over: Row = {}): Row => ({
  id: `seg-${ord}`,
  item_id: ITEM,
  user_id: USER,
  ord,
  t_start_seconds: ord * 60,
  t_end_seconds: ord * 60 + 61,
  overlap_seconds: ord === 0 ? 0 : 1,
  gap_seconds: 0,
  audio_path: audioPath(USER, ITEM, ord),
  status: 'queued',
  attempts: 0,
  error: null,
  text: null,
  ...over,
});
const heard = (ord: number, over: Row = {}) => part(ord, { status: 'done', text: fakeTranscript(ord, ord === 0 ? 0 : 1), ...over });

function setup(seed: Record<string, Row[]> = {}, ai: Partial<Ai> = {}, segments = 3) {
  const files: Record<string, Uint8Array> = {};
  for (let ord = 0; ord < Math.max(segments, 400); ord++) files[`${BUCKET_AUDIO}/${audioPath(USER, ITEM, ord)}`] = AUDIO;
  const store = memory(
    {
      profiles: [{ id: USER, timezone: 'America/New_York', settings: { suggestions_on: true } }],
      areas: [
        { id: SCHOOL, user_id: USER, name: 'School', emoji: '🎓', created_by: 'user', sort: 0, deleted_at: null },
        { id: FUN, user_id: USER, name: 'Fun', emoji: '🎈', created_by: 'user', sort: 1, deleted_at: null },
      ],
      goals: [],
      items: [recording()],
      recording_segments: [],
      recording_notes: [],
      item_areas: [],
      job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'segment', status: 'queued' }],
      ...seed,
    },
    files,
  );
  const fake = createFakeAi();
  const calls = { transcribe: vi.fn(fake.transcribe), understand: vi.fn(fake.understand), chapter: vi.fn(fake.chapter), triage: vi.fn(fake.triage) };
  const deps: PipelineDeps = { db: store.db, ai: { ...fake, ...calls, ...ai }, links: createFakeResolver(), now: () => NOW };
  return { store, deps, calls, item: () => store.table('items')[0], segments: () => [...store.table('recording_segments')].sort((a, b) => Number(a.ord) - Number(b.ord)) };
}

// ------------------------------------------------------------------ one segment

describe('segment', () => {
  const job = (ord: number) => ({ job_id: JOB, item_id: ITEM, user_id: USER, ord });

  it('transcribes a segment and writes its text', async () => {
    const { deps, segments, store, calls } = setup({ recording_segments: [part(0)] });
    expect(await transcribeSegment(job(0), deps)).toEqual({ status: 'done' });
    expect(segments()[0]).toMatchObject({ status: 'done', text: fakeTranscript(0), attempts: 1 });
    expect(calls.transcribe).toHaveBeenCalledTimes(1);
    expect(calls.transcribe.mock.calls[0][0]).toMatchObject({ bytes: AUDIO, prompt: null, ord: 0 });
    expect(store.table('job_log')[0]).toMatchObject({ status: 'done' });
  });

  it('gives the model the last sentence of the segment before as context', async () => {
    const { deps, calls } = setup({ recording_segments: [heard(0, { text: 'We covered tables. Now the knapsack problem' }), part(1)] });
    await transcribeSegment(job(1), deps);
    expect(calls.transcribe.mock.calls[0][0]).toMatchObject({ prompt: 'Now the knapsack problem', ord: 1, overlap: 1 });
  });

  it('transcribes a segment once, however often its job arrives', async () => {
    const { deps, calls } = setup({ recording_segments: [part(0)] });
    const [first, second] = await Promise.all([transcribeSegment(job(0), deps), transcribeSegment(job(0), deps)]);
    expect([first.status, second.status].sort()).toEqual(['done', 'skipped']);
    expect(calls.transcribe).toHaveBeenCalledTimes(1);
  });

  it('touches nothing for a job that names the wrong owner', async () => {
    const { deps, calls, segments } = setup({ recording_segments: [part(0)] });
    expect(await transcribeSegment({ ...job(0), user_id: OTHER }, deps)).toEqual({ status: 'skipped' });
    expect(calls.transcribe).not.toHaveBeenCalled();
    expect(segments()[0].status).toBe('queued');
  });

  it('puts the segment back and fails loudly when the model hiccups, so the job is tried again', async () => {
    const transcribe = vi.fn().mockRejectedValue(new Error('model call failed with 503'));
    const { deps, segments } = setup({ recording_segments: [part(0)] }, { transcribe });
    await expect(transcribeSegment(job(0), deps)).rejects.toThrow(/503/);
    expect(segments()[0]).toMatchObject({ status: 'queued', attempts: 1 });
  });

  it('gives up on a segment after three tries, or at once when trying again cannot help', async () => {
    const flaky = setup({ recording_segments: [part(0, { attempts: 2 })] }, { transcribe: vi.fn().mockRejectedValue(new Error('model call failed with 503')) });
    expect(await transcribeSegment(job(0), flaky.deps)).toEqual({ status: 'failed' });
    expect(flaky.segments()[0]).toMatchObject({ status: 'failed', attempts: 3 });

    const refused = setup({ recording_segments: [part(0)] }, { transcribe: vi.fn().mockRejectedValue(new PermanentError('Scribe couldn’t read this one.')) });
    expect(await transcribeSegment(job(0), refused.deps)).toEqual({ status: 'failed' });
    expect(refused.segments()[0]).toMatchObject({ status: 'failed' });
    expect(refused.store.table('job_log')[0]).toMatchObject({ status: 'failed' });
  });

  it('fails a segment whose audio never arrived', async () => {
    const { deps, segments } = setup({ recording_segments: [part(0, { audio_path: `${USER}/${ITEM}/seg-9999.m4a` })] });
    expect(await transcribeSegment(job(0), deps)).toEqual({ status: 'failed' });
    expect(segments()[0].status).toBe('failed');
  });

  it('files the recording after its first minute, when it is sure where it belongs', async () => {
    const { deps, store, calls } = setup({ recording_segments: [part(0)] });
    await transcribeSegment(job(0), deps);
    expect(store.table('item_areas')).toEqual([{ item_id: ITEM, area_id: SCHOOL, user_id: USER, assigned_by: 'ai' }]);
    expect(calls.triage.mock.calls[0][0]).toMatchObject({ type: 'recording' });
    expect(String(calls.triage.mock.calls[0][0].text)).toContain('Recording Dec 20');
  });

  it('leaves it unfiled when it is unsure, already filed, or the recording is over', async () => {
    const unsure = setup({ recording_segments: [part(0)] }, { transcribe: async () => ({ text: 'Hot pot dinner on Saturday.', usage: { model: 'stand-in', input_tokens: 0, output_tokens: 0 } }) });
    await transcribeSegment(job(0), unsure.deps);
    expect(unsure.store.table('item_areas')).toEqual([]);

    const filed = setup({ recording_segments: [part(0)], item_areas: [{ item_id: ITEM, area_id: FUN, user_id: USER, assigned_by: 'user' }] });
    await transcribeSegment(job(0), filed.deps);
    expect(filed.store.table('item_areas')).toHaveLength(1);
    expect(filed.calls.triage).not.toHaveBeenCalled();

    const over = setup({ items: [recording({ status: 'queued' })], recording_segments: [part(0)] });
    await transcribeSegment(job(0), over.deps);
    expect(over.calls.triage).not.toHaveBeenCalled();
  });

  it('runs as a plain Lambda that takes the job message', async () => {
    const { deps, segments } = setup({ recording_segments: [part(0)] });
    const handler = createSegmentHandler({ loadPipeline: async () => deps });
    expect(await handler(segmentJob(JOB, ITEM, USER, 0))).toEqual({ job_id: JOB, status: 'done' });
    expect(segments()[0].status).toBe('done');
    await expect(handler({ v: 1, kind: 'ingest', job_id: JOB, item_id: ITEM, user_id: USER })).rejects.toThrow(/segment/);
  });
});

// ------------------------------------------------------------------ the whole recording

describe('ingest of a recording', () => {
  const job = { job_id: JOB, item_id: ITEM, user_id: USER };
  const stopped = (over: Row = {}) => recording({ status: 'queued', duration_seconds: 181, audio_delete_after: '2026-12-27T16:00:00.000Z', ...over });
  const ingestLog = [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'ingest', status: 'queued' }];
  const quick = { step: <T>(_name: string, run: () => Promise<T>) => run(), wait: vi.fn(async () => {}) };

  it('stitches the segments into a timed transcript and opens as one', async () => {
    const { deps, item, store } = setup({ items: [stopped()], recording_segments: [heard(0), heard(1), heard(2)], job_log: ingestLog });
    expect(await runPipeline(job, async () => deps, quick)).toEqual({ item_id: ITEM, status: 'ready' });
    const raw = String(item().raw_text);
    expect(raw.startsWith('Transcript:\n[0:00] Part 1.')).toBe(true);
    const said = parseTimedText(raw).map((line) => line.text).join(' ');
    expect(said).toBe([0, 1, 2].map((ord) => fakeTranscript(ord)).join(' '));
    expect(item()).toMatchObject({ status: 'ready', view: 'transcript', type: 'recording' });
    expect((item().view_data as { chapters: unknown[] }).chapters.length).toBeGreaterThan(0);
    expect(store.table('item_areas').map((row) => row.area_id)).toEqual([SCHOOL]);
    const chunks = store.table('item_chunks');
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.every((chunk) => typeof chunk.t_start_seconds === 'number')).toBe(true);
  });

  it('has the typed notes in place: in what the model reads and in what search finds', async () => {
    const notes = [{ id: 'n1', item_id: ITEM, user_id: USER, t_seconds: 75, text: 'Ask about the midterm format' }];
    const { deps, calls, store } = setup({ items: [stopped()], recording_segments: [heard(0), heard(1), heard(2)], recording_notes: notes, job_log: ingestLog });
    await runPipeline(job, async () => deps, quick);
    expect(calls.understand.mock.calls[0][0].notes).toEqual([{ t: 75, text: 'Ask about the midterm format' }]);
    const noted = store.table('item_chunks').find((chunk) => String(chunk.content).includes('Ask about the midterm format'));
    expect(noted).toBeDefined();
    // The notes stay out of the spoken transcript itself.
    expect(String(store.table('items')[0].raw_text)).not.toContain('midterm format');
  });

  it('keeps a title the person typed, and the default one for a short voice note', async () => {
    const titled = setup({ items: [stopped({ title: 'CS 124 Lecture 14', title_edited: true })], recording_segments: [heard(0)], job_log: ingestLog });
    await runPipeline(job, async () => titled.deps, quick);
    expect(titled.item().title).toBe('CS 124 Lecture 14');

    const voice = setup({ items: [stopped({ title: 'Voice note, Dec 20', duration_seconds: 20 })], recording_segments: [heard(0, { t_end_seconds: 20 })], job_log: ingestLog });
    await runPipeline(job, async () => voice.deps, quick);
    expect(voice.item()).toMatchObject({ title: 'Voice note, Dec 20', dek: 'A short recording, transcribed.' });
  });

  it('waits for a segment that is still being transcribed', async () => {
    const { deps, store, item } = setup({ items: [stopped()], recording_segments: [heard(0), part(1, { status: 'transcribing' })], job_log: ingestLog });
    const wait = vi.fn(async () => {
      Object.assign(store.table('recording_segments')[1], { status: 'done', text: fakeTranscript(1, 1) });
    });
    await runPipeline(job, async () => deps, { ...quick, wait });
    expect(wait).toHaveBeenCalledWith('extract-wait-0', expect.any(Number));
    expect(String(item().raw_text)).toContain('Part 2.');
    expect(item().status).toBe('ready');
  });

  it('transcribes what is still missing itself once it has waited long enough', async () => {
    const { deps, calls, item, segments } = setup({ items: [stopped()], recording_segments: [heard(0), part(1, { status: 'failed', attempts: 3 }), part(2, { status: 'transcribing' })], job_log: ingestLog });
    await runPipeline(job, async () => deps, quick);
    expect(quick.wait).toHaveBeenCalled();
    expect(calls.transcribe.mock.calls.map((call) => call[0].ord).sort()).toEqual([1, 2]);
    expect(segments().map((segment) => segment.status)).toEqual(['done', 'done', 'done']);
    expect(String(item().raw_text)).toContain('Part 3.');
  });

  it('says where a segment could not be transcribed and marks an interruption', async () => {
    const transcribe = vi.fn().mockRejectedValue(new PermanentError('Scribe couldn’t read this one.'));
    const { deps, item } = setup(
      { items: [stopped()], recording_segments: [heard(0), part(1, { status: 'failed', attempts: 3 }), heard(2, { overlap_seconds: 0, gap_seconds: 125 })], job_log: ingestLog },
      { transcribe },
    );
    await runPipeline(job, async () => deps, quick);
    const lines = parseTimedText(String(item().raw_text)).map((line) => line.text);
    expect(lines).toContain(MISSING_LINE);
    expect(lines).toContain(gapLine(125));
    expect(item().status).toBe('ready');
  });

  it('fails a recording with nothing in it, in words for the person', async () => {
    const empty = setup({ items: [stopped()], recording_segments: [], job_log: ingestLog });
    expect(await runPipeline(job, async () => empty.deps, quick)).toEqual({ item_id: ITEM, status: 'failed' });
    expect(empty.item()).toMatchObject({ status: 'failed', error: 'Nothing was recorded.' });

    const silent = setup({ items: [stopped()], recording_segments: [heard(0, { text: '' })], job_log: ingestLog });
    await runPipeline(job, async () => silent.deps, quick);
    expect(silent.item()).toMatchObject({ status: 'failed', error: 'Scribe heard no speech in this recording.' });
  });

  it('chapters a two-hour recording in windows and writes the page from the chapters', async () => {
    const segments = Array.from({ length: 120 }, (_, ord) => heard(ord));
    const { deps, calls, item } = setup({ items: [stopped({ duration_seconds: 7201 })], recording_segments: segments, job_log: ingestLog }, {}, 120);
    await runPipeline(job, async () => deps, quick);
    const raw = String(item().raw_text);
    expect(calls.chapter.mock.calls.length).toBeGreaterThan(1);
    // The page is written from the chapters, not from two hours of words at once.
    expect(String(calls.understand.mock.calls[0][0].rawText).length).toBeLessThan(raw.length / 2);
    const chapters = (item().view_data as { chapters: { t_start: number; title: string }[] }).chapters;
    expect(chapters.length).toBeGreaterThanOrEqual(calls.chapter.mock.calls.length);
    expect(chapters[0].t_start).toBe(0);
    expect(chapters.at(-1)!.t_start).toBeGreaterThan(3600);
    // Every chapter starts at a line that exists.
    const times = new Set(parseTimedText(raw).map((line) => line.t));
    expect(chapters.every((chapter) => times.has(chapter.t_start))).toBe(true);
    expect(item()).toMatchObject({ status: 'ready', view: 'transcript' });
    for (let ord = 0; ord < 120; ord++) expect(raw).toContain(`Part ${ord + 1}.`);
  });
});

// ------------------------------------------------------------------ Transcribe again

describe('retranscribe', () => {
  const job = { job_id: JOB, item_id: ITEM, user_id: USER };
  const ready = (over: Row = {}) => recording({ status: 'ready', rewriting: true, raw_text: 'Transcript:\n[0:00] Poor text.', view: 'transcript', duration_seconds: 121, audio_delete_after: '2026-12-27T16:00:00.000Z', ...over });
  const log = [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'retranscribe', status: 'queued' }];

  it('transcribes every segment again and rewrites the page, while the save stays readable', async () => {
    const { deps, calls, item, store } = setup({ items: [ready()], recording_segments: [part(0, { text: 'Poor text.' }), part(1, { text: 'More poor text.' })], job_log: log });
    expect(await runRetranscribe(job, async () => deps)).toEqual({ item_id: ITEM, status: 'ready' });
    expect(calls.transcribe).toHaveBeenCalledTimes(2);
    expect(String(item().raw_text)).toContain('Part 1.');
    expect(String(item().raw_text)).not.toContain('Poor text.');
    expect(item()).toMatchObject({ status: 'ready', rewriting: false });
    // Never back to "Reading…".
    expect(store.log.filter((entry) => entry.table === 'items' && entry.patch && 'status' in entry.patch)).toEqual([]);
    expect(store.table('job_log')[0]).toMatchObject({ status: 'done' });
  });

  it('keeps the old text of a segment that fails the second time', async () => {
    const transcribe = vi.fn().mockRejectedValue(new PermanentError('Scribe couldn’t read this one.'));
    const { deps, item, segments } = setup({ items: [ready()], recording_segments: [part(0, { status: 'queued', text: 'Old but readable.' })], job_log: log }, { transcribe });
    await runRetranscribe(job, async () => deps);
    expect(segments()[0]).toMatchObject({ text: 'Old but readable.', status: 'done' });
    expect(String(item().raw_text)).toContain('Old but readable.');
    expect(item().rewriting).toBe(false);
  });

  it('does nothing once the audio is gone', async () => {
    const { deps, calls, item } = setup({ items: [ready({ audio_deleted_at: '2026-12-28T00:00:00.000Z' })], recording_segments: [heard(0, { audio_path: null })], job_log: log });
    expect(await runRetranscribe(job, async () => deps)).toEqual({ item_id: ITEM, status: 'skipped' });
    expect(calls.transcribe).not.toHaveBeenCalled();
    expect(item()).toMatchObject({ rewriting: false, raw_text: 'Transcript:\n[0:00] Poor text.' });
  });
});

// ------------------------------------------------------------------ sweeper

describe('sweeper', () => {
  const OLD = 'b0000001-0000-4000-8000-000000000000';
  const LIVE = 'b0000002-0000-4000-8000-000000000000';
  const LOST = 'b0000003-0000-4000-8000-000000000000';
  const EMPTY = 'b0000004-0000-4000-8000-000000000000';
  const at = (item: string, ord: number, over: Row = {}) => part(ord, { id: `${item}-${ord}`, item_id: item, audio_path: audioPath(USER, item, ord), status: 'done', text: `Words ${ord}.`, ...over });

  function world() {
    const context = setup({
      items: [
        recording({ status: 'ready', raw_text: 'Transcript:\n[0:00] Kept.', audio_delete_after: '2026-12-27T16:00:00.000Z' }),
        recording({ id: OLD, status: 'ready', raw_text: 'Transcript:\n[0:00] Old words.', audio_delete_after: '2026-12-19T16:00:00.000Z' }),
        recording({ id: LIVE, status: 'recording', captured_at: '2026-12-20T15:30:00.000Z' }),
        recording({ id: LOST, status: 'recording', captured_at: '2026-12-17T09:00:00.000Z' }),
        recording({ id: EMPTY, status: 'recording', captured_at: '2026-12-17T09:00:00.000Z' }),
      ],
      recording_segments: [at(ITEM, 0), at(OLD, 0), at(OLD, 1), at(LIVE, 0), at(LOST, 0), at(LOST, 1, { t_end_seconds: 118.5 })],
      job_log: [],
    });
    for (const row of context.store.table('recording_segments')) context.store.files[`${BUCKET_AUDIO}/${row.audio_path}`] = AUDIO;
    return context;
  }

  it('deletes audio that is past its 7 days and keeps the transcript', async () => {
    const { store, deps } = world();
    const result = await sweep({ db: deps.db, now: deps.now });
    expect(result.audio_deleted).toBe(1);
    expect(store.files[`${BUCKET_AUDIO}/${audioPath(USER, OLD, 0)}`]).toBeUndefined();
    expect(store.files[`${BUCKET_AUDIO}/${audioPath(USER, OLD, 1)}`]).toBeUndefined();
    const old = store.table('items').find((row) => row.id === OLD)!;
    expect(old).toMatchObject({ audio_deleted_at: NOW, raw_text: 'Transcript:\n[0:00] Old words.', status: 'ready' });
    expect(store.table('recording_segments').filter((row) => row.item_id === OLD).map((row) => [row.audio_path, row.text])).toEqual([[null, 'Words 0.'], [null, 'Words 1.']]);
  });

  it('leaves audio that still has days left, and a recording in progress', async () => {
    const { store, deps } = world();
    await sweep({ db: deps.db, now: deps.now });
    expect(store.files[`${BUCKET_AUDIO}/${audioPath(USER, ITEM, 0)}`]).toBeDefined();
    expect(store.files[`${BUCKET_AUDIO}/${audioPath(USER, LIVE, 0)}`]).toBeDefined();
    expect(store.table('items').find((row) => row.id === LIVE)).toMatchObject({ status: 'recording', audio_deleted_at: null });
  });

  it('finishes a recording that was abandoned, as far as its audio got', async () => {
    const { store, deps } = world();
    const start = vi.fn(async () => {});
    const result = await sweep({ db: deps.db, now: deps.now, start });
    expect(result.closed).toBe(1);
    const lost = store.table('items').find((row) => row.id === LOST)!;
    // Its audio is kept, like any other recording's (M10).
    expect(lost).toMatchObject({ status: 'queued', duration_seconds: 119, recovered_seconds: 119, audio_delete_after: null });
    const queued = store.table('job_log').filter((row) => row.item_id === LOST);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ stage: 'ingest', status: 'queued', user_id: USER });
    expect(start).toHaveBeenCalledWith({ v: JOB_VERSION, kind: 'ingest', job_id: queued[0].id, item_id: LOST, user_id: USER });
  });

  it('gives an abandoned recording seven days when its owner turned "Keep original audio" off', async () => {
    const { store, deps } = world();
    store.table('profiles')[0].settings = { keep_audio: false };
    await sweep({ db: deps.db, now: deps.now });
    expect(store.table('items').find((row) => row.id === LOST)).toMatchObject({ status: 'queued', audio_delete_after: '2026-12-27T16:00:00.000Z' });
  });

  it('removes an abandoned recording that never got any audio', async () => {
    const { store, deps } = world();
    await sweep({ db: deps.db, now: deps.now });
    expect(store.table('items').find((row) => row.id === EMPTY)).toMatchObject({ deleted_at: NOW });
  });

  it('can run twice and change nothing the second time', async () => {
    const { deps } = world();
    await sweep({ db: deps.db, now: deps.now });
    expect(await sweep({ db: deps.db, now: deps.now })).toEqual({ audio_deleted: 0, closed: 0, removed: 0, shown: 0, accounts: 0, purged: 0, files: 0, devices: 0 });
  });
});

// ------------------------------------------------------------------ the queue

describe('recording jobs on the queue', () => {
  const ingestArn = 'arn:aws:lambda:us-east-2:123456789012:function:scribe-ingest:live';
  const segmentArn = 'arn:aws:lambda:us-east-2:123456789012:function:scribe-segment';
  const event = (...bodies: unknown[]) => ({ Records: bodies.map((body, index) => ({ messageId: `m${index + 1}`, body: JSON.stringify(body) })) }) as unknown as SQSEvent;

  it('builds segment and retranscribe jobs the worker accepts', () => {
    const segment = parseJobMessage(JSON.stringify(segmentJob(JOB, ITEM, USER, 7)));
    expect(segment).toEqual({ ok: true, message: { v: 1, kind: 'segment', job_id: JOB, item_id: ITEM, user_id: USER, ord: 7 } });
    const again = parseJobMessage(JSON.stringify(retranscribeJob(JOB, ITEM, USER)));
    expect(again).toEqual({ ok: true, message: { v: 1, kind: 'retranscribe', job_id: JOB, item_id: ITEM, user_id: USER } });
    expect(again.ok && executionName(again.message)).toBe(`retranscribe-${JOB}`);
  });

  it('sends a segment to the plain segment function and everything else to the durable one', async () => {
    const invoke = vi.fn().mockResolvedValue({ StatusCode: 202 });
    const handler = createDispatchHandler({ invoke, ingestFunctionArn: ingestArn, segmentFunctionArn: segmentArn });
    const result = await handler(event(segmentJob(JOB, ITEM, USER, 0), retranscribeJob(JOB, ITEM, USER)));
    expect(result).toEqual({ batchItemFailures: [] });
    expect(invoke.mock.calls[0][0]).toMatchObject({ FunctionName: segmentArn, InvocationType: 'Event' });
    expect(invoke.mock.calls[0][0]).not.toHaveProperty('DurableExecutionName');
    expect(invoke.mock.calls[1][0]).toMatchObject({ FunctionName: ingestArn, InvocationType: 'Event', DurableExecutionName: `retranscribe-${JOB}` });
  });

  it('reports a segment message whose function could not be started', async () => {
    const invoke = vi.fn().mockRejectedValue(new Error('TooManyRequestsException'));
    const handler = createDispatchHandler({ invoke, ingestFunctionArn: ingestArn, segmentFunctionArn: segmentArn });
    expect(await handler(event(segmentJob(JOB, ITEM, USER, 0)))).toEqual({ batchItemFailures: [{ itemIdentifier: 'm1' }] });
  });
});
