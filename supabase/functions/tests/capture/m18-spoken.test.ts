import { assert, assertEquals, assertStringIncludes } from '@std/assert';

import { handleCapture } from '../../capture/handler.ts';
import { languageRule } from '../../_shared/shared/language.ts';
import { MODELS } from '../../_shared/shared/models.ts';
import { backend, CAPTURE_TOKEN, ENV, post, PUBLISHABLE_KEY, sha256, TOKEN_A, USER_A } from './backend.ts';

// M18: a reminder said out loud on the Reminder tile (`reminder_spoken`). The model pulls out every
// reminder asked for; each becomes an open reminder of the person's own, made with their token,
// at a day and a time worked out where they are. Nothing is saved to the library.
//
// NOW is Thursday 24 Dec 2026, 15:00 UTC: ten in the morning in New York, where USER_A lives.

const json = async (response: Response) => (await response.json()) as Record<string, any>;
const NEW_YORK = 'America/New_York';
const spoken = (text: string, timezone = NEW_YORK) => ({ action: 'reminder_spoken', text, timezone });
const draft = (title: string, due_date: string | null, due_time: string | null, repeat: unknown = null) => ({ title, due_date, due_time, repeat });
const answering = (...reminders: unknown[]) => backend({ triage: { body: () => ({ reminders }) } });
const MON_SAT = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

Deno.test('reminder_spoken: "gym every day except Sunday at 7am" is one open reminder, weekly Monday to Saturday at seven', async () => {
  const b = answering(draft('Go to the gym', null, '07:00', { every: 'week', weekdays: MON_SAT }));
  const response = await handleCapture(post(spoken('gym every day except Sunday at 7am')), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals(b.tables.reminders.length, 1);
  const row = b.tables.reminders[0];
  // Seven has passed this Thursday: the first is Friday.
  assertEquals(
    { title: row.title, due_date: row.due_date, due_time: row.due_time, repeat_rule: row.repeat_rule, status: row.status, created_via: row.created_via, user_id: row.user_id },
    { title: 'Go to the gym', due_date: '2026-12-25', due_time: '07:00', repeat_rule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA', status: 'open', created_via: 'spoken', user_id: USER_A },
  );
  assertEquals(body, { found: true, reminders: [{ id: row.id, title: 'Go to the gym', due_date: '2026-12-25', due_time: '07:00', repeat_rule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA' }] });
  // Nothing is saved to the library, and nothing is queued.
  assertEquals(b.tables.items.length, 0);
  assertEquals(b.sqsCalls().length, 0);
});

Deno.test('reminder_spoken: the model reads what was said, today and the time, with the small model and the spoken schema', async () => {
  const b = answering(draft('Go to the gym', null, '07:00', { every: 'week', weekdays: MON_SAT }));
  await handleCapture(post(spoken('gym every day except Sunday at 7am')), b.deps);
  assertEquals(b.openaiCalls().length, 1);
  const sent = JSON.parse(b.openaiCalls()[0].body);
  assertEquals(sent.model, MODELS.triage);
  assertEquals(sent.text.format.name, 'spoken_reminders');
  const prompt = b.openaiCalls()[0].body;
  assertStringIncludes(prompt, 'gym every day except Sunday at 7am');
  assertStringIncludes(prompt, 'Thursday, 2026-12-24');
  assertStringIncludes(prompt, '10:00');
});

Deno.test('reminder_spoken: "call mom Sunday at 6 and pay rent on the 1st" makes two, with the person’s token', async () => {
  const b = answering(draft('Call mom', '2026-12-27', '18:00'), draft('Pay rent', '2027-01-01', null));
  const body = await json(await handleCapture(post(spoken('call mom Sunday at 6 and pay rent on the 1st')), b.deps));
  assertEquals(
    body.reminders.map((row: Record<string, unknown>) => [row.title, row.due_date, row.due_time, row.repeat_rule]),
    [
      ['Call mom', '2026-12-27', '18:00', null],
      ['Pay rent', '2027-01-01', '09:00', null],
    ],
  );
  assertEquals(b.tables.reminders.map((row) => row.id), body.reminders.map((row: { id: string }) => row.id));
  // Written as the person (row-level security applies), never with the server's key.
  const writes = b.calls.filter((call) => call.request.method === 'POST' && new URL(call.request.url).pathname === '/rest/v1/reminders');
  assertEquals(writes.length, 1);
  assertEquals(writes[0].request.headers.get('authorization'), `Bearer ${TOKEN_A}`);
});

Deno.test('reminder_spoken: "buy milk" with no day or time is set for the next sensible time', async () => {
  const b = answering(draft('Buy milk', null, null));
  const body = await json(await handleCapture(post(spoken('buy milk')), b.deps));
  // Ten in the morning: about two hours on, on the hour.
  assertEquals(body.reminders.map((row: Record<string, unknown>) => [row.title, row.due_date, row.due_time]), [['Buy milk', '2026-12-24', '12:00']]);
});

Deno.test('reminder_spoken: days and times are the person’s where the phone is, and that zone is kept', async () => {
  const b = answering(draft('Buy milk', null, null));
  // Three in the afternoon in London.
  const body = await json(await handleCapture(post(spoken('buy milk', 'Europe/London')), b.deps));
  assertEquals([body.reminders[0].due_date, body.reminders[0].due_time], ['2026-12-24', '17:00']);
  assertEquals(b.tables.profiles.find((row) => row.id === USER_A)!.timezone, 'Europe/London');
});

Deno.test('reminder_spoken: a zone that does not exist is read as the one kept', async () => {
  const b = answering(draft('Buy milk', null, null));
  const body = await json(await handleCapture(post(spoken('buy milk', 'Mars/Olympus')), b.deps));
  assertEquals([body.reminders[0].due_date, body.reminders[0].due_time], ['2026-12-24', '12:00']);
  assertEquals(b.tables.profiles.find((row) => row.id === USER_A)!.timezone, NEW_YORK);
});

Deno.test('reminder_spoken: no reminder in what was said is a plain answer, and nothing is made', async () => {
  const b = answering();
  const response = await handleCapture(post(spoken('what a lovely day')), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { found: false, reminders: [] });
  assertEquals(b.tables.reminders.length, 0);
});

Deno.test('reminder_spoken: an answer that is not usable is no reminder, and more than five are five', async () => {
  const broken = answering({ title: '   ', due_date: 'Sunday', due_time: null, repeat: null });
  assertEquals((await json(await handleCapture(post(spoken('hmm')), broken.deps))).found, false);
  const many = answering(...Array.from({ length: 8 }, (_, index) => draft(`Call ${index + 1}`, null, '18:00')));
  const body = await json(await handleCapture(post(spoken('call everyone')), many.deps));
  assertEquals(body.reminders.length, 5);
  assertEquals(many.tables.reminders.length, 5);
});

Deno.test('reminder_spoken: nothing said, or too much, is refused before the model is asked', async () => {
  const b = answering(draft('Buy milk', null, null));
  for (const text of ['', '   ', 'x'.repeat(1001)]) {
    const response = await handleCapture(post(spoken(text)), b.deps);
    assertEquals(response.status, 400, JSON.stringify(text.slice(0, 5)));
  }
  assertEquals(b.openaiCalls().length, 0);
  assertEquals(b.tables.reminders.length, 0);
});

Deno.test('reminder_spoken: it counts against the day’s capture limit, and past it nothing is asked or made', async () => {
  const b = answering(draft('Buy milk', null, null));
  await handleCapture(post(spoken('buy milk')), b.deps);
  assertEquals(b.tables.usage_daily.find((row) => row.user_id === USER_A && row.day === '2026-12-24')?.captures, 1);

  const full = answering(draft('Buy milk', null, null));
  full.tables.usage_daily.push({ user_id: USER_A, day: '2026-12-24', captures: 100 });
  const response = await handleCapture(post(spoken('buy milk')), full.deps);
  assertEquals(response.status, 429);
  assertEquals(await json(response), { error: 'limit', limit: 'captures' });
  assertEquals(full.openaiCalls().length, 0);
  assertEquals(full.tables.reminders.length, 0);
});

Deno.test('reminder_spoken: when the model cannot be reached nothing is made and the count goes back', async () => {
  const b = backend({ triage: { status: 500 } });
  const response = await handleCapture(post(spoken('buy milk')), b.deps);
  assertEquals(response.status, 503);
  assertEquals(b.tables.reminders.length, 0);
  assertEquals(b.tables.usage_daily.find((row) => row.user_id === USER_A)?.captures ?? 0, 0);
});

Deno.test('reminder_spoken: writes in the language chosen in Profile', async () => {
  const b = answering(draft('ซื้อนม', null, null));
  b.tables.profiles.find((row) => row.id === USER_A)!.settings = { suggestions_on: true, language: 'th' };
  await handleCapture(post(spoken('buy milk')), b.deps);
  assertStringIncludes(b.openaiCalls()[0].body, JSON.stringify(languageRule('th')).slice(1, -1));
});

Deno.test('reminder_spoken: the share card’s token may not set reminders', async () => {
  const b = answering(draft('Buy milk', null, null));
  b.tables.devices.push({ id: 'd0000001-0000-4000-8000-000000000000', user_id: USER_A, capture_token_hash: await sha256(CAPTURE_TOKEN), last_used_at: null });
  const response = await handleCapture(post(spoken('buy milk'), null, { captureToken: CAPTURE_TOKEN }), b.deps);
  assertEquals(response.status, 403);
  assertEquals(b.tables.reminders.length, 0);
});

Deno.test('reminder_spoken: on this machine the stand-in model answers the phrases the screen tests say', async () => {
  const env = { ...ENV, SUPABASE_URL: 'http://kong:8000', SCRIBE_AI: 'fake', SCRIBE_QUEUE_MODE: 'local' };
  delete (env as Record<string, string | undefined>).OPENAI_API_KEY;
  const b = backend({ env });
  const ask = (text: string) =>
    handleCapture(new Request('http://kong:8000/functions/v1/capture', { method: 'POST', headers: { Authorization: `Bearer ${TOKEN_A}`, apikey: PUBLISHABLE_KEY }, body: JSON.stringify(spoken(text)) }), b.deps).then(json);
  const gym = await ask('gym every day except Sunday at 7am');
  assertEquals(gym.reminders.map((row: Record<string, unknown>) => [row.title, row.repeat_rule]), [['Go to the gym', 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA']]);
  const two = await ask('call mom Sunday at 6 and pay rent on the 1st');
  assertEquals(two.reminders.map((row: Record<string, unknown>) => [row.title, row.due_date, row.due_time]), [
    ['Call mom', '2026-12-27', '18:00'],
    ['Pay rent', '2027-01-01', '09:00'],
  ]);
  assert((await ask('um')).found === false);
  assertEquals(b.openaiCalls().length, 0);
});
