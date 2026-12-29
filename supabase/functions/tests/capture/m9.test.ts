// The daily limits (PRD 14): 100 captures and 8 hours of recording a day, counted in the
// person's own time zone. A capture over the limit leaves nothing behind.
import { assertEquals } from '@std/assert';

import { handleCapture } from '../../capture/handler.ts';
import { backend, CAPTURE_TOKEN, ITEM, link, note, post, sha256, share, shot, TOKEN_B, USER_A, USER_B } from './backend.ts';

const json = async (response: Response) => (await response.json()) as Record<string, any>;
const DAY = '2026-12-24';
const OTHER_ITEM = '3fa85f64-5717-4562-b3fc-2c963f66afa7';
const start = (over: Record<string, unknown> = {}) => ({ action: 'record_start', id: ITEM, captured_at: '2026-12-24T14:00:00.000Z', timezone: 'America/New_York', title: 'Recording Dec 24', ...over });
const segment = (ord: number, over: Record<string, unknown> = {}) => ({ action: 'segment', id: ITEM, ord, t_start: ord * 60, t_end: ord * 60 + 61, overlap: ord === 0 ? 0 : 1, gap: 0, ...over });
const audio = (ord: number) => `audio/${USER_A}/${ITEM}/seg-${String(ord).padStart(4, '0')}.m4a`;

function used(b: ReturnType<typeof backend>, counters: Record<string, number>, user = USER_A, day = DAY) {
  b.tables.usage_daily.push({ user_id: user, day, captures: 0, recording_seconds: 0, ...counters });
}

// ------------------------------------------------------------------ captures

Deno.test('limits: the 100th capture of the day is taken', async () => {
  const b = backend();
  used(b, { captures: 99 });
  const response = await handleCapture(post(note()), b.deps);
  assertEquals(response.status, 200);
  assertEquals(b.tables.usage_daily[0].captures, 100);
  assertEquals(b.tables.items.length, 1);
});

Deno.test('limits: the 101st is refused, and nothing is saved, read or queued', async () => {
  const b = backend();
  used(b, { captures: 100 });
  const response = await handleCapture(post(note()), b.deps);
  assertEquals(response.status, 429);
  assertEquals(await json(response), { error: 'limit', limit: 'captures' });
  assertEquals(b.tables.items.length, 0);
  assertEquals(b.tables.reminders.length, 0);
  assertEquals(b.tables.item_areas.length, 0);
  assertEquals(b.tables.job_log.length, 0);
  assertEquals(b.openaiCalls().length, 0);
  assertEquals(b.sqsCalls().length, 0);
  assertEquals(b.tables.usage_daily[0].captures, 100);
});

Deno.test('limits: a picture over the limit gets no upload addresses', async () => {
  const b = backend();
  used(b, { captures: 100 });
  const response = await handleCapture(post(shot()), b.deps);
  assertEquals(response.status, 429);
  assertEquals(b.tables.items.length, 0);
});

Deno.test('limits: a save sent again at the limit is still the save it was, not a refusal', async () => {
  const b = backend();
  used(b, { captures: 99 });
  assertEquals((await handleCapture(post(note()), b.deps)).status, 200);
  const again = await handleCapture(post(note()), b.deps);
  assertEquals(again.status, 200);
  assertEquals((await json(again)).duplicate, true);
  assertEquals(b.tables.usage_daily[0].captures, 100);
  assertEquals(b.tables.items.length, 1);
});

Deno.test('limits: the day is the person’s own, so yesterday’s count does not hold today back', async () => {
  const b = backend();
  used(b, { captures: 100 }, USER_A, '2026-12-23');
  assertEquals((await handleCapture(post(note()), b.deps)).status, 200);
});

Deno.test('limits: one person’s count never stops another', async () => {
  const b = backend();
  used(b, { captures: 100 });
  assertEquals((await handleCapture(post(note({ timezone: 'UTC' })), b.deps)).status, 429);
  assertEquals((await handleCapture(post(note({ id: OTHER_ITEM, timezone: 'UTC' }), TOKEN_B), b.deps)).status, 200);
  assertEquals(b.tables.items.map((item) => item.user_id), [USER_B]);
});

Deno.test('limits: the share card is refused the same way', async () => {
  const b = backend();
  b.tables.devices.push({ id: 'd0000001-0000-4000-8000-000000000000', user_id: USER_A, capture_token_hash: await sha256(CAPTURE_TOKEN), last_used_at: null });
  used(b, { captures: 100 });
  const response = await handleCapture(share(link('https://www.youtube.com/watch?v=dQw4w9WgXcQ')), b.deps);
  assertEquals(response.status, 429);
  assertEquals(await json(response), { error: 'limit', limit: 'captures' });
  assertEquals(b.tables.items.length, 0);
});

// ------------------------------------------------------------------ recording

Deno.test('limits: a recording cannot start once the day has 8 hours', async () => {
  const b = backend();
  used(b, { captures: 3, recording_seconds: 8 * 60 * 60 });
  const response = await handleCapture(post(start()), b.deps);
  assertEquals(response.status, 429);
  assertEquals(await json(response), { error: 'limit', limit: 'recording' });
  assertEquals(b.tables.items.length, 0);
  assertEquals(b.tables.usage_daily[0].captures, 3);
});

Deno.test('limits: a recording counts as a capture, and is refused as one at 100', async () => {
  const b = backend();
  used(b, { captures: 100 });
  const response = await handleCapture(post(start()), b.deps);
  assertEquals(response.status, 429);
  assertEquals(await json(response), { error: 'limit', limit: 'captures' });
  assertEquals(b.tables.items.length, 0);
});

Deno.test('limits: a segment is always kept, and the answer says when the day is used up', async () => {
  const b = backend();
  assertEquals((await handleCapture(post(start()), b.deps)).status, 200);
  b.tables.usage_daily[0].recording_seconds = 8 * 60 * 60 - 100;
  b.files.add(audio(0));
  b.files.add(audio(1));

  const first = await handleCapture(post(segment(0)), b.deps);
  assertEquals(first.status, 200);
  assertEquals(await json(first), { id: ITEM, ord: 0, status: 'queued' });

  const second = await handleCapture(post(segment(1)), b.deps);
  assertEquals(second.status, 200);
  assertEquals(await json(second), { id: ITEM, ord: 1, status: 'queued', limit: true });
  assertEquals(b.tables.recording_segments.length, 2);
  assertEquals(b.tables.usage_daily[0].recording_seconds, 8 * 60 * 60 - 100 + 61 + 60);
});
