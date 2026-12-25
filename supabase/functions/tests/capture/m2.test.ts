// The three things M2 asks of `capture` beyond saving: rewrite a save around a new context note,
// paint new covers for an Area, and re-file the saves a deleted Area leaves behind.
import { assert, assertEquals, assertStringIncludes } from '@std/assert';

import { handleCapture } from '../../capture/handler.ts';
import { backend, FUN, ITEM, note, post, SCHOOL, TOKEN_A, TOKEN_B, USER_A, USER_B } from './backend.ts';

const json = async (response: Response) => (await response.json()) as Record<string, any>;
const THEIRS = 'a0000009-0000-4000-8000-000000000000';
const ITEM_2 = '3fa85f64-5717-4562-b3fc-2c963f66afa7';
const ITEM_3 = '3fa85f64-5717-4562-b3fc-2c963f66afa8';
const DAY = '2026-12-24';

const saved = (over: Record<string, unknown> = {}) => ({
  id: ITEM,
  user_id: USER_A,
  type: 'note',
  status: 'ready',
  title: 'Hot pot Saturday',
  dek: 'Two broths, one mild and one spicy.',
  context_note: null,
  rewriting: false,
  deleted_at: null,
  ...over,
});

function seeded(items: Record<string, unknown>[] = [saved()], options: Parameters<typeof backend>[0] = {}) {
  const b = backend(options);
  b.tables.items.push(...items);
  for (const area of b.tables.areas) Object.assign(area, { cover_status: 'none', cover_path: null, cover_job_id: null, cover_claimed_at: null, created_by: 'user', cover_style: 'painting' });
  return b;
}
const messages = (b: ReturnType<typeof backend>) => b.sqsCalls().map((call) => JSON.parse(JSON.parse(call.body).MessageBody));

// ------------------------------------------------------------------ rewrite

Deno.test('rewrite: saves the note, marks the save as rewriting and queues one job', async () => {
  const b = seeded();
  const response = await handleCapture(post({ action: 'rewrite', id: ITEM, note: '  Ana is vegetarian ' }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { id: ITEM, status: 'rewriting' });

  assertEquals(b.tables.items[0].context_note, 'Ana is vegetarian');
  assertEquals(b.tables.items[0].rewriting, true);
  assertEquals(b.tables.items[0].status, 'ready', 'the save stays readable while it is rewritten');
  const jobs = b.tables.job_log.filter((row) => row.stage === 'rewrite');
  assertEquals(jobs.length, 1);
  assertEquals({ user_id: jobs[0].user_id, item_id: jobs[0].item_id, status: jobs[0].status }, { user_id: USER_A, item_id: ITEM, status: 'queued' });
  assertEquals(messages(b), [{ v: 1, kind: 'rewrite', job_id: jobs[0].id, item_id: ITEM, user_id: USER_A }]);
});

Deno.test('rewrite: a second tap while it is rewriting queues nothing more', async () => {
  const b = seeded();
  await handleCapture(post({ action: 'rewrite', id: ITEM, note: 'Ana is vegetarian' }), b.deps);
  const again = await handleCapture(post({ action: 'rewrite', id: ITEM, note: 'Ana is vegetarian' }), b.deps);
  assertEquals(again.status, 200);
  assertEquals((await json(again)).status, 'rewriting');
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'rewrite').length, 1);
  assertEquals(b.sqsCalls().length, 1);
});

Deno.test('rewrite: an empty note clears the context and still rewrites', async () => {
  const b = seeded([saved({ context_note: 'Old note' })]);
  const response = await handleCapture(post({ action: 'rewrite', id: ITEM, note: '   ' }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(b.tables.items[0].context_note, null);
  assertEquals(b.tables.items[0].rewriting, true);
});

Deno.test('rewrite: a save that is still being read just takes the note', async () => {
  const b = seeded([saved({ status: 'understanding' })]);
  const response = await handleCapture(post({ action: 'rewrite', id: ITEM, note: 'Ana is vegetarian' }), b.deps);
  assertEquals(await json(response), { id: ITEM, status: 'saved' });
  assertEquals(b.tables.items[0].context_note, 'Ana is vegetarian');
  assertEquals(b.tables.items[0].rewriting, false);
  assertEquals(b.tables.job_log.length, 0);
});

Deno.test('rewrite: another person’s save is not found, and nothing is written', async () => {
  const b = seeded();
  const response = await handleCapture(post({ action: 'rewrite', id: ITEM, note: 'mine now' }, TOKEN_B), b.deps);
  assertEquals(response.status, 404);
  assertEquals(b.tables.items[0].context_note, null);
  assertEquals(b.tables.items[0].rewriting, false);
  assertEquals(b.tables.job_log.length, 0);
  assertEquals(b.sqsCalls().length, 0);
  assertEquals((await handleCapture(post({ action: 'rewrite', id: ITEM, note: 'x'.repeat(4001) }), b.deps)).status, 400);
});

Deno.test('rewrite: a save that cannot be queued stops rewriting', async () => {
  const b = seeded();
  b.state.sqsStatus = 400;
  const response = await handleCapture(post({ action: 'rewrite', id: ITEM, note: 'Ana is vegetarian' }), b.deps);
  assertEquals(response.status, 503);
  assertEquals(b.tables.items[0].rewriting, false);
  assertEquals(b.tables.items[0].status, 'ready');
});

// ------------------------------------------------------------------ cover

Deno.test('cover: claims the Area, counts one generation and queues one job', async () => {
  const b = seeded();
  const response = await handleCapture(post({ action: 'cover', area_id: FUN }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { area_id: FUN, status: 'painting' });

  const jobs = b.tables.job_log.filter((row) => row.stage === 'cover');
  assertEquals(jobs.length, 1);
  assertEquals({ user_id: jobs[0].user_id, area_id: jobs[0].area_id, status: jobs[0].status }, { user_id: USER_A, area_id: FUN, status: 'queued' });
  const fun = b.tables.areas.find((area) => area.id === FUN)!;
  assertEquals(fun.cover_status, 'painting');
  assertEquals(fun.cover_job_id, jobs[0].id);
  assertEquals(fun.cover_claimed_at, '2026-12-24T15:00:00.000Z');
  assertEquals(messages(b), [{ v: 1, kind: 'cover', job_id: jobs[0].id, area_id: FUN, user_id: USER_A }]);
  assertEquals(b.tables.usage_daily.find((row) => row.user_id === USER_A && row.day === DAY)?.cover_generations, 1);
});

Deno.test('cover: a second tap while it is painting paints nothing more', async () => {
  const b = seeded();
  await handleCapture(post({ action: 'cover', area_id: FUN }), b.deps);
  const again = await handleCapture(post({ action: 'cover', area_id: FUN }), b.deps);
  assertEquals(again.status, 200);
  assertEquals((await json(again)).status, 'painting');
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'cover').length, 1);
  assertEquals(b.tables.usage_daily[0].cover_generations, 1);
  assertEquals(b.sqsCalls().length, 1);
});

Deno.test('cover: a claim that went nowhere for five minutes can be taken over', async () => {
  const b = seeded();
  Object.assign(b.tables.areas.find((area) => area.id === FUN)!, { cover_status: 'painting', cover_job_id: 'lost', cover_claimed_at: '2026-12-24T14:50:00.000Z' });
  const response = await handleCapture(post({ action: 'cover', area_id: FUN }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'cover').length, 1);
});

Deno.test('cover: the eleventh generation of the day is refused, in words the app can show', async () => {
  const b = seeded();
  b.tables.usage_daily.push({ user_id: USER_A, day: DAY, captures: 3, cover_generations: 10 });
  const response = await handleCapture(post({ action: 'cover', area_id: FUN }), b.deps);
  assertEquals(response.status, 429);
  const body = await json(response);
  assertEquals(body.error, 'limit');
  assertStringIncludes(body.message, '10');
  const fun = b.tables.areas.find((area) => area.id === FUN)!;
  assertEquals(fun.cover_status, 'none');
  assertEquals(fun.cover_job_id, null);
  assertEquals(b.tables.job_log.length, 0);
  assertEquals(b.sqsCalls().length, 0);
});

Deno.test('cover: another person’s Area is not found', async () => {
  const b = seeded();
  const response = await handleCapture(post({ action: 'cover', area_id: THEIRS }), b.deps);
  assertEquals(response.status, 404);
  assertEquals(b.tables.areas.find((area) => area.id === THEIRS)!.cover_status, 'none');
  assertEquals(b.tables.usage_daily.length, 0);
  assertEquals(b.tables.job_log.length, 0);
});

// ------------------------------------------------------------------ refile

const deleted = (b: ReturnType<typeof backend>, id = FUN) => Object.assign(b.tables.areas.find((area) => area.id === id)!, { deleted_at: '2026-12-24T14:59:00.000Z' });
const key = (prompt: string, name: string) => prompt.match(new RegExp(`(a\\d+): \\S+ ${name}`))?.[1] ?? null;

Deno.test('refile: files the saves a deleted Area left behind where the model says', async () => {
  const b = seeded([saved(), saved({ id: ITEM_2, title: 'CS 124 problem set 9' }), saved({ id: ITEM_3, title: 'Trivia night' })], {
    triage: { body: (prompt) => ({ moves: [{ save: 's1', area: key(prompt, 'Sports') }, { save: 's2', area: key(prompt, 'School') }], new_area: null }) },
  });
  deleted(b);
  // The third save is also in School, so it has a home and is left alone.
  b.tables.item_areas.push({ item_id: ITEM_3, area_id: SCHOOL, user_id: USER_A, assigned_by: 'user' });

  const response = await handleCapture(post({ action: 'refile', area_id: FUN, item_ids: [ITEM, ITEM_2, ITEM_3] }), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  const SPORTS = 'a0000002-0000-4000-8000-000000000000';
  assertEquals(body, { moves: [{ item_id: ITEM, area_id: SPORTS }, { item_id: ITEM_2, area_id: SCHOOL }], created: null });
  assertEquals(
    b.tables.item_areas.filter((row) => row.item_id !== ITEM_3),
    [
      { item_id: ITEM, area_id: SPORTS, user_id: USER_A, assigned_by: 'ai' },
      { item_id: ITEM_2, area_id: SCHOOL, user_id: USER_A, assigned_by: 'ai' },
    ],
  );
  assertEquals(b.openaiCalls().length, 1, 'one model call for the whole Area');
  const prompt = b.openaiCalls()[0].body;
  assert(!/a\d+: \S+ Fun/.test(prompt), 'the deleted Area is not offered');
  assert(!prompt.includes('Secret Plans'), 'nor is anyone else’s');
  assert(!prompt.includes('Trivia night'), 'a save that already has a home is not sent');
});

Deno.test('refile: asked twice, the second call finds nothing left to move', async () => {
  const b = seeded([saved()], { triage: { body: (prompt) => ({ moves: [{ save: 's1', area: key(prompt, 'Sports') }], new_area: null }) } });
  deleted(b);
  await handleCapture(post({ action: 'refile', area_id: FUN, item_ids: [ITEM] }), b.deps);
  const again = await handleCapture(post({ action: 'refile', area_id: FUN, item_ids: [ITEM] }), b.deps);
  assertEquals(await json(again), { moves: [], created: null });
  assertEquals(b.tables.item_areas.length, 1);
  assertEquals(b.openaiCalls().length, 1);
});

Deno.test('refile: when nothing fits it creates the proposed Area, but never the deleted one again', async () => {
  const b = seeded([saved()], { triage: { body: () => ({ moves: [{ save: 's1', area: null }], new_area: { name: 'Hosting', emoji: '🍲' } }) } });
  deleted(b);
  const body = await json(await handleCapture(post({ action: 'refile', area_id: FUN, item_ids: [ITEM] }), b.deps));
  const made = b.tables.areas.find((area) => area.name === 'Hosting')!;
  assertEquals({ user_id: made.user_id, emoji: made.emoji, created_by: made.created_by, cover_style: made.cover_style }, { user_id: USER_A, emoji: '🍲', created_by: 'ai', cover_style: 'painting' });
  assertEquals(body, { moves: [{ item_id: ITEM, area_id: made.id }], created: { id: made.id, name: 'Hosting', emoji: '🍲' } });
  // The new Area goes after the ones the person still has (School 1, Sports 2), not among them.
  assertEquals(made.sort, 3);
  // It holds a save already, so its first cover is asked for straight away.
  const covers = b.tables.job_log.filter((row) => row.stage === 'cover');
  assertEquals(covers.map((row) => ({ area_id: row.area_id, status: row.status })), [{ area_id: made.id, status: 'queued' }]);
  assertEquals(made.cover_status, 'painting');

  const same = seeded([saved()], { triage: { body: () => ({ moves: [{ save: 's1', area: null }], new_area: { name: ' fun ', emoji: '🎈' } }) } });
  deleted(same);
  const fallback = await json(await handleCapture(post({ action: 'refile', area_id: FUN, item_ids: [ITEM] }), same.deps));
  assertEquals(fallback.created.name, 'Unsorted');
  assertEquals(same.tables.areas.filter((area) => area.deleted_at === null && String(area.name).toLowerCase().trim() === 'fun').length, 0);
});

Deno.test('refile: a proposed name that nearly repeats an Area the person has uses that Area', async () => {
  const b = seeded([saved()], { triage: { body: () => ({ moves: [{ save: 's1', area: null }], new_area: { name: 'school', emoji: '📚' } }) } });
  deleted(b);
  const body = await json(await handleCapture(post({ action: 'refile', area_id: FUN, item_ids: [ITEM] }), b.deps));
  assertEquals(body, { moves: [{ item_id: ITEM, area_id: SCHOOL }], created: null });
  assertEquals(b.tables.areas.filter((area) => area.user_id === USER_A).length, 3);
});

Deno.test('refile: when the model cannot be reached the saves still get a home', async () => {
  const b = seeded([saved(), saved({ id: ITEM_2 })], { triage: { status: 500 } });
  deleted(b);
  const response = await handleCapture(post({ action: 'refile', area_id: FUN, item_ids: [ITEM, ITEM_2] }), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals(body.created.name, 'Unsorted');
  assertEquals(body.moves.length, 2);
  assertEquals(b.tables.item_areas.length, 2);
});

Deno.test('refile: only for an Area of the caller’s that is deleted, and only their own saves', async () => {
  const b = seeded([saved(), saved({ id: ITEM_2, user_id: USER_B })], { triage: { body: (prompt) => ({ moves: [{ save: 's1', area: key(prompt, 'Sports') }, { save: 's2', area: key(prompt, 'Sports') }], new_area: null }) } });
  assertEquals((await handleCapture(post({ action: 'refile', area_id: FUN, item_ids: [ITEM] }), b.deps)).status, 409, 'the Area is still there');
  assertEquals((await handleCapture(post({ action: 'refile', area_id: THEIRS, item_ids: [ITEM] }), b.deps)).status, 404);
  deleted(b);
  assertEquals((await handleCapture(post({ action: 'refile', area_id: FUN, item_ids: [ITEM] }, TOKEN_B), b.deps)).status, 404);

  const body = await json(await handleCapture(post({ action: 'refile', area_id: FUN, item_ids: [ITEM, ITEM_2] }), b.deps));
  assertEquals(body.moves.map((move: { item_id: string }) => move.item_id), [ITEM]);
  assertEquals(b.tables.item_areas.some((row) => row.item_id === ITEM_2), false);
  assert(TOKEN_A.length > 0);
});

// ------------------------------------------------------------------ the person's time zone

Deno.test('create: the phone’s time zone becomes the person’s, so saves are dated where they live', async () => {
  const b = backend();
  const response = await handleCapture(post(note({ timezone: 'Asia/Bangkok' })), b.deps);
  assertEquals(response.status, 200);
  assertEquals(b.tables.profiles.find((row) => row.id === USER_A)!.timezone, 'Asia/Bangkok');
  assertEquals(b.tables.profiles.find((row) => row.id === USER_B)!.timezone, 'UTC', 'nobody else’s moves');

  const odd = backend();
  await handleCapture(post(note({ timezone: 'Not/AZone' })), odd.deps);
  assertEquals(odd.tables.profiles.find((row) => row.id === USER_A)!.timezone, 'America/New_York', 'a zone the clock does not know is not kept');
});
