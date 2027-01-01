// M18, "fewer, sharper" suggestions at capture: a suggested reminder always has a day and a time,
// carries the repeat the save asked for, and is never one the person already has. The prompt is
// shown the person's open and suggested reminders; the server drops a suggestion that repeats one.
import { assertEquals, assertStringIncludes } from '@std/assert';

import { handleCapture } from '../../capture/handler.ts';
import { backend, ENV, FUN, note, post, USER_A, USER_B } from './backend.ts';

const json = async (response: Response) => (await response.json()) as Record<string, any>;
const SIX_DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const answer = (reminder: unknown) => () => ({ kind: 'note', areas: [], new_area: null, reminder });
const had = (title: string, over: Record<string, unknown> = {}) => ({ id: crypto.randomUUID(), user_id: USER_A, title, due_date: null, due_time: null, status: 'open', created_via: 'manual', source_item_id: null, deleted_at: null, created_at: '2026-12-20T10:00:00.000Z', ...over });
const saidToModel = (b: ReturnType<typeof backend>) => JSON.stringify(JSON.parse(b.openaiCalls()[0].body).input);

// NOW is 15:00 UTC on Thursday 24 Dec 2026: 10:00 in New York, where USER_A lives.

Deno.test('m18 capture: a suggestion that asks to repeat is written with its rule, starting on its first day', async () => {
  const b = backend({ triage: { body: answer({ title: 'Go to the gym', due_date: null, due_time: '07:00', repeat: { every: 'week', weekdays: SIX_DAYS } }) } });
  const body = await json(await handleCapture(post(note({ text: 'Create a reminder to go to the gym every day except Sunday at 7.' })), b.deps));
  assertEquals(b.tables.reminders.length, 1);
  const row = b.tables.reminders[0];
  // Seven this morning has gone: the first time is tomorrow, a Friday, which is one of its days.
  assertEquals(
    { title: row.title, due_date: row.due_date, due_time: row.due_time, repeat_rule: row.repeat_rule, status: row.status, created_via: row.created_via },
    { title: 'Go to the gym', due_date: '2026-12-25', due_time: '07:00', repeat_rule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA', status: 'suggested', created_via: 'suggestion' },
  );
  assertEquals(body.reminder, { id: row.id, title: 'Go to the gym', due_date: '2026-12-25', due_time: '07:00', repeat_rule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA' });
  // What triage said is kept on the save as it was said.
  assertEquals((b.tables.items[0].triage as any).reminder.repeat, { every: 'week', weekdays: SIX_DAYS });
});

Deno.test('m18 capture: a suggestion always has a day and a time', async () => {
  // Nothing said: the next sensible time, two hours on.
  const none = backend({ triage: { body: answer({ title: 'Call the landlord', due_date: null, due_time: null, repeat: null }) } });
  await handleCapture(post(note()), none.deps);
  assertEquals([none.tables.reminders[0].due_date, none.tables.reminders[0].due_time, none.tables.reminders[0].repeat_rule], ['2026-12-24', '12:00', null]);

  // A day without a time: nine that morning.
  const day = backend({ triage: { body: answer({ title: 'Buy groceries', due_date: '2026-12-26', due_time: null, repeat: null }) } });
  await handleCapture(post(note()), day.deps);
  assertEquals([day.tables.reminders[0].due_date, day.tables.reminders[0].due_time], ['2026-12-26', '09:00']);

  // A model that answers in the old shape, with no repeat at all, still makes a whole row.
  const old = backend({ triage: { body: answer({ title: 'Buy groceries', due_date: '2026-12-26', due_time: '10:00' }) } });
  await handleCapture(post(note()), old.deps);
  assertEquals([old.tables.reminders[0].due_date, old.tables.reminders[0].due_time, old.tables.reminders[0].repeat_rule], ['2026-12-26', '10:00', null]);
});

Deno.test('m18 capture: the model is shown the person’s open and suggested reminders, and nobody else’s', async () => {
  const b = backend();
  b.tables.reminders.push(
    had('Call mom'),
    had('Book a table at Lune', { status: 'suggested', created_via: 'suggestion' }),
    had('Renew the passport', { status: 'done' }),
    had('Water the plants', { status: 'dismissed' }),
    had('Pay the old bill', { deleted_at: '2026-12-21T10:00:00.000Z' }),
    had('Their own reminder', { user_id: USER_B }),
  );
  await handleCapture(post(note()), b.deps);
  const said = saidToModel(b);
  assertStringIncludes(said, 'Reminders the person already has:');
  assertStringIncludes(said, '- Call mom');
  assertStringIncludes(said, '- Book a table at Lune');
  for (const gone of ['Renew the passport', 'Water the plants', 'Pay the old bill', 'Their own reminder']) assertEquals(said.includes(gone), false, gone);
  const asked = b.calls.find((call) => call.request.url.includes('/rest/v1/reminders?') && call.request.method === 'GET')!;
  assertStringIncludes(decodeURIComponent(asked.request.url), 'status=in.(open,suggested)');
  assertStringIncludes(decodeURIComponent(asked.request.url), 'order=created_at.desc');
  assertStringIncludes(decodeURIComponent(asked.request.url), 'limit=30');
});

Deno.test('m18 capture: a suggestion that repeats a reminder the person has is dropped', async () => {
  const b = backend();
  b.tables.reminders.push(had('Buy groceries.', { status: 'suggested', created_via: 'suggestion', source_item_id: 'another-save' }));
  const body = await json(await handleCapture(post(note()), b.deps));
  assertEquals(body.reminder, null);
  assertEquals(b.tables.reminders.length, 1, 'no second one');
  assertEquals((b.tables.items[0].triage as any).reminder, null);
  assertEquals(body.area_ids, [FUN], 'the save is still filed');

  // A near paraphrase is a repeat too.
  const near = backend({ triage: { body: answer({ title: 'Reserve Lune for Theo’s visit', due_date: '2026-12-26', due_time: '19:00', repeat: null }) } });
  near.tables.reminders.push(had('Book a table at Lune before Theo visits'));
  assertEquals((await json(await handleCapture(post(note()), near.deps))).reminder, null);
  assertEquals(near.tables.reminders.length, 1);
});

Deno.test('m18 capture: a reminder that is done, dismissed, deleted or someone else’s does not stop a suggestion', async () => {
  const b = backend();
  b.tables.reminders.push(had('Buy groceries', { status: 'done' }), had('Buy groceries', { status: 'dismissed' }), had('Buy groceries', { deleted_at: '2026-12-21T10:00:00.000Z' }), had('Buy groceries', { user_id: USER_B }));
  const body = await json(await handleCapture(post(note()), b.deps));
  assertEquals(body.reminder?.title, 'Buy groceries');
});

Deno.test('m18 capture: the stand-in model’s suggestion is checked the same way', async () => {
  const env = { ...ENV, SUPABASE_URL: 'http://kong:8000', SCRIBE_AI: 'fake', SCRIBE_QUEUE_MODE: 'local' };
  const fresh = backend({ env });
  const text = 'Hot pot Saturday: two broths, one mild and one spicy.';
  assertEquals((await json(await handleCapture(post(note({ text })), fresh.deps))).reminder?.title, 'Hot pot Saturday');

  const again = backend({ env });
  again.tables.reminders.push(had('Hot pot Saturday'));
  assertEquals((await json(await handleCapture(post(note({ text })), again.deps))).reminder, null);
  assertEquals(again.tables.reminders.length, 1);
});

Deno.test('m18 capture: a capture sent again answers with the repeat it was suggested with', async () => {
  const b = backend({ triage: { body: answer({ title: 'Go to the gym', due_date: null, due_time: '07:00', repeat: { every: 'week', weekdays: SIX_DAYS } }) } });
  const first = await json(await handleCapture(post(note()), b.deps));
  const second = await json(await handleCapture(post(note()), b.deps));
  assertEquals(second.duplicate, true);
  assertEquals(second.reminder, first.reminder);
});

// ------------------------------------------------------------------ moved: the suggestion made again

const SAVE = '3fa85f64-5717-4562-b3fc-2c963f66af01';
const SCHOOL = 'a0000001-0000-4000-8000-000000000000';
/** A written-up save the person has just moved from Fun to School, with Scribe's suggestion still waiting. */
function moved(reminder: unknown) {
  const b = backend({ triage: { body: answer(reminder) } });
  b.tables.items.push({ id: SAVE, user_id: USER_A, type: 'note', status: 'ready', title: 'Gym plan', dek: null, raw_text: 'Push, pull, legs.', context_note: null, original_width: null, original_height: null, deleted_at: null });
  b.tables.item_areas.push({ item_id: SAVE, area_id: SCHOOL, user_id: USER_A, assigned_by: 'user' });
  b.tables.reminders.push(had('Go to the gym', { id: 'r-old', status: 'suggested', created_via: 'suggestion', source_item_id: SAVE }));
  return b;
}
const move = (b: ReturnType<typeof backend>) => handleCapture(post({ action: 'moved', id: SAVE, was_area_ids: [FUN] }), b.deps);

Deno.test('m18 moved: the suggestion changed in place carries its repeat, a day and a time', async () => {
  const b = moved({ title: 'Go to the gym', due_date: null, due_time: '18:00', repeat: { every: 'day', weekdays: null } });
  const body = await json(await move(b));
  // Its own old wording is not "a reminder the person already has".
  assertEquals(body.suggestion, 'replaced');
  assertEquals(body.reminder, { id: 'r-old', title: 'Go to the gym', due_date: '2026-12-24', due_time: '18:00', repeat_rule: 'FREQ=DAILY' });
  const row = b.tables.reminders[0];
  assertEquals([row.due_date, row.due_time, row.repeat_rule, row.status], ['2026-12-24', '18:00', 'FREQ=DAILY', 'suggested']);
  assertEquals(saidToModel(b).includes('- Go to the gym'), false, 'the suggestion being made again is not listed');
});

Deno.test('m18 moved: a suggestion made again that repeats another reminder is dropped', async () => {
  const b = moved({ title: 'Call mom on Sunday', due_date: '2026-12-27', due_time: null, repeat: null });
  b.tables.reminders.push(had('Call mom'));
  const body = await json(await move(b));
  assertStringIncludes(saidToModel(b), '- Call mom');
  assertEquals([body.suggestion, body.reminder], ['dropped', null]);
  assertEquals(b.tables.reminders.map((row) => row.title), ['Call mom']);
});
