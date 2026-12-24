import { assert, assertEquals, assertFalse, assertStringIncludes } from '@std/assert';

import { handlePing } from '../../pipeline-ping/handler.ts';
import {
  AWS_ACCESS_KEY_ID,
  AWS_SECRET_ACCESS_KEY,
  expectedSignature,
  FULL_ENV,
  harness,
  JOB_ID,
  LEGACY_KEY,
  parseAuthorization,
  post,
  PUBLISHABLE_KEY,
  QUEUE_URL,
  REGION,
  SECRET_KEY,
  SUPABASE_URL,
} from './helpers.ts';

const isSqs = (request: Request) => new URL(request.url).host === `sqs.${REGION}.amazonaws.com`;

// ------------------------------------------------------------------ who may call it

Deno.test('rejects anything that is not a POST, before doing any work', async () => {
  const { deps, calls } = harness();
  for (const method of ['GET', 'PUT', 'DELETE', 'PATCH']) {
    const response = await handlePing(
      new Request('https://project.supabase.co/functions/v1/pipeline-ping', { method, headers: { apikey: SECRET_KEY } }),
      deps,
    );
    assertEquals(response.status, 405);
    assertEquals(response.headers.get('allow'), 'POST');
  }
  assertEquals(calls.length, 0);
});

Deno.test('rejects a caller with no key', async () => {
  const { deps, calls } = harness();
  const response = await handlePing(post(), deps);
  assertEquals(response.status, 401);
  assertEquals(calls.length, 0);
});

Deno.test('rejects a wrong key in either header', async () => {
  const { deps, calls } = harness();
  const attempts: Record<string, string>[] = [
    { apikey: 'sb_secret_wrong' },
    { Authorization: 'Bearer sb_secret_wrong' },
    { apikey: `${SECRET_KEY}x` },
    { apikey: SECRET_KEY.slice(0, -1) },
    { apikey: '' },
    { Authorization: 'Bearer ' },
    { Authorization: SECRET_KEY }, // not a Bearer token
  ];
  for (const headers of attempts) {
    const response = await handlePing(post(headers), deps);
    assertEquals(response.status, 401, JSON.stringify(headers));
  }
  assertEquals(calls.length, 0);
});

Deno.test('rejects the publishable key: only the secret key may start a ping', async () => {
  const { deps, calls } = harness();
  const response = await handlePing(post({ apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${PUBLISHABLE_KEY}` }), deps);
  assertEquals(response.status, 401);
  assertEquals(calls.length, 0);
});

Deno.test('rejects everyone when the function has no secret key to compare with', async () => {
  const env = { ...FULL_ENV };
  delete (env as Record<string, string | undefined>).SUPABASE_SECRET_KEYS;
  delete (env as Record<string, string | undefined>).SUPABASE_SERVICE_ROLE_KEY;
  const { deps, calls } = harness({ env });
  const attempts: Record<string, string>[] = [{ apikey: '' }, { apikey: 'undefined' }, { Authorization: 'Bearer undefined' }, {}];
  for (const headers of attempts) {
    const response = await handlePing(post(headers), deps);
    assertEquals(response.status, 401);
  }
  assertEquals(calls.length, 0);
});

Deno.test('accepts the secret key in the apikey header', async () => {
  const { deps } = harness();
  const response = await handlePing(post({ apikey: SECRET_KEY }), deps);
  assertEquals(response.status, 202);
  assertEquals(await response.json(), { job_id: JOB_ID });
});

Deno.test('accepts the secret key as a Bearer token', async () => {
  const { deps } = harness();
  const response = await handlePing(post({ Authorization: `Bearer ${SECRET_KEY}` }), deps);
  assertEquals(response.status, 202);
});

Deno.test('accepts the legacy service-role key', async () => {
  const { deps } = harness();
  const response = await handlePing(post({ Authorization: `Bearer ${LEGACY_KEY}` }), deps);
  assertEquals(response.status, 202);
});

Deno.test('accepts a secret Bearer token sent next to a publishable apikey', async () => {
  // supabase-js style callers put the publishable key in apikey; either header may carry the secret.
  const { deps } = harness();
  const response = await handlePing(post({ apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${SECRET_KEY}` }), deps);
  assertEquals(response.status, 202);
});

// ------------------------------------------------------------------ what it does

Deno.test('records the job as queued, with no user, before it sends anything', async () => {
  const { deps, calls } = harness();
  await handlePing(post({ apikey: SECRET_KEY }), deps);

  assertEquals(calls.length, 2);
  const insert = calls[0];
  assertEquals(insert.request.method, 'POST');
  assertEquals(insert.request.url, `${SUPABASE_URL}/rest/v1/job_log`);
  assertEquals(insert.request.headers.get('apikey'), SECRET_KEY);
  // New secret keys are not JWTs: Supabase asks for them on apikey only.
  assertEquals(insert.request.headers.get('authorization'), null);
  assertEquals(insert.request.headers.get('content-type'), 'application/json');
  assertEquals(insert.request.headers.get('prefer'), 'return=minimal');
  assertEquals(JSON.parse(insert.body), { id: JOB_ID, user_id: null, stage: 'ping', status: 'queued' });
  assert(isSqs(calls[1].request), 'the queue message is sent after the row exists');
});

Deno.test('writes with the legacy key when the project has no new secret key', async () => {
  const env = { ...FULL_ENV };
  delete (env as Record<string, string | undefined>).SUPABASE_SECRET_KEYS;
  const { deps, calls } = harness({ env });
  const response = await handlePing(post({ apikey: LEGACY_KEY }), deps);
  assertEquals(response.status, 202);
  assertEquals(calls[0].request.headers.get('apikey'), LEGACY_KEY);
  // The legacy key is a JWT, and the Data API reads the role from the Bearer token.
  assertEquals(calls[0].request.headers.get('authorization'), `Bearer ${LEGACY_KEY}`);
});

Deno.test('sends one SendMessage request to SQS in us-east-2 carrying a valid ping job', async () => {
  const { deps, calls } = harness();
  await handlePing(post({ apikey: SECRET_KEY }), deps);

  const sqs = calls.filter((call) => isSqs(call.request));
  assertEquals(sqs.length, 1);
  const { request, body } = sqs[0];
  assertEquals(request.method, 'POST');
  assertEquals(request.url, 'https://sqs.us-east-2.amazonaws.com/');
  assertEquals(request.headers.get('x-amz-target'), 'AmazonSQS.SendMessage');
  assertEquals(request.headers.get('content-type'), 'application/x-amz-json-1.0');

  const sent = JSON.parse(body);
  assertEquals(Object.keys(sent).sort(), ['MessageBody', 'QueueUrl']);
  assertEquals(sent.QueueUrl, QUEUE_URL);
  assertEquals(JSON.parse(sent.MessageBody), { v: 1, kind: 'ping', job_id: JOB_ID });
});

Deno.test('signs the SQS request with SigV4 for sqs in us-east-2', async () => {
  const { deps, calls } = harness();
  await handlePing(post({ apikey: SECRET_KEY }), deps);
  const sqs = calls.find((call) => isSqs(call.request))!;

  const auth = parseAuthorization(sqs.request.headers.get('authorization'));
  assertEquals(auth.accessKeyId, AWS_ACCESS_KEY_ID);
  assertEquals(auth.date, '20261223');
  assertEquals(auth.region, 'us-east-2');
  assertEquals(auth.service, 'sqs');
  assertEquals(sqs.request.headers.get('x-amz-date'), '20261223T120000Z');
  for (const header of ['host', 'x-amz-date', 'x-amz-target']) {
    assert(auth.signedHeaders.includes(header), `${header} must be signed`);
  }
  // Recomputed independently from the request that was actually sent.
  assertEquals(auth.signature, await expectedSignature(sqs, AWS_SECRET_ACCESS_KEY));
  assertFalse(auth.signature === (await expectedSignature(sqs, `${AWS_SECRET_ACCESS_KEY}x`)));
});

// ------------------------------------------------------------------ when things go wrong

Deno.test('when SQS refuses the message the job is marked failed and the caller gets 502', async () => {
  const { deps, calls, defaultResponder } = harness({
    respond: (request, body) =>
      isSqs(request)
        ? Response.json({ __type: 'com.amazonaws.sqs#QueueDoesNotExist', message: 'The specified queue does not exist.' }, { status: 400 })
        : defaultResponder(request, body),
  });
  const response = await handlePing(post({ apikey: SECRET_KEY }), deps);

  assertEquals(response.status, 502);
  const payload = await response.json();
  assertEquals(payload.job_id, JOB_ID);
  assertEquals(typeof payload.error, 'string');

  assertEquals(calls.length, 3);
  const patch = calls[2];
  assertEquals(patch.request.method, 'PATCH');
  assertEquals(patch.request.url, `${SUPABASE_URL}/rest/v1/job_log?id=eq.${JOB_ID}`);
  assertEquals(patch.request.headers.get('apikey'), SECRET_KEY);
  assertEquals(patch.request.headers.get('authorization'), null);
  const update = JSON.parse(patch.body);
  assertEquals(update.status, 'failed');
  assertEquals(update.finished_at, '2026-12-23T12:00:00.000Z');
  assertStringIncludes(update.error, 'QueueDoesNotExist');
  assertStringIncludes(update.error, '400');
});

Deno.test('when SQS cannot be reached the job is marked failed and the caller gets 502', async () => {
  const { deps, calls, defaultResponder } = harness({
    respond: (request, body) => {
      if (isSqs(request)) throw new TypeError('error sending request: connection refused');
      return defaultResponder(request, body);
    },
  });
  const response = await handlePing(post({ apikey: SECRET_KEY }), deps);
  assertEquals(response.status, 502);
  const update = JSON.parse(calls[2].body);
  assertEquals(update.status, 'failed');
  assertStringIncludes(update.error, 'connection refused');
});

Deno.test('when the job row cannot be written nothing is sent', async () => {
  const { deps, calls } = harness({ respond: () => Response.json({ message: 'permission denied' }, { status: 403 }) });
  const response = await handlePing(post({ apikey: SECRET_KEY }), deps);
  assertEquals(response.status, 500);
  assertEquals(calls.length, 1);
  assertFalse(isSqs(calls[0].request));
});

Deno.test('a missing AWS setting is a 500 for an authorised caller, and still a 401 for anyone else', async () => {
  for (const missing of ['SCRIBE_AWS_ACCESS_KEY_ID', 'SCRIBE_AWS_SECRET_ACCESS_KEY', 'SCRIBE_AWS_REGION', 'SCRIBE_SQS_QUEUE_URL', 'SUPABASE_URL']) {
    const env = { ...FULL_ENV };
    delete (env as Record<string, string | undefined>)[missing];
    const { deps, calls } = harness({ env });
    assertEquals((await handlePing(post({ apikey: SECRET_KEY }), deps)).status, 500, missing);
    assertEquals((await handlePing(post({ apikey: 'nope' }), deps)).status, 401, missing);
    assertEquals(calls.length, 0, missing);
  }
});

Deno.test('no response ever contains a key', async () => {
  const sqsDown = harness({
    respond: (request) =>
      isSqs(request) ? new Response('<ErrorResponse/>', { status: 403 }) : new Response(null, { status: request.method === 'POST' ? 201 : 204 }),
  });
  const bodies = [
    await (await handlePing(post({ apikey: SECRET_KEY }), harness().deps)).text(),
    await (await handlePing(post({ apikey: 'wrong' }), harness().deps)).text(),
    await (await handlePing(post({ apikey: SECRET_KEY }), sqsDown.deps)).text(),
    await (await handlePing(post({ apikey: SECRET_KEY }), harness({ respond: () => new Response('no', { status: 500 }) }).deps)).text(),
  ];
  for (const body of bodies) {
    for (const secret of [SECRET_KEY, LEGACY_KEY, AWS_SECRET_ACCESS_KEY, AWS_ACCESS_KEY_ID]) {
      assertFalse(body.includes(secret));
    }
  }
  for (const call of sqsDown.calls.filter((c) => c.request.method === 'PATCH')) {
    assertFalse(call.body.includes(AWS_SECRET_ACCESS_KEY));
  }
});
