// Recording (PRD 8): a recording is opened, receives its segments one by one, and is closed at
// Stop. "Transcribe again" queues a second pass while the audio still exists.
import { assert, assertEquals, assertFalse, assertStringIncludes } from '@std/assert';

import { handleCapture } from '../../capture/handler.ts';
import { backend, CAPTURE_TOKEN, FUN, ITEM, NOW, post, SCHOOL, sha256, share, TOKEN_B, USER_A, USER_B, withConsole } from './backend.ts';

const json = async (response: Response) => (await response.json()) as Record<string, any>;
const start = (over: Record<string, unknown> = {}) => ({ action: 'record_start', id: ITEM, captured_at: '2026-12-24T14:00:00.000Z', timezone: 'America/New_York', title: 'Recording Dec 24', ...over });
const segment = (ord: number, over: Record<string, unknown> = {}) => ({ action: 'segment', id: ITEM, ord, t_start: ord * 60, t_end: ord * 60 + 61.03, overlap: ord === 0 ? 0 : 1.03, gap: 0, ...over });
const stop = (over: Record<string, unknown> = {}) => ({ action: 'record_stop', id: ITEM, duration_seconds: 121.4, title: 'Recording Dec 24', title_edited: false, ...over });
const path = (ord: number, user = USER_A) => `audio/${user}/${ITEM}/seg-${String(ord).padStart(4, '0')}.m4a`;

/** A backend with a recording under way and `count` segments already in Storage. */
async function recording(count = 0, options: Parameters<typeof backend>[0] = {}) {
  const b = backend(options);
  assertEquals((await handleCapture(post(start()), b.deps)).status, 200);
  for (let ord = 0; ord < count; ord++) b.files.add(path(ord));
  return b;
}

// ------------------------------------------------------------------ record_start

Deno.test('capture: record_start opens a recording for the caller and reads nothing yet', async () => {
  const b = backend();
  const response = await handleCapture(post(start()), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { id: ITEM, status: 'recording' });

  const item = b.tables.items[0];
  assertEquals([item.user_id, item.type, item.status, item.title, item.title_edited], [USER_A, 'recording', 'recording', 'Recording Dec 24', false]);
  assertEquals(item.captured_at, '2026-12-24T14:00:00.000Z');
  assertEquals(b.tables.job_log.length, 0);
  assertEquals(b.sqsCalls().length, 0);
  assertEquals(b.openaiCalls().length, 0);
  assertEquals(b.tables.usage_daily[0].captures, 1);
});

Deno.test('capture: record_start sent twice opens one recording, and an id that is someone else’s is refused', async () => {
  const b = await recording();
  const again = await handleCapture(post(start()), b.deps);
  assertEquals(again.status, 200);
  assertEquals(await json(again), { id: ITEM, status: 'recording', duplicate: true });
  assertEquals(b.tables.items.length, 1);
  assertEquals(b.tables.usage_daily[0].captures, 1);

  const other = await handleCapture(post(start(), TOKEN_B), b.deps);
  assertEquals(other.status, 409);
  assertEquals(b.tables.items.length, 1);
});

// ------------------------------------------------------------------ segment

Deno.test('capture: a segment whose audio is in Storage is recorded and queued for transcription', async () => {
  const b = await recording(1);
  const response = await handleCapture(post(segment(0)), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { id: ITEM, ord: 0, status: 'queued' });

  const row = b.tables.recording_segments[0];
  assertEquals([row.item_id, row.user_id, row.ord, row.status], [ITEM, USER_A, 0, 'queued']);
  assertEquals([row.t_start_seconds, row.t_end_seconds, row.overlap_seconds, row.gap_seconds], [0, 61.03, 0, 0]);
  // The path is worked out here from who is calling. The phone never names it.
  assertEquals(row.audio_path, `${USER_A}/${ITEM}/seg-0000.m4a`);

  const jobs = b.tables.job_log.filter((job) => job.stage === 'segment');
  assertEquals(jobs.length, 1);
  assertEquals([jobs[0].item_id, jobs[0].user_id, jobs[0].status], [ITEM, USER_A, 'queued']);
  assertEquals(JSON.parse(JSON.parse(b.sqsCalls()[0].body).MessageBody), { v: 1, kind: 'segment', job_id: jobs[0].id, item_id: ITEM, user_id: USER_A, ord: 0 });
  // The length of what was recorded is counted for the day.
  assertEquals(b.tables.usage_daily[0].recording_seconds, 61);
});

Deno.test('capture: the same segment sent twice is queued once', async () => {
  const b = await recording(1);
  await handleCapture(post(segment(0)), b.deps);
  const again = await handleCapture(post(segment(0)), b.deps);
  assertEquals(again.status, 200);
  assertEquals((await json(again)).status, 'queued');
  assertEquals(b.tables.recording_segments.length, 1);
  assertEquals(b.tables.job_log.filter((job) => job.stage === 'segment').length, 1);
  assertEquals(b.sqsCalls().length, 1);
  assertEquals(b.tables.usage_daily[0].recording_seconds, 61);
});

Deno.test('capture: a segment is refused when its audio is not in Storage', async () => {
  const b = await recording(0);
  const response = await handleCapture(post(segment(0)), b.deps);
  assertEquals(response.status, 409);
  assertEquals((await json(response)).error, 'audio_missing');
  assertEquals(b.tables.recording_segments.length, 0);
  assertEquals(b.sqsCalls().length, 0);
});

Deno.test('capture: a second person cannot add a segment to someone else’s recording', async () => {
  const b = await recording(1);
  // Even with audio under their own folder at the same item id.
  b.files.add(path(0, USER_B));
  const response = await handleCapture(post(segment(0), TOKEN_B), b.deps);
  assertEquals(response.status, 404);
  assertEquals(b.tables.recording_segments.length, 0);
  assertEquals(b.sqsCalls().length, 0);
});

Deno.test('capture: a segment for a save that is not an open recording is refused', async () => {
  const b = await recording(1);
  b.tables.items[0].status = 'ready';
  const closed = await handleCapture(post(segment(0)), b.deps);
  assertEquals(closed.status, 409);
  assertEquals((await json(closed)).error, 'closed');

  b.tables.items[0].status = 'recording';
  b.tables.items[0].type = 'note';
  assertEquals((await handleCapture(post(segment(0)), b.deps)).status, 409);
  assertEquals(b.tables.recording_segments.length, 0);
});

Deno.test('capture: a segment that cannot be queued is kept, marked for the final read to pick up', async () => {
  const b = await recording(1);
  b.state.sqsStatus = 400;
  const { result: response } = await withConsole(() => handleCapture(post(segment(0)), b.deps));
  assertEquals(response.status, 200);
  assertEquals((await json(response)).status, 'failed');
  assertEquals(b.tables.recording_segments[0].status, 'failed');
});

// ------------------------------------------------------------------ record_stop

Deno.test('capture: record_stop closes the recording, files it from what was said, and queues the whole read', async () => {
  const b = await recording(2, { triage: { body: (prompt) => ({ kind: 'recording', areas: [{ key: prompt.match(/(a\d+): \S+ School/)![1], confidence: 0.9 }], new_area: null, reminder: null }) } });
  await handleCapture(post(segment(0)), b.deps);
  await handleCapture(post(segment(1)), b.deps);
  Object.assign(b.tables.recording_segments[0], { status: 'done', text: 'Welcome back to the lecture on dynamic programming.' });

  const response = await handleCapture(post(stop({ title: 'CS 124 Lecture 14', title_edited: true })), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals([body.id, body.status, body.area_ids], [ITEM, 'queued', [SCHOOL]]);

  const item = b.tables.items[0];
  assertEquals([item.status, item.duration_seconds, item.title, item.title_edited, item.recovered_seconds ?? null], ['queued', 121, 'CS 124 Lecture 14', true, null]);
  // The audio is kept: no day is set for deleting it (M10).
  assertEquals(item.audio_delete_after ?? null, null);
  assertEquals(b.tables.item_areas.map((row) => [row.area_id, row.assigned_by]), [[SCHOOL, 'ai']]);
  assertEquals(b.tables.job_log.filter((job) => job.stage === 'ingest' && job.status === 'queued').length, 1);
  // Triage read the title and the transcript so far.
  const prompt = b.openaiCalls()[0].body;
  assertStringIncludes(prompt, 'CS 124 Lecture 14');
  assertStringIncludes(prompt, 'dynamic programming');
});

Deno.test('capture: with "Keep original audio" off, record_stop sets the audio to go seven days after it ended', async () => {
  const b = await recording(1);
  (b.tables.profiles.find((row) => row.id === USER_A)!.settings as Record<string, unknown>).keep_audio = false;
  const response = await handleCapture(post(stop()), b.deps);
  assertEquals(response.status, 200);
  assertEquals(b.tables.items[0].audio_delete_after, new Date(NOW.getTime() + 7 * 86_400_000).toISOString());
});

Deno.test('capture: at Stop a confident answer replaces the first-minute guess, and an unsure one leaves it', async () => {
  const sure = await recording(1, { triage: { body: (prompt) => ({ kind: 'recording', areas: [{ key: prompt.match(/(a\d+): \S+ School/)![1], confidence: 0.9 }], new_area: null, reminder: null }) } });
  sure.tables.item_areas.push({ item_id: ITEM, area_id: FUN, user_id: USER_A, assigned_by: 'ai' });
  assertEquals((await json(await handleCapture(post(stop()), sure.deps))).area_ids, [SCHOOL]);
  assertEquals(sure.tables.item_areas.map((row) => row.area_id), [SCHOOL]);

  const unsure = await recording(1, { triage: { body: () => ({ kind: 'recording', areas: [{ key: 'a1', confidence: 0.3 }], new_area: null, reminder: null }) } });
  unsure.tables.item_areas.push({ item_id: ITEM, area_id: FUN, user_id: USER_A, assigned_by: 'ai' });
  assertEquals((await json(await handleCapture(post(stop()), unsure.deps))).area_ids, [FUN]);
  assertEquals(unsure.tables.item_areas.map((row) => row.area_id), [FUN]);
});

Deno.test('capture: record_stop after a crash keeps how far the recording got', async () => {
  const b = await recording(1);
  const response = await handleCapture(post(stop({ duration_seconds: 4360.2, recovered: true })), b.deps);
  assertEquals(response.status, 200);
  assertEquals([b.tables.items[0].duration_seconds, b.tables.items[0].recovered_seconds], [4360, 4360]);
});

Deno.test('capture: record_stop sent twice queues one read, and the save is still saved when triage is down', async () => {
  const b = await recording(1, { triage: { status: 500 } });
  const { result: first } = await withConsole(() => handleCapture(post(stop()), b.deps));
  assertEquals(first.status, 200);
  assertEquals((await json(first)).status, 'queued');
  const again = await handleCapture(post(stop()), b.deps);
  assertEquals(again.status, 200);
  assertEquals((await json(again)).duplicate, true);
  assertEquals(b.tables.job_log.filter((job) => job.stage === 'ingest').length, 1);
});

Deno.test('capture: a second person cannot stop someone else’s recording', async () => {
  const b = await recording(1);
  const response = await handleCapture(post(stop(), TOKEN_B), b.deps);
  assertEquals(response.status, 404);
  assertEquals(b.tables.items[0].status, 'recording');
});

// ------------------------------------------------------------------ retranscribe

async function finished(over: Record<string, unknown> = {}) {
  const b = await recording(2);
  await handleCapture(post(segment(0)), b.deps);
  await handleCapture(post(segment(1)), b.deps);
  for (const row of b.tables.recording_segments) Object.assign(row, { status: 'done', text: 'Poor text.' });
  Object.assign(b.tables.items[0], { status: 'ready', rewriting: false, audio_delete_after: '2026-12-31T15:00:00.000Z', audio_deleted_at: null, ...over });
  b.tables.job_log.length = 0;
  return b;
}

Deno.test('capture: Transcribe again queues a second pass and leaves the save readable', async () => {
  const b = await finished();
  const sent = b.sqsCalls().length;
  const response = await handleCapture(post({ action: 'retranscribe', id: ITEM }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { id: ITEM, status: 'transcribing' });
  assertEquals([b.tables.items[0].status, b.tables.items[0].rewriting], ['ready', true]);
  assertEquals(b.tables.recording_segments.map((row) => [row.status, row.text]), [['queued', 'Poor text.'], ['queued', 'Poor text.']]);
  const jobs = b.tables.job_log.filter((job) => job.stage === 'retranscribe');
  assertEquals(jobs.length, 1);
  assertEquals(b.sqsCalls().length, sent + 1);

  // A second tap while it runs starts nothing new.
  const again = await handleCapture(post({ action: 'retranscribe', id: ITEM }), b.deps);
  assertEquals(await json(again), { id: ITEM, status: 'transcribing' });
  assertEquals(b.tables.job_log.filter((job) => job.stage === 'retranscribe').length, 1);
});

Deno.test('capture: Transcribe again is refused once the audio is gone, for a save still being read, and for other people', async () => {
  const gone = await finished({ audio_delete_after: '2026-12-20T15:00:00.000Z' });
  const late = await handleCapture(post({ action: 'retranscribe', id: ITEM }), gone.deps);
  assertEquals([late.status, (await json(late)).error], [409, 'audio_gone']);
  assertFalse(gone.tables.items[0].rewriting);

  // Audio that is kept has no day to go, and can be transcribed again.
  const keptForGood = await finished({ audio_delete_after: null });
  assertEquals((await handleCapture(post({ action: 'retranscribe', id: ITEM }), keptForGood.deps)).status, 200);

  const swept = await finished({ audio_deleted_at: '2026-12-23T00:00:00.000Z' });
  assertEquals((await handleCapture(post({ action: 'retranscribe', id: ITEM }), swept.deps)).status, 409);

  const reading = await finished({ status: 'understanding' });
  const early = await handleCapture(post({ action: 'retranscribe', id: ITEM }), reading.deps);
  assertEquals([early.status, (await json(early)).error], [409, 'not_ready']);

  const theirs = await finished();
  assertEquals((await handleCapture(post({ action: 'retranscribe', id: ITEM }, TOKEN_B), theirs.deps)).status, 404);
  assertEquals(theirs.tables.job_log.length, 0);
});

// ------------------------------------------------------------------ the share card's token

Deno.test('capture: the share card’s token cannot use any recording action', async () => {
  const b = await recording(1);
  b.tables.devices.push({ id: 'd0000001-0000-4000-8000-000000000000', user_id: USER_A, capture_token_hash: await sha256(CAPTURE_TOKEN), last_used_at: null });
  for (const body of [start({ id: '9b2f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f' }), segment(0), stop(), { action: 'retranscribe', id: ITEM }]) {
    const response = await handleCapture(share(body), b.deps);
    assertEquals(response.status, 403, String(body.action));
  }
  assertEquals(b.tables.items.length, 1);
  assertEquals(b.tables.items[0].status, 'recording');
  assertEquals(b.tables.recording_segments.length, 0);
});

Deno.test('capture: nothing that was said or typed reaches the log', async () => {
  const b = await recording(1, { triage: { status: 500 } });
  await handleCapture(post(segment(0)), b.deps);
  Object.assign(b.tables.recording_segments[0], { status: 'done', text: 'The secret plan is discussed here.' });
  const { output } = await withConsole(() => handleCapture(post(stop({ title: 'Secret plan meeting', title_edited: true })), b.deps));
  assert(output.length > 0, 'the failed triage is logged');
  assertFalse(output.includes('secret plan'));
  assertFalse(output.includes('Secret plan meeting'));
});
