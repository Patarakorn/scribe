import { assert, assertEquals, assertFalse, assertStringIncludes } from '@std/assert';

import { handleCapture } from '../../capture/handler.ts';
import { backend, CAPTURE_TOKEN, FUN, ITEM, link, note, NOW, post, SCHOOL, sha256, share, shot, TOKEN_A, TOKEN_B, USER_A, USER_B, withConsole } from './backend.ts';

const json = async (response: Response) => (await response.json()) as Record<string, any>;
const YOUTUBE = 'https://www.youtube.com/watch?v=ev4lsABC123';
const REEL = 'https://www.instagram.com/reel/C8onigiri/';
const OTHER = '9b2f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';

/** A backend where user A's phone has registered its capture token. */
async function withPhone(options: Parameters<typeof backend>[0] = {}) {
  const b = backend(options);
  b.tables.devices.push({ id: 'd0000001-0000-4000-8000-000000000000', user_id: USER_A, capture_token_hash: await sha256(CAPTURE_TOKEN), last_used_at: null });
  return b;
}

// ------------------------------------------------------------------ links

Deno.test('capture: a pasted link is saved by its address, queued at once, and filed from its title', async () => {
  const b = backend();
  const response = await handleCapture(post(link(`${YOUTUBE}&utm_source=share#t=10`)), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals(body.status, 'queued');
  assertEquals(body.type, 'video');
  assertEquals(body.area_ids, [FUN]);

  const item = b.tables.items[0];
  // The address decides what it is, not the request; tracking and the fragment are gone.
  assertEquals(item.type, 'video');
  assertEquals(item.source_url, YOUTUBE);
  assertEquals(item.source_platform, 'youtube');
  assertEquals(item.user_id, USER_A);
  assertFalse('raw_text' in item && item.raw_text);
  assertEquals(b.tables.job_log.filter((job) => job.stage === 'ingest' && job.status === 'queued').length, 1);
  assertEquals(b.sqsCalls().length, 1);

  const preview = b.calls.find((call) => new URL(call.request.url).pathname === '/oembed')!;
  assertEquals(new URL(preview.request.url).searchParams.get('url'), YOUTUBE);
  assertFalse(preview.request.headers.has('authorization'));
  const prompt = b.openaiCalls()[0].body;
  assertStringIncludes(prompt, `Link: ${YOUTUBE}`);
  assertStringIncludes(prompt, 'What an agent harness actually does');
  assertStringIncludes(prompt, 'Agent Lab');
});

Deno.test('capture: a link is saved even when its title cannot be fetched in time', async () => {
  for (const preview of [{ status: 404 }, { delayMs: 5000 }]) {
    const b = backend();
    b.state.preview = preview;
    const started = Date.now();
    const response = await handleCapture(post(link(YOUTUBE)), b.deps);
    assertEquals(response.status, 200);
    assert(Date.now() - started < 3000, 'the card does not wait for a slow preview');
    assertEquals(b.tables.items[0].type, 'video');
    assertStringIncludes(b.openaiCalls()[0].body, `Link: ${YOUTUBE}`);
  }
});

Deno.test('capture: each kind of link becomes its own type, and only video sites are asked for a title', async () => {
  const cases: [string, string, string][] = [
    [REEL, 'reel', 'instagram'],
    ['https://www.tiktok.com/@mobility.min/video/7391234567890123456', 'video', 'tiktok'],
    ['https://learninglab.example/spaced-repetition', 'article', 'web'],
    ['https://chatgpt.com/share/6761-abcd', 'chat', 'chatgpt'],
  ];
  for (const [url, type, platform] of cases) {
    const b = backend();
    const response = await handleCapture(post(link(url, { type: 'video' })), b.deps);
    assertEquals(response.status, 200, url);
    assertEquals([b.tables.items[0].type, b.tables.items[0].source_platform], [type, platform]);
    const asked = b.calls.filter((call) => new URL(call.request.url).pathname === '/oembed').length;
    assertEquals(asked, platform === 'tiktok' ? 1 : 0, url);
    // Nothing but the model, the queue and the project itself is ever called: the page is read by the pipeline.
    for (const call of b.calls) assert(['api.openai.com', 'www.tiktok.com', 'project.supabase.co'].includes(new URL(call.request.url).host) || new URL(call.request.url).host.startsWith('sqs.'), call.request.url);
  }
});

Deno.test('capture: a link pasted where a chat goes is still saved as the link it is', async () => {
  const b = backend();
  const response = await handleCapture(post(note({ type: 'chat', text: `  ${YOUTUBE}  ` })), b.deps);
  assertEquals(response.status, 200);
  assertEquals([b.tables.items[0].type, b.tables.items[0].source_url, b.tables.items[0].raw_text ?? null], ['video', YOUTUBE, null]);
});

Deno.test('capture: the words sent with a link are kept as the person’s note about it', async () => {
  const b = backend();
  await handleCapture(post(link(REEL, { text: '  For the Tokyo trip  ', area_ids: [SCHOOL] })), b.deps);
  assertEquals(b.tables.items[0].context_note, 'For the Tokyo trip');
  assertEquals(b.tables.item_areas.map((row) => [row.area_id, row.assigned_by]), [[SCHOOL, 'user']]);
});

Deno.test('capture: refuses a link save that has no web link', async () => {
  const b = backend();
  for (const body of [link('javascript:alert(1)'), link('ftp://example.com/file'), link('http://localhost:54321/rest/v1/'), { ...link(YOUTUBE), url: undefined, type: 'video' }, note({ url: YOUTUBE })]) {
    assertEquals((await handleCapture(post(body), b.deps)).status, 400);
  }
  assertEquals(b.tables.items.length, 0);
});

// ------------------------------------------------------------------ the capture token

Deno.test('capture token: the share card saves a link for its owner without a session', async () => {
  const b = await withPhone();
  const { result: response, output } = await withConsole(() => handleCapture(share(link(REEL)), b.deps));
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals(body.status, 'queued');
  assertEquals(body.type, 'reel');
  assertEquals(body.area_ids, [FUN]);
  assertEquals(body.triage.areas[0].area_id, FUN);

  assertEquals(b.tables.items.map((item) => [item.user_id, item.type, item.source_url]), [[USER_A, 'reel', REEL]]);
  assertEquals(b.tables.item_areas.map((row) => [row.user_id, row.area_id]), [[USER_A, FUN]]);
  assertEquals(b.tables.devices[0].last_used_at, NOW.toISOString());
  // Auth is never asked: there is no session to check. And the token is never written anywhere.
  assertFalse(b.calls.some((call) => new URL(call.request.url).pathname === '/auth/v1/user'));
  assertFalse(output.includes(CAPTURE_TOKEN));
  for (const call of b.calls) {
    assertFalse(call.request.url.includes(CAPTURE_TOKEN));
    assertFalse(call.body.includes(CAPTURE_TOKEN));
  }
});

// M15 lets the card save a picture too (tests/capture/m15.test.ts): a picture with its thumbnail is
// no longer refused, and "the file is there" is answered for a picture just saved. What is left
// here is everything the token still cannot do. A picture without a thumbnail is the app's kind.
Deno.test('capture token: can save a link, and nothing the card does not send', async () => {
  const b = await withPhone();
  b.tables.items.push({ id: OTHER, user_id: USER_A, type: 'note', status: 'failed', raw_text: 'x', deleted_at: null, created_at: NOW.toISOString() });
  const refused = [
    note(),
    note({ type: 'chat', text: 'You: hi\n\nChatGPT: hello' }),
    shot(),
    { action: 'retry', id: OTHER },
    { action: 'rewrite', id: OTHER, note: 'changed' },
    { action: 'cover', area_id: FUN },
    { action: 'refile', area_id: FUN, item_ids: [OTHER] },
    { action: 'warm' },
  ];
  for (const body of refused) {
    const response = await handleCapture(share(body), b.deps);
    assertEquals(response.status, 403, JSON.stringify(body).slice(0, 60));
    assertEquals((await json(response)).error, 'not allowed with a capture token');
  }
  assertEquals(b.tables.items.length, 1);
  assertEquals(b.tables.items[0].status, 'failed');
  assertEquals(b.tables.job_log.length, 0);
  assertEquals(b.openaiCalls().length, 0);
});

Deno.test('capture token: a wrong, malformed or revoked token is refused before anything is read', async () => {
  const b = await withPhone();
  for (const token of ['c4pture-token-of-some-other-phone-0123456789abcdefghij', 'short', 'has spaces in it and is long enough to pass a length check', `${CAPTURE_TOKEN}&select=*`]) {
    const response = await handleCapture(share(link(REEL), token), b.deps);
    assertEquals(response.status, 401, token);
  }
  b.tables.devices.length = 0; // signed out: the row is gone
  assertEquals((await handleCapture(share(link(REEL)), b.deps)).status, 401);
  assertEquals(b.tables.items.length, 0);
  assertEquals(b.openaiCalls().length, 0);
});

Deno.test('capture token: a session wins nothing extra, and a token never borrows one', async () => {
  const b = await withPhone();
  // User B's session with user A's token: the token decides, and it is A's.
  const response = await handleCapture(post(link(REEL), TOKEN_B, { captureToken: CAPTURE_TOKEN }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(b.tables.items[0].user_id, USER_A);
});

Deno.test('capture token: only ever touches its owner’s rows', async () => {
  const b = await withPhone();
  const theirs = b.tables.areas.find((area) => area.user_id === USER_B)!;
  b.tables.items.push({ id: OTHER, user_id: USER_B, type: 'article', status: 'ready', source_url: 'https://example.com/b', title: 'B’s page', deleted_at: null, created_at: NOW.toISOString() });

  // Another person's Area is neither shown to the model nor accepted as a choice.
  await handleCapture(share(link(REEL, { area_ids: [theirs.id] })), b.deps);
  assertFalse(b.openaiCalls()[0].body.includes('Secret Plans'));
  assertFalse(b.tables.item_areas.some((row) => row.area_id === theirs.id));

  // Another person's save: its id cannot be reused, read or settled.
  const clash = await handleCapture(share(link(REEL, { id: OTHER })), b.deps);
  assertEquals(clash.status, 409);
  const settle = await handleCapture(share({ action: 'share_settle', id: OTHER, area_ids: [FUN], note: 'mine now' }), b.deps);
  assertEquals(settle.status, 404);
  const other = b.tables.items.find((item) => item.id === OTHER)!;
  assertEquals([other.user_id, other.title, other.context_note ?? null], [USER_B, 'B’s page', null]);
  assertEquals(b.tables.item_areas.filter((row) => row.item_id === OTHER).length, 0);
  // Every write the function made on the server's key names the owner.
  assert(b.tables.items.filter((item) => item.id !== OTHER).every((item) => item.user_id === USER_A));
});

Deno.test('capture token: the same share sent again is answered, but an older save is not read through it', async () => {
  const b = await withPhone();
  await handleCapture(share(link(REEL)), b.deps);
  // The card lost its connection and sends the share once more: the same answer, one save.
  const again = await handleCapture(share(link(REEL)), b.deps);
  assertEquals(again.status, 200);
  assertEquals((await json(again)).duplicate, true);
  assertEquals(b.tables.items.length, 1);

  // An hour later the token gets nothing for that id, and never anything for a save that is not a link.
  b.tables.items[0].created_at = new Date(NOW.getTime() - 60 * 60_000).toISOString();
  const late = await handleCapture(share(link(REEL)), b.deps);
  assertEquals(late.status, 409);
  assertEquals(await json(late), { error: 'conflict' });
  b.tables.items.push({ id: OTHER, user_id: USER_A, type: 'note', status: 'ready', raw_text: 'Private note', triage: { summary: 'Private' }, source_url: null, deleted_at: null, created_at: NOW.toISOString() });
  const notALink = await handleCapture(share(link(REEL, { id: OTHER })), b.deps);
  assertEquals(notALink.status, 409);
  assertEquals(await json(notALink), { error: 'conflict' });

  // The app, signed in, still gets its own answer for a capture it sends twice.
  const mine = await handleCapture(post(link(REEL)), b.deps);
  assertEquals([mine.status, (await json(mine)).duplicate], [200, true]);
});

Deno.test('capture: a note sent with a link is no longer than a context note', async () => {
  const b = backend();
  const long = await handleCapture(post(link(REEL, { text: 'x'.repeat(4001) })), b.deps);
  assertEquals(long.status, 400);
  assertEquals(b.tables.items.length, 0);
  assertEquals(b.openaiCalls().length, 0);
  const fits = await handleCapture(post(link(REEL, { text: 'x'.repeat(4000) })), b.deps);
  assertEquals(fits.status, 200);
});

// ------------------------------------------------------------------ share_settle

Deno.test('share_settle: the card’s chips and note replace what triage chose', async () => {
  const b = await withPhone();
  await handleCapture(share(link(REEL)), b.deps);
  assertEquals(b.tables.item_areas.map((row) => row.area_id), [FUN]);

  const response = await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids: [SCHOOL, 'a0000009-0000-4000-8000-000000000000'], note: '  For class  ' }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { id: ITEM, area_ids: [SCHOOL] });
  assertEquals(b.tables.item_areas.map((row) => [row.area_id, row.assigned_by, row.user_id]), [[SCHOOL, 'user', USER_A]]);
  assertEquals(b.tables.items[0].context_note, 'For class');
  // The move teaches triage, like a move made in the app.
  assertEquals(b.tables.corrections.map((row) => [row.kind, row.item_id, row.before, row.after]), [['area', ITEM, { areas: ['Fun'] }, { areas: ['School'] }]]);
});

Deno.test('share_settle: leaving the chips alone changes nothing, and an empty note is no note', async () => {
  const b = await withPhone();
  await handleCapture(share(link(REEL)), b.deps);
  const response = await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids: [FUN], note: '   ' }), b.deps);
  assertEquals(await json(response), { id: ITEM, area_ids: [FUN] });
  assertEquals(b.tables.item_areas.map((row) => [row.area_id, row.assigned_by]), [[FUN, 'ai']]);
  assertEquals(b.tables.items[0].context_note ?? null, null);
  assertEquals(b.tables.corrections.length, 0);
});

Deno.test('share_settle: only a link saved in the last few minutes can be settled', async () => {
  const b = await withPhone();
  b.tables.items.push({ id: OTHER, user_id: USER_A, type: 'note', status: 'ready', raw_text: 'A note', source_url: null, deleted_at: null, created_at: NOW.toISOString() });
  assertEquals((await handleCapture(share({ action: 'share_settle', id: OTHER, area_ids: [FUN], note: null }), b.deps)).status, 409);

  await handleCapture(share(link(REEL)), b.deps);
  b.tables.items.find((item) => item.id === ITEM)!.created_at = new Date(NOW.getTime() - 60 * 60_000).toISOString();
  const late = await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids: [SCHOOL], note: 'late' }), b.deps);
  assertEquals(late.status, 409);
  assertEquals(b.tables.item_areas.map((row) => row.area_id), [FUN]);
  assertEquals((await handleCapture(share({ action: 'share_settle', id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', area_ids: [], note: null }), b.deps)).status, 404);
});

Deno.test('share_settle: the app can settle with its session too (a share kept while offline)', async () => {
  const b = backend();
  await handleCapture(post(link(REEL)), b.deps);
  const response = await handleCapture(post({ action: 'share_settle', id: ITEM, area_ids: [SCHOOL], note: 'For class' }), b.deps);
  assertEquals(await json(response), { id: ITEM, area_ids: [SCHOOL] });
  assertEquals((await handleCapture(post({ action: 'share_settle', id: ITEM, area_ids: [SCHOOL], note: null }, TOKEN_B), b.deps)).status, 404);
});

Deno.test('share_settle: a note that arrives after the page is written starts a rewrite', async () => {
  const b = await withPhone();
  await handleCapture(share(link(REEL)), b.deps);
  Object.assign(b.tables.items[0], { status: 'ready', rewriting: false });
  const response = await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids: [FUN], note: 'For the Tokyo trip' }), b.deps);
  assertEquals(response.status, 200);
  assertEquals([b.tables.items[0].context_note, b.tables.items[0].rewriting], ['For the Tokyo trip', true]);
  assertEquals(b.tables.job_log.filter((job) => job.stage === 'rewrite').length, 1);
});
