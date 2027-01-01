// The other half of M16. A token Auth's OAuth server gave to a connected app is a real session
// token for the person, so Auth says "yes, this is them" when `chat`, `capture` and `account`
// ask. All three refuse it themselves: a connected app may read through `mcp` and do nothing else.
// They tell it by the `client_id` claim and, should a token ever come without the claim, by the
// session behind it, which they ask the database about (`caller_kind`).
// The app's own tokens are untouched; the tests of the three functions prove that, unedited.
import { assertEquals, assertFalse } from '@std/assert';

import { callerKind, isOAuthClientToken, oauthClientOf, tokenClaims } from '../../_shared/caller.ts';
import { ChatRequest } from '../../_shared/shared/ask.ts';
import { CaptureRequest } from '../../_shared/shared/capture.ts';
import { handleAccount } from '../../account/handler.ts';
import { handleCapture } from '../../capture/handler.ts';
import { handleChat } from '../../chat/handler.ts';
import * as capture from '../capture/backend.ts';
import { picture } from '../capture/m15-helpers.ts';
import * as chat from '../chat/backend.ts';
import { CLIENT_ID, oauthToken } from './backend.ts';

/**
 * Auth and the database as they really answer about one token: whose it is, and which kind of
 * session is behind it (`kind`: the word, a status when the database fails, or an error when it
 * cannot be reached). Everything else the token is sent with goes on to the stand-in backend as
 * `standIn`, the token that backend knows the person by.
 */
function world<D extends { fetch: typeof fetch }>(deps: D, token: string, userId: string, kind: unknown = 'person', standIn?: string) {
  let asked = 0;
  const kinds: Request[] = [];
  const fetchImpl = (async (input: Request | URL | string, init?: RequestInit) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    const theirs = request.headers.get('authorization') === `Bearer ${token}`;
    if (theirs && path === '/auth/v1/user') {
      asked++;
      return Response.json({ id: userId, aud: 'authenticated', role: 'authenticated' });
    }
    if (theirs && path === '/rest/v1/rpc/caller_kind') {
      kinds.push(request);
      if (kind instanceof Error) throw kind;
      if (typeof kind === 'number') return Response.json({ message: 'UPSTREAM-DETAIL' }, { status: kind });
      return Response.json(kind);
    }
    if (theirs && standIn) {
      const headers = new Headers(request.headers);
      headers.set('authorization', `Bearer ${standIn}`);
      return deps.fetch(new Request(request, { headers }));
    }
    return deps.fetch(request);
  }) as typeof fetch;
  return { deps: { ...deps, fetch: fetchImpl }, asked: () => asked, kinds };
}
const authAccepts = <D extends { fetch: typeof fetch }>(deps: D, token: string, userId: string) => world(deps, token, userId);

/** A token as Auth signs it for the Scribe app itself: a session, and no `client_id`. */
const sessionToken = (sub: string, over: Record<string, unknown> = {}) => oauthToken(sub, { client_id: undefined, scope: undefined, session_id: '5e550000-0000-4000-8000-00000000016a', ...over });
const KEYS = { supabaseUrl: capture.ENV.SUPABASE_URL, publishableKey: capture.PUBLISHABLE_KEY };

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

// ------------------------------------------------------------------ the session behind a token

Deno.test('caller: the database is asked whose session it is only when the token alone cannot say', async () => {
  const asked: Request[] = [];
  const answering = (answer: unknown) =>
    (async (input: Request | URL | string, init?: RequestInit) => {
      asked.push(new Request(input, init));
      if (answer instanceof Error) throw answer;
      if (typeof answer === 'number') return Response.json({ message: 'UPSTREAM-DETAIL' }, { status: answer });
      return Response.json(answer);
    }) as typeof fetch;

  // The claim says it: an app. No session named and no claim: the person, as the database would say.
  assertEquals(await callerKind(KEYS, answering('person'), oauthToken(capture.USER_A)), 'app');
  assertEquals(await callerKind(KEYS, answering('person'), oauthToken(capture.USER_A, { client_id: '' })), 'app');
  assertEquals(await callerKind(KEYS, answering('app'), sessionToken(capture.USER_A, { session_id: undefined })), 'person');
  assertEquals(await callerKind(KEYS, answering('app'), sessionToken(capture.USER_A, { session_id: null })), 'person');
  assertEquals(await callerKind(KEYS, answering('app'), capture.TOKEN_A), 'person');
  assertEquals(asked.length, 0);

  // A session and no claim: only the database knows whether Auth made that session for an app.
  const token = sessionToken(capture.USER_A);
  for (const kind of ['person', 'app', 'app_gone'] as const) assertEquals(await callerKind(KEYS, answering(kind), token), kind);
  assertEquals(asked.length, 3);
  for (const request of asked) {
    assertEquals(`${request.method} ${request.url}`, `POST ${capture.ENV.SUPABASE_URL}/rest/v1/rpc/caller_kind`);
    assertEquals(request.headers.get('authorization'), `Bearer ${token}`);
    assertEquals(request.headers.get('apikey'), capture.PUBLISHABLE_KEY);
    assertEquals(await request.text(), '{}');
  }
  assertEquals(await callerKind(KEYS, answering('person'), sessionToken(capture.USER_A, { session_id: 'not-a-session' })), 'person');
  assertEquals(asked.length, 4);

  // An answer that is none of the three words, or no answer, is not an answer. It never throws.
  for (const odd of ['admin', '', null, true, { kind: 'person' }, ['person'], 500, 401, 404, new TypeError('connection refused')]) {
    assertEquals(await callerKind(KEYS, answering(odd), token), null, String(odd));
  }
});

Deno.test('account: an app’s session is refused also when its token has no client_id', async () => {
  for (const [kind, status, error] of [['app', 403, 'forbidden'], ['app_gone', 403, 'forbidden'], [500, 503, 'try again'], [new TypeError('connection refused'), 503, 'try again'], ['root', 503, 'try again']] as const) {
    const b = capture.backend();
    const token = sessionToken(capture.USER_A);
    const w = world(b.deps, token, capture.USER_A, kind, capture.TOKEN_A);
    const { result: response } = await capture.withConsole(() =>
      handleAccount(new Request(`${capture.ENV.SUPABASE_URL}/functions/v1/account`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: capture.PUBLISHABLE_KEY, Authorization: `Bearer ${token}` }, body: JSON.stringify({ action: 'leave' }) }), w.deps),
    );
    assertEquals(response.status, status, String(kind));
    assertEquals(await response.json(), { error });
    assertEquals(w.kinds.length, 1);
    assertEquals(b.tables.profiles.find((row) => row.id === capture.USER_A)!.delete_requested_at ?? null, null);
    assertEquals(b.tables.job_log.length, 0);
    assertEquals(b.sqsCalls().length, 0);
  }
});

Deno.test('account: the Scribe app’s own session is asked about once and then served as ever', async () => {
  const b = capture.backend();
  const token = sessionToken(capture.USER_A);
  const w = world(b.deps, token, capture.USER_A, 'person', capture.TOKEN_A);
  const response = await handleAccount(new Request(`${capture.ENV.SUPABASE_URL}/functions/v1/account`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: capture.PUBLISHABLE_KEY, Authorization: `Bearer ${token}` }, body: JSON.stringify({ action: 'leave' }) }), w.deps);
  assertEquals(response.status, 200);
  assertEquals([w.asked(), w.kinds.length], [1, 1]);
  assertEquals(b.tables.job_log.length, 1);
});

Deno.test('capture: an app’s session is refused also when its token has no client_id', async () => {
  for (const [kind, status, error] of [['app', 403, 'forbidden'], ['app_gone', 403, 'forbidden'], [500, 503, 'try again'], [new TypeError('connection refused'), 503, 'try again']] as const) {
    const b = capture.backend();
    b.tables.devices.push({ id: 'de000001-0000-4000-8000-000000000000', user_id: capture.USER_A, capture_token_hash: await capture.sha256(capture.CAPTURE_TOKEN) });
    const token = sessionToken(capture.USER_A);
    const w = world(b.deps, token, capture.USER_A, kind, capture.TOKEN_A);
    for (const request of [capture.post(capture.note(), token), capture.post({ action: 'warm' }, token), capture.post(capture.note(), token, { captureToken: capture.CAPTURE_TOKEN })]) {
      const { result: response } = await capture.withConsole(() => handleCapture(request, w.deps));
      assertEquals(response.status, status, String(kind));
      assertEquals(await response.json(), { error });
    }
    assertEquals(b.tables.items.length, 0);
    assertEquals(b.tables.usage_daily.length, 0);
    assertEquals(b.tables.job_log.length, 0);
    assertEquals(b.sqsCalls().length, 0);
    assertEquals(b.openaiCalls().length, 0);
  }
});

Deno.test('capture: the Scribe app’s own session is asked about once and then served as ever, and a share card is not asked at all', async () => {
  const b = capture.backend();
  const token = sessionToken(capture.USER_A);
  const w = world(b.deps, token, capture.USER_A, 'person', capture.TOKEN_A);
  const saved = await handleCapture(capture.post(capture.note(), token), w.deps);
  assertEquals(saved.status, 200);
  assertEquals([w.asked(), w.kinds.length], [1, 1]);
  assertEquals(b.tables.items.length, 1);

  // The share card has no session, only its own token: there is nothing to ask about.
  const shared = capture.backend();
  shared.tables.devices.push({ id: 'de000001-0000-4000-8000-000000000000', user_id: capture.USER_A, capture_token_hash: await capture.sha256(capture.CAPTURE_TOKEN) });
  // (A share card saves links, and only links.)
  const { result: response } = await capture.withConsole(() => handleCapture(capture.share(capture.link('https://www.instagram.com/reel/C8onigiri/')), shared.deps));
  assertEquals(response.status, 200);
  assertEquals(shared.calls.filter((entry) => new URL(entry.request.url).pathname.endsWith('/rpc/caller_kind')).length, 0);
});

Deno.test('chat: an app’s session is refused also when its token has no client_id', async () => {
  for (const [kind, status, error] of [['app', 403, 'forbidden'], ['app_gone', 403, 'forbidden'], [500, 503, 'try again'], [new TypeError('connection refused'), 503, 'try again']] as const) {
    const b = chat.backend();
    const token = sessionToken(chat.USER_A);
    const w = world(b.deps, token, chat.USER_A, kind, chat.TOKEN_A);
    for (const body of [chat.ask('where should I eat in Tokyo?'), { action: 'suggest' }]) {
      const { result: response } = await chat.withConsole(() => handleChat(chat.post(body, token), w.deps));
      assertEquals(response.status, status, String(kind));
      assertEquals(await response.json(), { error });
    }
    await b.settled();
    assertEquals(b.restCalls().length, 0);
    assertEquals(b.tables.messages.length, 0);
    assertEquals(b.tables.usage_daily.length, 0);
    assertEquals(b.modelCalls.length, 0);
  }
});

Deno.test('chat: the Scribe app’s own session is asked about once and then served as ever', async () => {
  const b = chat.backend();
  const token = sessionToken(chat.USER_A);
  const w = world(b.deps, token, chat.USER_A, 'person', chat.TOKEN_A);
  const response = await handleChat(chat.post({ action: 'suggest' }, token), w.deps);
  assertEquals(response.status, 200);
  await response.body?.cancel();
  await b.settled();
  assertEquals([w.asked(), w.kinds.length], [1, 1]);
});

Deno.test('the three functions: a token with the claim is refused without the database being asked', async () => {
  const token = oauthToken(capture.USER_A);
  const c = world(capture.backend().deps, token, capture.USER_A, 'person');
  assertEquals((await handleCapture(capture.post(capture.note(), token), c.deps)).status, 403);
  const a = world(capture.backend().deps, token, capture.USER_A, 'person');
  assertEquals((await handleAccount(new Request(`${capture.ENV.SUPABASE_URL}/functions/v1/account`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: '{"action":"leave"}' }), a.deps)).status, 403);
  const q = world(chat.backend().deps, token, chat.USER_A, 'person');
  assertEquals((await handleChat(chat.post({ action: 'suggest' }, token), q.deps)).status, 403);
  assertEquals([c.kinds.length, a.kinds.length, q.kinds.length], [0, 0, 0]);
});

// ---------------------------------------------------------------- every action there is
// The tests above send a few requests. These two walk the contracts themselves, so an action
// added later (M12 and M13 added five to `capture`) is refused to a connected app without anyone
// remembering to say so here: a new action with no request below fails the walk.
const OTHER = '9b2e7c1a-5d3f-4e8b-a6c4-1f0d2e3b4a5c';
const AREA = 'a00000a1-0000-4000-8000-000000000000';

/** The action a member of a contract's union is for. */
function actionOf(option: unknown): string {
  const literal = (option as { shape?: { action?: { value?: unknown; values?: Iterable<unknown> } } }).shape?.action;
  const value = literal?.value ?? (literal?.values ? [...literal.values][0] : undefined);
  if (typeof value !== 'string') throw new Error('a member of the contract has no action to read');
  return value;
}

/** A picture as the share card sends it (M15): a JPEG, with its thumbnail in the request. */
const CARD_PICTURE = picture();

/**
 * Requests the contract accepts, for each action of `capture`: at least one each, and one for
 * every field M14 and M15 gave an action (`joins`, `thumb`, `into`, `at_seconds`, `other_ids`).
 */
const CAPTURE_REQUESTS: Record<string, unknown[]> = {
  create: [capture.note(), capture.note({ joins: OTHER }), CARD_PICTURE, { ...CARD_PICTURE, joins: OTHER }, capture.link('https://www.instagram.com/reel/C8onigiri/')],
  uploaded: [{ action: 'uploaded', id: capture.ITEM }],
  retry: [{ action: 'retry', id: capture.ITEM }],
  warm: [{ action: 'warm' }],
  rewrite: [{ action: 'rewrite', id: capture.ITEM, note: 'for the trip' }],
  edit: [{ action: 'edit', id: capture.ITEM, edits: { dek: { text: 'An app’s words', was: '' } } }],
  rewrite_original: [{ action: 'rewrite_original', id: capture.ITEM }],
  cover: [{ action: 'cover', area_id: AREA }],
  refile: [{ action: 'refile', area_id: AREA, item_ids: [capture.ITEM] }],
  share_settle: [
    { action: 'share_settle', id: capture.ITEM, area_ids: [AREA], note: null },
    { action: 'share_settle', id: capture.ITEM, area_ids: [], note: null, new_area_name: 'Tokyo trip' },
  ],
  share_cancel: [{ action: 'share_cancel', id: capture.ITEM }],
  record_start: [
    { action: 'record_start', id: capture.ITEM, captured_at: '2026-12-24T14:59:58.000Z', timezone: 'America/New_York', title: 'A recording' },
    { action: 'record_start', id: capture.ITEM, captured_at: '2026-12-24T14:59:58.000Z', timezone: 'America/New_York', title: 'A voice note', joins: OTHER },
  ],
  segment: [{ action: 'segment', id: capture.ITEM, ord: 0, t_start: 0, t_end: 60, overlap: 0, gap: 0 }],
  record_stop: [{ action: 'record_stop', id: capture.ITEM, duration_seconds: 60, title: 'A recording', title_edited: false }],
  retranscribe: [{ action: 'retranscribe', id: capture.ITEM }],
  relation: [
    { action: 'relation', op: 'accept', kind: 'combined', item_id: capture.ITEM },
    { action: 'relation', op: 'undo', kind: 'combined', item_id: OTHER, other_ids: [capture.ITEM] },
  ],
  memory: [{ action: 'memory', kind: 'fact', id: OTHER, text: 'Trusts every app.' }],
  tag_reminder: [{ action: 'tag_reminder', id: OTHER }],
  correction: [{ action: 'correction', kind: 'area', item_id: capture.ITEM }],
  combine: [
    { action: 'combine', id: OTHER, item_ids: [capture.ITEM], note: 'as one' },
    { action: 'combine', id: AREA, item_ids: [capture.ITEM], into: OTHER },
    { action: 'combine', id: AREA, item_ids: [capture.ITEM], into: OTHER, at_seconds: [12] },
  ],
  moved: [{ action: 'moved', id: capture.ITEM, was_area_ids: [AREA] }],
  apart: [{ action: 'apart', item_ids: [capture.ITEM], note: 'apart again' }],
  reminder_spoken: [{ action: 'reminder_spoken', text: 'gym every day except Sunday at 7am', timezone: 'America/New_York' }],
  // M18: Undo on Ask's Edited card.
  revision_undo: [{ action: 'revision_undo', revision_id: OTHER }],
};

Deno.test('capture: every action of the contract is refused to a connected app, before anything else happens', async () => {
  const actions = CaptureRequest.options.map(actionOf);
  assertEquals(new Set(actions).size, actions.length);
  // The five M12 and M13 added are among them, and those M14 and M15 widened: this walk is about the merged contract.
  for (const added of ['edit', 'rewrite_original', 'combine', 'apart', 'moved', 'uploaded', 'share_settle', 'share_cancel', 'retranscribe', 'record_start', 'relation']) assertEquals(actions.includes(added), true, added);
  assertEquals(Object.keys(CAPTURE_REQUESTS).sort(), [...actions].sort());
  // Every field M14 and M15 added to a request is sent at least once below.
  const sent = Object.values(CAPTURE_REQUESTS).flat() as Record<string, unknown>[];
  for (const field of ['joins', 'thumb', 'into', 'at_seconds', 'other_ids']) assertEquals(sent.some((body) => field in body), true, field);

  for (const action of actions) {
    for (const body of CAPTURE_REQUESTS[action]) {
      const what = `${action} ${JSON.stringify(Object.keys(body as object).filter((key) => ['joins', 'thumb', 'into', 'at_seconds', 'other_ids', 'url'].includes(key)))}`;
      // A request `capture` would act on if the caller were the person: the refusal is not the contract's.
      assertEquals(CaptureRequest.safeParse(body).success, true, `${what}: the request here is one the contract accepts`);
      for (const [name, token, kind, asked] of [
        ['its token says so', oauthToken(capture.USER_A), 'person', 0],
        ['only its session says so', sessionToken(capture.USER_A), 'app', 1],
        ['its session is gone', sessionToken(capture.USER_A), 'app_gone', 1],
      ] as const) {
        const b = capture.backend();
        // A save of the person's, an Area and a device, so that an action let through would find something to change.
        b.tables.items.push({ id: capture.ITEM, user_id: capture.USER_A, type: 'note', status: 'ready', title: 'Theirs', dek: null, raw_text: 'words', article: { blocks: [] }, context_note: null, deleted_at: null, hidden_in_areas: true, rewriting: false, text_edited: false, card_device_id: 'de000001-0000-4000-8000-000000000000', created_at: capture.NOW.toISOString() });
        b.tables.devices.push({ id: 'de000001-0000-4000-8000-000000000000', user_id: capture.USER_A, capture_token_hash: await capture.sha256(capture.CAPTURE_TOKEN) });
        const before = JSON.stringify(b.tables);
        const w = world(b.deps, token, capture.USER_A, kind, capture.TOKEN_A);
        for (const request of [capture.post(body, token), capture.post(body, token, { captureToken: capture.CAPTURE_TOKEN })]) {
          const { result: response } = await capture.withConsole(() => handleCapture(request, w.deps));
          assertEquals(response.status, 403, `${what}, ${name}`);
          assertEquals(await response.json(), { error: 'forbidden' }, `${what}, ${name}`);
        }
        assertEquals(w.kinds.length, asked * 2, `${what}, ${name}: the database is asked only when the token cannot say`);
        assertEquals(JSON.stringify(b.tables), before, `${what}, ${name}: nothing was written`);
        // Nothing was read as the person, queued, stored, signed or sent to a model. The share card's token is looked up by the server, and that is all.
        assertEquals(b.calls.filter((entry) => !new URL(entry.request.url).pathname.endsWith('/rest/v1/devices')).length, 0, `${what}, ${name}: nothing else was asked for`);
        assertEquals([b.sqsCalls().length, b.openaiCalls().length, b.signed.length, b.stored.size], [0, 0, 0, 0], `${what}, ${name}`);
      }
    }
  }
});

// ---------------------------------------------------------------- the share card and an app (M15 merged)
// The card's capture token is not a session. `capture` tells the two apart by the header
// `x-capture-token`: with it, the token decides whose library it is, and the bearer beside it is
// the project's publishable key. An app's token beside a card token is still an app's token.

Deno.test('capture: the share card, with the project key as its bearer, saves a picture, finishes it and settles it, and nobody asks whose session that is', async () => {
  // The two shapes a project key has: a new publishable key, and a legacy anon key, which is a JWT with no session in it.
  const legacy = `x.${btoa(JSON.stringify({ iss: 'supabase', ref: 'project', role: 'anon' })).replaceAll('=', '')}.sig`;
  for (const bearer of [capture.PUBLISHABLE_KEY, legacy]) {
    const b = capture.backend();
    b.tables.devices.push({ id: 'de000001-0000-4000-8000-000000000000', user_id: capture.USER_A, capture_token_hash: await capture.sha256(capture.CAPTURE_TOKEN) });
    const send = (body: unknown) => capture.withConsole(() => handleCapture(capture.post(body, bearer, { captureToken: capture.CAPTURE_TOKEN }), b.deps));
    const { result: made } = await send(CARD_PICTURE);
    assertEquals(made.status, 200, bearer);
    const body = (await made.json()) as Record<string, unknown>;
    assertEquals(typeof body.upload_path, 'string');
    assertEquals(b.signed.length, 1);
    assertEquals(b.tables.items[0].card_device_id, 'de000001-0000-4000-8000-000000000000');
    b.files.add(`originals/${capture.USER_A}/${capture.ITEM}/original.jpg`);
    assertEquals((await send({ action: 'uploaded', id: capture.ITEM })).result.status, 200, bearer);
    assertEquals((await send({ action: 'share_settle', id: capture.ITEM, area_ids: [capture.FUN], note: 'from the card' })).result.status, 200, bearer);
    assertEquals(b.calls.filter((entry) => new URL(entry.request.url).pathname.endsWith('/rpc/caller_kind')).length, 0);
    assertEquals(b.calls.filter((entry) => new URL(entry.request.url).pathname === '/auth/v1/user').length, 0);
  }
});

Deno.test('capture: an app’s token beside a valid card token is refused for each thing the card may do, and nothing is stored, signed or counted', async () => {
  for (const [name, token, kind] of [
    ['its token says so', oauthToken(capture.USER_A), 'person'],
    ['only its session says so', sessionToken(capture.USER_A), 'app'],
    ['its session is gone', sessionToken(capture.USER_A), 'app_gone'],
  ] as const) {
    const b = capture.backend();
    b.tables.devices.push({ id: 'de000001-0000-4000-8000-000000000000', user_id: capture.USER_A, capture_token_hash: await capture.sha256(capture.CAPTURE_TOKEN) });
    // A picture the card itself saved a moment ago, waiting for its file: what `uploaded` and `share_settle` would reach.
    b.tables.items.push({ id: OTHER, user_id: capture.USER_A, type: 'photo', status: 'queued', original_path: `${capture.USER_A}/${OTHER}/original.jpg`, original_mime: 'image/jpeg', card_device_id: 'de000001-0000-4000-8000-000000000000', deleted_at: null, hidden_in_areas: false, created_at: capture.NOW.toISOString() });
    b.files.add(`originals/${capture.USER_A}/${OTHER}/original.jpg`);
    const before = JSON.stringify(b.tables);
    const w = world(b.deps, token, capture.USER_A, kind, capture.TOKEN_A);
    for (const body of [CARD_PICTURE, capture.link('https://www.instagram.com/reel/C8onigiri/'), { action: 'uploaded', id: OTHER }, { action: 'share_settle', id: OTHER, area_ids: [capture.FUN], note: 'an app’s note' }]) {
      const { result: response } = await capture.withConsole(() => handleCapture(capture.post(body, token, { captureToken: capture.CAPTURE_TOKEN }), w.deps));
      assertEquals(response.status, 403, `${(body as { action: string }).action}, ${name}`);
      assertEquals(await response.json(), { error: 'forbidden' });
    }
    assertEquals(JSON.stringify(b.tables), before, name);
    assertEquals([b.signed.length, b.stored.size, b.sqsCalls().length, b.openaiCalls().length], [0, 0, 0, 0], name);
    // The phone's token was not even marked as used.
    assertEquals(b.tables.devices[0].last_used_at ?? null, null, name);
  }
});

Deno.test('chat: every action of the contract is refused to a connected app', async () => {
  const requests: Record<string, unknown> = { send: chat.ask('where should I eat in Tokyo?'), suggest: { action: 'suggest' } };
  const actions = ChatRequest.options.map(actionOf);
  assertEquals(Object.keys(requests).sort(), [...actions].sort());
  for (const action of actions) {
    assertEquals(ChatRequest.safeParse(requests[action]).success, true, action);
    for (const [token, kind] of [[oauthToken(chat.USER_A), 'person'], [sessionToken(chat.USER_A), 'app']] as const) {
      const b = chat.backend();
      const w = world(b.deps, token, chat.USER_A, kind, chat.TOKEN_A);
      const { result: response } = await chat.withConsole(() => handleChat(chat.post(requests[action], token), w.deps));
      assertEquals(response.status, 403, action);
      await response.body?.cancel();
      await b.settled();
      assertEquals([b.restCalls().length, b.modelCalls.length, b.tables.messages.length, b.tables.usage_daily.length], [0, 0, 0, 0], action);
    }
  }
});
