import { assert, assertEquals, assertFalse, assertStringIncludes } from '@std/assert';

import { handleCapture } from '../../capture/handler.ts';
import {
  backend,
  ENV,
  FUN,
  ITEM,
  note,
  OPENAI_KEY,
  post,
  PUBLISHABLE_KEY,
  SECRET_KEY,
  shot,
  TOKEN_A,
  TOKEN_B,
  USER_A,
  USER_B,
  withConsole,
} from './backend.ts';

const json = async (response: Response) => (await response.json()) as Record<string, any>;

// ------------------------------------------------------------------ who may call it

Deno.test('capture: rejects anything that is not a POST', async () => {
  const b = backend();
  const response = await handleCapture(post(null, TOKEN_A, { method: 'GET' }), b.deps);
  assertEquals(response.status, 405);
  assertEquals(b.calls.length, 0);
});

Deno.test('capture: needs a signed-in person, not just a project key', async () => {
  const b = backend();
  for (const token of [null, PUBLISHABLE_KEY, SECRET_KEY, 'made.up.token']) {
    const response = await handleCapture(post(note(), token), b.deps);
    assertEquals(response.status, 401, String(token));
  }
  assertEquals(b.tables.items.length, 0);
  assertEquals(b.openaiCalls().length, 0);
});

Deno.test('capture: refuses a body it does not understand, before writing anything', async () => {
  const b = backend();
  const bad = [
    post(null, TOKEN_A, { raw: 'not json' }),
    post({ action: 'delete', id: ITEM }),
    post(note({ text: '   ' })),
    post(note({ type: 'recording' })),
    post(shot({ original: { name: 'a.gif', mime: 'image/gif', bytes: 10, width: 1, height: 1 } })),
    post(shot({ original: { name: 'big.jpg', mime: 'image/jpeg', bytes: 26 * 1024 * 1024, width: 1, height: 1 } })),
  ];
  for (const request of bad) assertEquals((await handleCapture(request, b.deps)).status, 400);
  assertEquals(b.tables.items.length, 0);
  assertEquals(b.openaiCalls().length, 0);
});

// ------------------------------------------------------------------ create

Deno.test('capture: saves a note under the caller, files it, suggests a reminder and queues it', async () => {
  const b = backend();
  const response = await handleCapture(post(note({ user_id: USER_B })), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);

  assertEquals(b.tables.items.length, 1);
  const item = b.tables.items[0];
  assertEquals(item.id, ITEM);
  assertEquals(item.user_id, USER_A, 'the owner comes from the session, never from the body');
  assertEquals(item.type, 'note');
  assertEquals(item.status, 'queued');
  assertEquals(item.raw_text, note().text);
  assertEquals(item.captured_at, '2026-12-24T14:59:58.000Z');

  assertEquals(b.tables.item_areas, [{ item_id: ITEM, area_id: FUN, user_id: USER_A, assigned_by: 'ai' }]);
  assertEquals(b.tables.reminders.length, 1);
  const reminder = b.tables.reminders[0];
  assertEquals(
    { ...reminder, id: undefined },
    { id: undefined, user_id: USER_A, title: 'Buy groceries', due_date: '2026-12-26', due_time: '10:00', repeat_rule: null, status: 'suggested', created_via: 'suggestion', source_item_id: ITEM },
  );

  assertEquals(body.id, ITEM);
  assertEquals(body.status, 'queued');
  assertEquals(body.area_ids, [FUN]);
  assertEquals(body.triage.areas, [{ area_id: FUN, confidence: 0.86 }]);
  assertEquals(body.reminder, { id: reminder.id, title: 'Buy groceries', due_date: '2026-12-26', due_time: '10:00', repeat_rule: null });
  assertEquals((item.triage as any).areas, body.triage.areas, 'what triage proposed is kept on the save');

  // Queued for the pipeline: a job row, then one message that names the save and its owner.
  const jobs = b.tables.job_log.filter((row) => row.stage === 'ingest');
  assertEquals(jobs.length, 1);
  assertEquals({ user_id: jobs[0].user_id, item_id: jobs[0].item_id, status: jobs[0].status }, { user_id: USER_A, item_id: ITEM, status: 'queued' });
  assertEquals(b.sqsCalls().length, 1);
  const message = JSON.parse(JSON.parse(b.sqsCalls()[0].body).MessageBody);
  assertEquals(message, { v: 1, kind: 'ingest', job_id: jobs[0].id, item_id: ITEM, user_id: USER_A });

  assertEquals(b.tables.usage_daily, [{ user_id: USER_A, day: '2026-12-24', captures: 1 }]);
  const triageLog = b.tables.job_log.find((row) => row.stage === 'triage')!;
  assertEquals({ model: triageLog.model, input_tokens: triageLog.input_tokens, output_tokens: triageLog.output_tokens, status: triageLog.status }, { model: 'gpt-6-luna', input_tokens: 321, output_tokens: 45, status: 'done' });
});

Deno.test('capture: says where the time went, as numbers only', async () => {
  const b = backend();
  const response = await handleCapture(post(note()), b.deps);
  assertEquals(response.status, 200);
  const timing = response.headers.get('server-timing') ?? '';
  // Five phases in order, each a whole number of milliseconds. Nothing about the person or the save.
  assert(/^auth;dur=\d+, body;dur=\d+, save;dur=\d+, triage;dur=\d+, write;dur=\d+$/.test(timing), `got "${timing}"`);
});

Deno.test('capture: counts the day in the person’s own time zone', async () => {
  const b = backend();
  // 03:30 UTC on the 25th is still the 24th in New York.
  b.deps.now = () => new Date('2026-12-25T03:30:00.000Z');
  await handleCapture(post(note()), b.deps);
  assertEquals(b.tables.usage_daily[0].day, '2026-12-24');
});

Deno.test('capture: asks the triage model with the caller’s Areas only', async () => {
  const b = backend();
  await handleCapture(post(note()), b.deps);
  assertEquals(b.openaiCalls().length, 1);
  const { request, body } = b.openaiCalls()[0];
  assertEquals(request.url, 'https://api.openai.com/v1/responses');
  assertEquals(request.headers.get('authorization'), `Bearer ${OPENAI_KEY}`);
  const sent = JSON.parse(body);
  assertEquals(sent.model, 'gpt-6-luna');
  assertEquals(sent.text.format.type, 'json_schema');
  assertEquals(sent.text.format.strict, true);
  assertStringIncludes(body, 'School');
  assertStringIncludes(body, 'Host more dinners');
  assertStringIncludes(body, 'napa cabbage');
  assertFalse(body.includes('Secret Plans'), 'another person’s Area must never reach the prompt');
  assertFalse(body.includes(USER_A), 'ids stay on the server');
});

Deno.test('capture: saves an image with its file paths and waits for the upload before queueing', async () => {
  const b = backend();
  const response = await handleCapture(post(shot({ batch_id: '9b2e7a44-1c1f-4e0a-9d2b-000000000001' })), b.deps);
  assertEquals(response.status, 200);
  const item = b.tables.items[0];
  assertEquals(item.original_path, `${USER_A}/${ITEM}/original.jpg`);
  assertEquals(item.thumb_path, `${USER_A}/${ITEM}/thumb.jpg`);
  assertEquals(item.original_mime, 'image/jpeg');
  assertEquals(item.original_name, 'Screenshot Dec 24.png');
  assertEquals([item.original_width, item.original_height], [900, 1948]);
  assertEquals(item.import_batch_id, '9b2e7a44-1c1f-4e0a-9d2b-000000000001');
  assertEquals(item.raw_text ?? null, null);

  const sent = JSON.parse(b.openaiCalls()[0].body);
  const image = sent.input.at(-1).content.find((part: any) => part.type === 'input_image');
  assertEquals(image.image_url, 'data:image/jpeg;base64,QUJDRA==');

  assertEquals(b.tables.job_log.filter((row) => row.stage === 'ingest').length, 0);
  assertEquals(b.sqsCalls().length, 0);
});

Deno.test('capture: a PDF is saved as a document with no thumbnail', async () => {
  const b = backend();
  const pdf = { name: 'Lecture 14 slides.pdf', mime: 'application/pdf', bytes: 2_000_000 };
  const response = await handleCapture(post(shot({ type: 'document', original: pdf, triage_image: undefined })), b.deps);
  assertEquals(response.status, 200);
  assertEquals(b.tables.items[0].original_path, `${USER_A}/${ITEM}/original.pdf`);
  assertEquals(b.tables.items[0].thumb_path ?? null, null);
  assertStringIncludes(b.openaiCalls()[0].body, 'Lecture 14 slides.pdf');
});

Deno.test('capture: sending the same save again changes nothing and returns the same answer', async () => {
  const b = backend();
  const first = await json(await handleCapture(post(note()), b.deps));
  const second = await json(await handleCapture(post(note({ text: 'different words on the resend' })), b.deps));

  assertEquals(second, { ...first, duplicate: true });
  assertEquals(b.tables.items.length, 1);
  assertEquals(b.tables.items[0].raw_text, note().text);
  assertEquals(b.tables.reminders.length, 1);
  assertEquals(b.tables.item_areas.length, 1);
  assertEquals(b.sqsCalls().length, 1);
  assertEquals(b.openaiCalls().length, 1);
  assertEquals(b.tables.usage_daily[0].captures, 1);
});

Deno.test('capture: an id that belongs to someone else is refused', async () => {
  const b = backend();
  await handleCapture(post(note()), b.deps);
  const response = await handleCapture(post(note({ text: 'mine now' }), TOKEN_B), b.deps);
  assertEquals(response.status, 409);
  assertEquals(b.tables.items.length, 1);
  assertEquals(b.tables.items[0].user_id, USER_A);
  assertEquals(b.tables.items[0].raw_text, note().text);
  assertEquals(b.tables.usage_daily.length, 1);
});

Deno.test('capture: when Scribe is unsure it files nothing and passes the proposed Area on', async () => {
  const b = backend({
    triage: { body: () => ({ kind: 'note', areas: [{ key: 'a1', confidence: 0.3 }], new_area: { name: 'Hosting', emoji: '🍲' }, reminder: null }) },
  });
  const body = await json(await handleCapture(post(note()), b.deps));
  assertEquals(b.tables.item_areas.length, 0);
  assertEquals(body.area_ids, []);
  assertEquals(body.triage.new_area, { name: 'Hosting', emoji: '🍲' });
  assertEquals(body.reminder, null);
  assertEquals((b.tables.items[0].triage as any).new_area, { name: 'Hosting', emoji: '🍲' });
});

Deno.test('capture: files in the Areas the person already chose and leaves triage to the reminder', async () => {
  const b = backend();
  const school = 'a0000001-0000-4000-8000-000000000000';
  const body = await json(await handleCapture(post(note({ area_ids: [school] })), b.deps));
  assertEquals(b.tables.item_areas, [{ item_id: ITEM, area_id: school, user_id: USER_A, assigned_by: 'user' }]);
  assertEquals(body.area_ids, [school]);
  assertEquals(b.tables.reminders.length, 1);
});

Deno.test('capture: suggests no reminder when suggestions are switched off', async () => {
  const b = backend();
  (b.tables.profiles[0].settings as any).suggestions_on = false;
  const body = await json(await handleCapture(post(note()), b.deps));
  assertEquals(b.tables.reminders.length, 0);
  assertEquals(body.reminder, null);
  assertEquals(body.area_ids, [FUN]);
});

Deno.test('capture: still saves and queues when triage fails', async () => {
  for (const triage of [{ status: 500 }, { body: () => 'not the shape' }, { body: () => ({ areas: 'x' }) }]) {
    const b = backend({ triage });
    const response = await handleCapture(post(note()), b.deps);
    assertEquals(response.status, 200);
    const body = await json(response);
    assertEquals(body.triage, null);
    assertEquals(body.area_ids, []);
    assertEquals(b.tables.items.length, 1);
    assertEquals(b.sqsCalls().length, 1);
    assertEquals(b.tables.job_log.find((row) => row.stage === 'triage')!.status, 'failed');
  }
});

Deno.test('capture: gives up on a slow triage and returns the save anyway', async () => {
  const b = backend({ triage: { delayMs: 5_000 }, triageTimeoutMs: 30 });
  const started = performance.now();
  const response = await handleCapture(post(note()), b.deps);
  assert(performance.now() - started < 2_000, 'the call must not wait for the model');
  assertEquals(response.status, 200);
  assertEquals((await json(response)).triage, null);
  assertEquals(b.tables.items.length, 1);
});

Deno.test('capture: marks the save failed when the queue refuses the job', async () => {
  const b = backend();
  b.state.sqsStatus = 400;
  const response = await handleCapture(post(note()), b.deps);
  assertEquals(response.status, 200);
  assertEquals((await json(response)).status, 'failed');
  assertEquals(b.tables.items[0].status, 'failed');
  assertEquals(b.tables.job_log.find((row) => row.stage === 'ingest')!.status, 'failed');
});

// ------------------------------------------------------------------ uploaded

Deno.test('capture uploaded: refuses to queue until the original is in storage', async () => {
  const b = backend();
  await handleCapture(post(shot()), b.deps);
  const response = await handleCapture(post({ action: 'uploaded', id: ITEM }), b.deps);
  assertEquals(response.status, 409);
  assertEquals((await json(response)).error, 'original_missing');
  assertEquals(b.sqsCalls().length, 0);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'ingest').length, 0);
});

Deno.test('capture uploaded: queues the save once, however often it is called', async () => {
  const b = backend();
  await handleCapture(post(shot()), b.deps);
  b.files.add(`originals/${USER_A}/${ITEM}/original.jpg`);

  const first = await handleCapture(post({ action: 'uploaded', id: ITEM }), b.deps);
  const second = await handleCapture(post({ action: 'uploaded', id: ITEM }), b.deps);
  assertEquals([first.status, second.status], [200, 200]);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'ingest').length, 1);
  assertEquals(b.sqsCalls().length, 1);
  const message = JSON.parse(JSON.parse(b.sqsCalls()[0].body).MessageBody);
  assertEquals([message.kind, message.item_id, message.user_id], ['ingest', ITEM, USER_A]);

  // The storage check ran as the caller, so storage's own row-level security applied.
  const check = b.calls.find((call) => new URL(call.request.url).pathname.startsWith('/storage/'))!;
  assertEquals(check.request.headers.get('authorization'), `Bearer ${TOKEN_A}`);
});

Deno.test('capture uploaded: another person cannot queue or even see the save', async () => {
  const b = backend();
  await handleCapture(post(shot()), b.deps);
  b.files.add(`originals/${USER_A}/${ITEM}/original.jpg`);
  const response = await handleCapture(post({ action: 'uploaded', id: ITEM }, TOKEN_B), b.deps);
  assertEquals(response.status, 404);
  assertEquals(b.sqsCalls().length, 0);
});

// ------------------------------------------------------------------ warm

Deno.test('capture warm: checks the session, reads once as the caller and changes nothing', async () => {
  const b = backend();
  const before = JSON.stringify(b.tables);
  const response = await handleCapture(post({ action: 'warm' }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { ok: true });

  assertEquals(JSON.stringify(b.tables), before, 'nothing is written');
  assertEquals(b.openaiCalls().length, 0, 'the model is not asked anything');
  assertEquals(b.sqsCalls().length, 0);
  // One read through the Data API, as the caller: the session, never the server key.
  const reads = b.calls.filter((call) => new URL(call.request.url).pathname.startsWith('/rest/v1/'));
  assertEquals(reads.length, 1);
  assertEquals(reads[0].request.method, 'GET');
  assertEquals(reads[0].request.headers.get('authorization'), `Bearer ${TOKEN_A}`);
  assertEquals(reads[0].request.headers.get('apikey'), PUBLISHABLE_KEY);
});

Deno.test('capture warm: still needs a signed-in person', async () => {
  const b = backend();
  const response = await handleCapture(post({ action: 'warm' }, PUBLISHABLE_KEY), b.deps);
  assertEquals(response.status, 401);
  const reads = b.calls.filter((call) => new URL(call.request.url).pathname.startsWith('/rest/v1/'));
  assertEquals(reads.length, 0);
});

// ------------------------------------------------------------------ retry

Deno.test('capture retry: only a failed save can be retried', async () => {
  const b = backend();
  await handleCapture(post(note()), b.deps);
  const response = await handleCapture(post({ action: 'retry', id: ITEM }), b.deps);
  assertEquals(response.status, 409);
  assertEquals(b.sqsCalls().length, 1, 'nothing new was queued');
});

Deno.test('capture retry: puts a failed save back in the queue with a new job', async () => {
  const b = backend();
  await handleCapture(post(note()), b.deps);
  Object.assign(b.tables.items[0], { status: 'failed', error: 'Something went wrong while reading this.' });

  const response = await handleCapture(post({ action: 'retry', id: ITEM }), b.deps);
  assertEquals(response.status, 200);
  assertEquals((await json(response)).status, 'queued');
  assertEquals(b.tables.items[0].status, 'queued');
  assertEquals(b.tables.items[0].error, null);
  const jobs = b.tables.job_log.filter((row) => row.stage === 'ingest');
  assertEquals(jobs.length, 2);
  assert(jobs[0].id !== jobs[1].id);
  assertEquals(b.sqsCalls().length, 2);
  assertEquals(b.tables.usage_daily[0].captures, 1, 'a retry is not a new capture');
});

Deno.test('capture retry: another person cannot retry the save', async () => {
  const b = backend();
  await handleCapture(post(note()), b.deps);
  Object.assign(b.tables.items[0], { status: 'failed' });
  const response = await handleCapture(post({ action: 'retry', id: ITEM }, TOKEN_B), b.deps);
  assertEquals(response.status, 404);
  assertEquals(b.tables.items[0].status, 'failed');
  assertEquals(b.sqsCalls().length, 1);
});

// ------------------------------------------------------------------ keys, logs, local runs

Deno.test('capture: writes as the caller, and uses the server key only for the job log and usage', async () => {
  const b = backend();
  await handleCapture(post(note()), b.deps);
  for (const call of b.calls) {
    const url = new URL(call.request.url);
    if (!url.pathname.startsWith('/rest/v1/')) continue;
    const table = url.pathname.replace('/rest/v1/', '');
    const server = call.request.headers.get('apikey') === SECRET_KEY;
    assertEquals(server, table === 'job_log' || table === 'rpc/claim_capture', `${call.request.method} ${table}`);
    if (!server) assertEquals(call.request.headers.get('authorization'), `Bearer ${TOKEN_A}`);
  }
});

Deno.test('capture: nothing secret or personal reaches the log, even when things fail', async () => {
  const b = backend({ triage: { status: 500 } });
  b.state.sqsStatus = 500;
  const { output } = await withConsole(() => handleCapture(post(note()), b.deps));
  assert(output.length > 0, 'failures are logged');
  for (const secret of [SECRET_KEY, OPENAI_KEY, TOKEN_A, ENV.SCRIBE_AWS_SECRET_ACCESS_KEY, 'napa cabbage']) {
    assertFalse(output.includes(secret), `the log contains ${secret.slice(0, 6)}…`);
  }
});

Deno.test('capture: reports a missing setting by name and saves nothing', async () => {
  const env = { ...ENV };
  delete (env as Record<string, string | undefined>).SCRIBE_SQS_QUEUE_URL;
  const b = backend({ env });
  const { result, output } = await withConsole(() => handleCapture(post(note()), b.deps));
  assertEquals(result.status, 500);
  assertStringIncludes(output, 'SCRIBE_SQS_QUEUE_URL');
  assertEquals(b.tables.items.length, 0);
});

Deno.test('capture: on this machine it can use the stand-in model and the local queue', async () => {
  const env = { ...ENV, SUPABASE_URL: 'http://kong:8000', SCRIBE_AI: 'fake', SCRIBE_QUEUE_MODE: 'local' };
  delete (env as Record<string, string | undefined>).OPENAI_API_KEY;
  delete (env as Record<string, string | undefined>).SCRIBE_SQS_QUEUE_URL;
  const b = backend({ env });
  const request = new Request('http://kong:8000/functions/v1/capture', { method: 'POST', headers: { Authorization: `Bearer ${TOKEN_A}`, apikey: PUBLISHABLE_KEY }, body: JSON.stringify(note()) });
  const response = await handleCapture(request, b.deps);
  assertEquals(response.status, 200);
  assertEquals(b.openaiCalls().length, 0);
  assertEquals(b.sqsCalls().length, 0);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'ingest' && row.status === 'queued').length, 1);
  assert((await json(response)).triage !== null, 'the stand-in model answered');
});

Deno.test('capture: the stand-ins are ignored on a hosted project', async () => {
  const b = backend({ env: { ...ENV, SCRIBE_AI: 'fake', SCRIBE_QUEUE_MODE: 'local' } });
  await handleCapture(post(note()), b.deps);
  assertEquals(b.openaiCalls().length, 1);
  assertEquals(b.sqsCalls().length, 1);
});
