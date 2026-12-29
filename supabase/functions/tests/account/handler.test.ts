// Delete account and data (PRD 14, Profile · Account). `leave` stamps the account and queues
// the job that removes it once the Undo has had its time; `keep` takes the stamp off again.
import { assert, assertEquals, assertFalse } from '@std/assert';

import { handleAccount } from '../../account/handler.ts';
import { backend, ENV, PUBLISHABLE_KEY, SECRET_KEY, TOKEN_A, TOKEN_B, USER_A, USER_B, withConsole } from '../capture/backend.ts';

const json = async (response: Response) => (await response.json()) as Record<string, any>;
const NOW = '2026-12-24T15:00:00.000Z';

function call(body: unknown, token: string | null = TOKEN_A, method = 'POST'): Request {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', apikey: PUBLISHABLE_KEY };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Request(`${ENV.SUPABASE_URL}/functions/v1/account`, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body) });
}
const profile = (b: ReturnType<typeof backend>, user: string) => b.tables.profiles.find((row) => row.id === user)!;

Deno.test('account: only a POST from a signed-in person', async () => {
  const b = backend();
  assertEquals((await handleAccount(call(null, TOKEN_A, 'GET'), b.deps)).status, 405);
  assertEquals((await handleAccount(call({ action: 'leave' }, null), b.deps)).status, 401);
  assertEquals((await handleAccount(call({ action: 'leave' }, SECRET_KEY), b.deps)).status, 401);
  assertEquals((await handleAccount(call({ action: 'vanish' }), b.deps)).status, 400);
  assertEquals(b.tables.job_log.length, 0);
});

Deno.test('account: leave stamps the caller’s account and queues its removal', async () => {
  const b = backend();
  const response = await handleAccount(call({ action: 'leave' }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { status: 'leaving', requested_at: NOW });
  assertEquals(profile(b, USER_A).delete_requested_at, NOW);
  assertEquals(profile(b, USER_B).delete_requested_at ?? null, null);

  // The job's row names the person until the worker is about to remove them.
  assertEquals(b.tables.job_log.length, 1);
  assertEquals([b.tables.job_log[0].stage, b.tables.job_log[0].status, b.tables.job_log[0].user_id], ['account', 'queued', USER_A]);

  const sent = b.sqsCalls();
  assertEquals(sent.length, 1);
  const message = JSON.parse(JSON.parse(sent[0].body).MessageBody);
  assertEquals(message, { v: 1, kind: 'account', job_id: b.tables.job_log[0].id, user_id: USER_A, requested_at: NOW });
});

Deno.test('account: keep takes the stamp off, and the caller can only ever reach their own account', async () => {
  const b = backend();
  await handleAccount(call({ action: 'leave' }), b.deps);
  // Someone else asking to keep changes nothing for the first person.
  assertEquals((await handleAccount(call({ action: 'keep' }, TOKEN_B), b.deps)).status, 200);
  assertEquals(profile(b, USER_A).delete_requested_at, NOW);

  const response = await handleAccount(call({ action: 'keep' }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { status: 'kept' });
  assertEquals(profile(b, USER_A).delete_requested_at, null);
});

Deno.test('account: leave ignores any user id in the body', async () => {
  const b = backend();
  await handleAccount(call({ action: 'leave', user_id: USER_B }), b.deps);
  assertEquals(profile(b, USER_B).delete_requested_at ?? null, null);
  assertEquals(profile(b, USER_A).delete_requested_at, NOW);
});

Deno.test('account: when the job cannot be queued the account is left as it was', async () => {
  const b = backend();
  b.state.sqsStatus = 400;
  const { result, output } = await withConsole(() => handleAccount(call({ action: 'leave' }), b.deps));
  assertEquals(result.status, 503);
  assertEquals(profile(b, USER_A).delete_requested_at ?? null, null);
  assertEquals(b.tables.job_log.map((row) => row.status), ['failed']);
  assertFalse(output.includes(TOKEN_A));
  assert(output.includes('could not queue'));
});
