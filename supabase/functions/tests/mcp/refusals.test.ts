// The other half of M16. A token Auth's OAuth server gave to a connected app is a real session
// token for the person, so Auth says "yes, this is them" when `chat`, `capture` and `account`
// ask. All three refuse it themselves: a connected app may read through `mcp` and do nothing else.
// The app's own tokens are untouched; the tests of the three functions prove that, unedited.
import { assertEquals, assertFalse } from '@std/assert';

import { isOAuthClientToken, oauthClientOf, tokenClaims } from '../../_shared/caller.ts';
import { handleAccount } from '../../account/handler.ts';
import { handleCapture } from '../../capture/handler.ts';
import { handleChat } from '../../chat/handler.ts';
import * as capture from '../capture/backend.ts';
import * as chat from '../chat/backend.ts';
import { CLIENT_ID, oauthToken } from './backend.ts';

/** Auth as it really answers: the connected app's token belongs to this person. */
function authAccepts<D extends { fetch: typeof fetch }>(deps: D, token: string, userId: string): { deps: D; asked: () => number } {
  let asked = 0;
  const fetchImpl = (async (input: Request | URL | string, init?: RequestInit) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname === '/auth/v1/user' && request.headers.get('authorization') === `Bearer ${token}`) {
      asked++;
      return Response.json({ id: userId, aud: 'authenticated', role: 'authenticated' });
    }
    return deps.fetch(request);
  }) as typeof fetch;
  return { deps: { ...deps, fetch: fetchImpl }, asked: () => asked };
}

Deno.test('caller: a connected app’s token is told from the app’s own by its client_id', () => {
  const theirs = oauthToken(capture.USER_A);
  assertEquals(oauthClientOf(theirs), CLIENT_ID);
  assertEquals(isOAuthClientToken(theirs), true);
  assertEquals(tokenClaims(theirs)?.sub, capture.USER_A);

  const session = oauthToken(capture.USER_A, { client_id: undefined });
  assertEquals(oauthClientOf(session), null);
  assertFalse(isOAuthClientToken(session));

  // Anything in that claim marks the token, also a value Auth would never write.
  for (const odd of ['', 'claude', 0, false, {}, []]) assertEquals(isOAuthClientToken(oauthToken(capture.USER_A, { client_id: odd })), true, JSON.stringify(odd));
  assertFalse(isOAuthClientToken(oauthToken(capture.USER_A, { client_id: null })));

  // Not tokens at all: nothing to read, so nothing to mark.
  for (const not of ['', 'abc', 'a.b', capture.TOKEN_A, capture.SECRET_KEY, 'a.b.c.d', `${'x'.repeat(10)}.${btoa('[1,2]')}.sig`, `x.${btoa('"client_id"')}.sig`]) {
    assertEquals(tokenClaims(not), null, not);
    assertFalse(isOAuthClientToken(not), not);
  }
  // Padding and the two alphabets of base64 read the same.
  const padded = `x.${btoa(JSON.stringify({ client_id: CLIENT_ID, note: '>>>???' }))}.sig`;
  assertEquals(oauthClientOf(padded), CLIENT_ID);
});

Deno.test('account: a connected app cannot delete the account, or undo its deletion', async () => {
  const b = capture.backend();
  const token = oauthToken(capture.USER_A);
  const auth = authAccepts(b.deps, token, capture.USER_A);
  for (const action of ['leave', 'keep']) {
    const response = await handleAccount(
      new Request(`${capture.ENV.SUPABASE_URL}/functions/v1/account`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: capture.PUBLISHABLE_KEY, Authorization: `Bearer ${token}` }, body: JSON.stringify({ action }) }),
      auth.deps,
    );
    assertEquals(response.status, 403, action);
    assertEquals(await response.json(), { error: 'forbidden' });
  }
  assertEquals(auth.asked(), 2);
  assertEquals(b.tables.profiles.find((row) => row.id === capture.USER_A)!.delete_requested_at ?? null, null);
  assertEquals(b.tables.job_log.length, 0);
  assertEquals(b.sqsCalls().length, 0);
  assertEquals(b.calls.filter((entry) => new URL(entry.request.url).pathname.startsWith('/rest/v1/')).length, 0);
});

Deno.test('capture: a connected app cannot save anything, with or without a capture token beside it', async () => {
  const b = capture.backend();
  b.tables.devices.push({ id: 'de000001-0000-4000-8000-000000000000', user_id: capture.USER_A, capture_token_hash: await capture.sha256(capture.CAPTURE_TOKEN) });
  const token = oauthToken(capture.USER_A);
  const auth = authAccepts(b.deps, token, capture.USER_A);

  const plain = await handleCapture(capture.post(capture.note(), token), auth.deps);
  assertEquals(plain.status, 403);
  assertEquals(await plain.json(), { error: 'forbidden' });

  const beside = await handleCapture(capture.post(capture.note(), token, { captureToken: capture.CAPTURE_TOKEN }), auth.deps);
  assertEquals(beside.status, 403);

  assertEquals(b.tables.items.length, 0);
  assertEquals(b.tables.usage_daily.length, 0);
  assertEquals(b.tables.job_log.length, 0);
  assertEquals(b.sqsCalls().length, 0);
  assertEquals(b.openaiCalls().length, 0);
});

Deno.test('chat: a connected app cannot ask, and so cannot spend the person’s questions or reach their conversations', async () => {
  const b = chat.backend();
  const token = oauthToken(chat.USER_A);
  const auth = authAccepts(b.deps, token, chat.USER_A);
  for (const body of [chat.ask('where should I eat in Tokyo?'), { action: 'suggest' }]) {
    const response = await handleChat(chat.post(body, token), auth.deps);
    assertEquals(response.status, 403);
    assertEquals(await response.json(), { error: 'forbidden' });
  }
  await b.settled();
  assertEquals(auth.asked(), 2);
  assertEquals(b.restCalls().length, 0);
  assertEquals(b.tables.messages.length, 0);
  assertEquals(b.tables.usage_daily.length, 0);
  assertEquals(b.modelCalls.length, 0);
});
