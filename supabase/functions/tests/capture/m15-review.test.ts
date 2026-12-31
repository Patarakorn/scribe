// M15, after the first review: what a capture token could still do that it should not.
//
// Each test here is something the review did against the running function and saw succeed
// (scripts/acceptance-m15.mjs repeats the ones that need a real database or real Storage).
//
// One thing this stand-in cannot show: its Storage hands out an address for a path every time it
// is asked and never looks at who uses it, so it cannot tell an address used once from one used
// again after the file was removed. What an address is good for, and for how long, is checked
// against the real local Storage in the acceptance script ("the address", sections 1 and 7).
import { assert, assertEquals, assertFalse, assertStringIncludes } from '@std/assert';

import { handleCapture } from '../../capture/handler.ts';
import { CAPTURE_TOKEN, FUN, ITEM, link, NOW, post, SCHOOL, sha256, share, shot, TOKEN_A, USER_A } from './backend.ts';
import { DEVICE, picture, storageCalls, THUMB, THUMB_BYTES, withPhone } from './m15-helpers.ts';

const json = async (response: Response) => (await response.json()) as Record<string, any>;
const OTHER = '9b2f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const THIRD = '5d0c3f1e-0b7a-4c1d-9e2f-7a6b5c4d3e2f';
const BATCH = 'b0000001-0000-4000-8000-000000000000';
const REEL = 'https://www.instagram.com/reel/C8onigiri/';
const SPORTS = 'a0000002-0000-4000-8000-000000000000';
const ORIGINAL = `originals/${USER_A}/${ITEM}/original.jpg`;
const THUMB_PATH = `derived/${USER_A}/${ITEM}/thumb.jpg`;
/** The day of NOW where the test person lives (America/New_York), and the day after. */
const TODAY = '2026-12-24';
const TOMORROW = '2026-12-25';
/** A second phone of the same person, with a token of its own. */
const SECOND_TOKEN = 's3cond-phone-token-0123456789abcdefghijklmnopqrstu';
const SECOND_DEVICE = 'd0000002-0000-4000-8000-000000000000';
const base64 = (text: string) => btoa(text);
const captures = (b: Awaited<ReturnType<typeof withPhone>>, day = TODAY) => (b.tables.usage_daily.find((row) => row.user_id === USER_A && row.day === day)?.captures as number | undefined) ?? 0;

// ------------------------------------------------------------------ 1. the day's limit

Deno.test('review 1: at the day’s limit, one picture sent six times at once gets no address and leaves nothing', async () => {
  const b = await withPhone();
  b.tables.usage_daily.push({ user_id: USER_A, day: TODAY, captures: 100 });
  const answers = await Promise.all(Array.from({ length: 6 }, () => handleCapture(share(picture()), b.deps)));
  for (const answer of answers) {
    assertEquals(answer.status, 429);
    assertEquals(await json(answer), { error: 'limit', limit: 'captures' });
  }
  // No row ever existed for a second request to find, so nothing was stored and nothing was signed.
  assertEquals(b.tables.items.length, 0);
  assertEquals(b.signed.length, 0);
  assertEquals(b.stored.size, 0);
  assertEquals(storageCalls(b).length, 0);
  assertEquals(b.openaiCalls().length, 0);
  assertEquals(captures(b), 100);
});

Deno.test('review 1: under the limit, one picture sent four times at once is one save, counted once', async () => {
  const b = await withPhone();
  b.tables.usage_daily.push({ user_id: USER_A, day: TODAY, captures: 90 });
  const answers = await Promise.all(Array.from({ length: 4 }, () => handleCapture(share(picture()), b.deps)));
  assertEquals(answers.map((answer) => answer.status), [200, 200, 200, 200]);
  for (const answer of answers) assertStringIncludes((await json(answer)).upload_path, ORIGINAL);
  assertEquals(b.tables.items.length, 1);
  // The three that lost the race gave their count back.
  assertEquals(captures(b), 91);
  assertEquals(b.stored.size, 1);
});

Deno.test('review 1: three captures left and one picture sent four times at once: still one save, counted once', async () => {
  const b = await withPhone();
  b.tables.usage_daily.push({ user_id: USER_A, day: TODAY, captures: 97 });
  const answers = await Promise.all(Array.from({ length: 4 }, () => handleCapture(share(picture()), b.deps)));
  // Each request is counted before it saves, so for a moment the day looks full to the fourth.
  // It is told so, or is answered from the save if that is there by then. Either way nothing is
  // stored for it that the save does not have, and the count ends where one capture leaves it.
  const statuses = answers.map((answer) => answer.status);
  assert(statuses.every((status) => status === 200 || status === 429), statuses.join());
  assert(statuses.includes(200));
  assertEquals(b.tables.items.length, 1);
  assertEquals(captures(b), 98);
  assertEquals([...b.stored.keys()], [THUMB_PATH]);
});

Deno.test('review 1: with one capture left, two different pictures at once: one is saved, the other leaves nothing', async () => {
  const b = await withPhone();
  b.tables.usage_daily.push({ user_id: USER_A, day: TODAY, captures: 99 });
  const answers = await Promise.all([handleCapture(share(picture()), b.deps), handleCapture(share(picture({ id: OTHER })), b.deps)]);
  assertEquals(answers.map((answer) => answer.status).sort(), [200, 429]);
  assertEquals(b.tables.items.length, 1);
  assertEquals(b.signed.length, 1);
  assertEquals(b.stored.size, 1);
  assertEquals(captures(b), 100);
});

Deno.test('review 1: at the limit, a picture already saved still gets its address again', async () => {
  const b = await withPhone();
  b.tables.usage_daily.push({ user_id: USER_A, day: TODAY, captures: 99 });
  assertEquals((await handleCapture(share(picture()), b.deps)).status, 200);
  assertEquals(captures(b), 100);
  // The answer was lost; the card asks again. It is the same save, so the limit has no say.
  const again = await handleCapture(share(picture()), b.deps);
  assertEquals(again.status, 200);
  const body = await json(again);
  assertEquals(body.duplicate, true);
  assertStringIncludes(body.upload_path, ORIGINAL);
  assertEquals([b.tables.items.length, captures(b)], [1, 100]);
});

Deno.test('review 1: when the count cannot be taken, a card’s picture is not saved; the card keeps it', async () => {
  const b = await withPhone();
  const real = b.deps.fetch;
  b.deps.fetch = ((input: Request | URL | string, init?: RequestInit) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname === '/rest/v1/rpc/claim_capture') return Promise.resolve(Response.json({ message: 'database trouble' }, { status: 500 }));
    return real(request);
  }) as typeof fetch;
  const original = console.error;
  console.error = () => {};
  try {
    const answer = await handleCapture(share(picture()), b.deps);
    assertEquals(answer.status, 503);
    assertEquals(await json(answer), { error: 'try again' });
  } finally {
    console.error = original;
  }
  assertEquals(b.tables.items.length, 0);
  assertEquals(b.signed.length, 0);
  assertEquals(b.stored.size, 0);
});

// ------------------------------------------------------------------ 2. whose day it is

Deno.test('review 2: a token’s capture is counted on the day where the person lives, whatever zone the request names', async () => {
  const b = await withPhone();
  // 15:00 UTC on the 24th is the 24th in New York and already the 25th in Kiritimati.
  b.tables.usage_daily.push({ user_id: USER_A, day: TODAY, captures: 100 });
  for (const zone of ['Pacific/Kiritimati', 'Etc/GMT-14', 'Not/A_Zone']) {
    const refused = await handleCapture(share(picture({ id: OTHER, timezone: zone })), b.deps);
    assertEquals(refused.status, 429, zone);
  }
  const reel = await handleCapture(share(link(REEL, { id: THIRD, timezone: 'Pacific/Kiritimati' })), b.deps);
  assertEquals(reel.status, 429);
  assertEquals(b.tables.items.length, 0);
  assertEquals(b.tables.usage_daily.map((row) => [row.day, row.captures]), [[TODAY, 100]]);
  // And the zone the person's own phone set is still theirs.
  assertEquals(b.tables.profiles.find((row) => row.id === USER_A)?.timezone, 'America/New_York');
});

Deno.test('review 2: a token never changes the person’s time zone, and its saves are dated by the stored one', async () => {
  const b = await withPhone();
  assertEquals((await handleCapture(share(picture({ timezone: 'Pacific/Kiritimati' })), b.deps)).status, 200);
  assertEquals((await handleCapture(share(link(REEL, { id: OTHER, timezone: 'Pacific/Pago_Pago' })), b.deps)).status, 200);
  assertEquals(b.tables.profiles.find((row) => row.id === USER_A)?.timezone, 'America/New_York');
  assertEquals(b.tables.usage_daily.map((row) => [row.day, row.captures]), [[TODAY, 2]]);
  // Triage is told today's date where the person is, not where the request said.
  assertStringIncludes(b.openaiCalls()[0].body, TODAY);
  assertFalse(b.openaiCalls()[0].body.includes(TOMORROW));
});

Deno.test('review 2: signed in, the app still says where the phone is, as before M15', async () => {
  const b = await withPhone();
  assertEquals((await handleCapture(post(shot({ timezone: 'Asia/Tokyo' })), b.deps)).status, 200);
  assertEquals(b.tables.profiles.find((row) => row.id === USER_A)?.timezone, 'Asia/Tokyo');
});

// ------------------------------------------------------------------ 3. only what the card itself saved

Deno.test('review 3: a save the card makes is marked as this phone’s card’s; one the app makes is not', async () => {
  const b = await withPhone();
  await handleCapture(share(picture()), b.deps);
  await handleCapture(share(link(REEL, { id: OTHER })), b.deps);
  await handleCapture(post(shot({ id: THIRD })), b.deps);
  assertEquals(b.tables.items.map((item) => [item.id, item.card_device_id]), [[ITEM, DEVICE], [OTHER, DEVICE], [THIRD, null]]);
});

Deno.test('review 3: a token does not reach a picture the app saved a moment ago', async () => {
  const b = await withPhone();
  // The app saves a picture and has not uploaded it yet. Its id is all the token holder has.
  const made = await json(await handleCapture(post(picture({ thumb: undefined, area_ids: [SCHOOL] })), b.deps));
  assertEquals(made.area_ids, [SCHOOL]);
  const before = structuredClone(b.tables.items[0]);

  const taken = await handleCapture(share(picture()), b.deps);
  assertEquals(taken.status, 409);
  // Nothing about the save comes back: not where it was filed, not what triage said.
  assertEquals(await json(taken), { error: 'conflict' });
  assertEquals(b.signed.length, 0);
  assertEquals(b.stored.size, 0);

  // The app's upload arrives. The token cannot say so for it, and cannot settle it.
  b.files.add(ORIGINAL);
  const said = await handleCapture(share({ action: 'uploaded', id: ITEM }), b.deps);
  assertEquals([said.status, (await json(said)).error], [409, 'not_a_share']);
  assertEquals(b.tables.job_log.filter((job) => job.stage === 'ingest').length, 0);
  const settled = await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids: [FUN], note: 'not the owner’s words' }), b.deps);
  assertEquals([settled.status, (await json(settled)).error], [409, 'not_a_link']);
  assertEquals(b.tables.items[0], before);
  assertEquals(b.tables.item_areas.map((row) => row.area_id), [SCHOOL]);
  assertEquals(b.tables.corrections.length, 0);
});

Deno.test('review 3: nor a link the app saved, nor a page of photos saved as one', async () => {
  const b = await withPhone();
  await handleCapture(post(link(REEL)), b.deps);
  const again = await handleCapture(share(link(REEL)), b.deps);
  assertEquals([again.status, await json(again)], [409, { error: 'conflict' }]);
  const settled = await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids: [SCHOOL], note: 'x' }), b.deps);
  assertEquals([settled.status, (await json(settled)).error], [409, 'not_a_link']);

  // A page of a save to come: hidden in its Area, filed by the shared context.
  await handleCapture(post(picture({ id: OTHER, thumb: undefined, batch_id: BATCH, context: 'Trip notes', area_ids: [SCHOOL] })), b.deps);
  const page = b.tables.items.find((item) => item.id === OTHER)!;
  assertEquals(page.hidden_in_areas, true);
  const filed = await handleCapture(share({ action: 'share_settle', id: OTHER, area_ids: [FUN], note: 'x' }), b.deps);
  assertEquals([filed.status, (await json(filed)).error], [409, 'not_a_link']);
  assertEquals(b.tables.item_areas.filter((row) => row.item_id === OTHER).map((row) => row.area_id), [SCHOOL]);
  assertEquals(page.context_note ?? null, null);
});

Deno.test('review 3: a picture the card saved that has since become a page of another save is not filed again by the token', async () => {
  const b = await withPhone();
  await handleCapture(share(picture()), b.deps);
  // In Scribe, the person put it together with other photos: it is a page now, hidden in its Area.
  b.tables.items[0].hidden_in_areas = true;
  const filedBefore = b.tables.item_areas.map((row) => row.area_id);
  const settled = await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids: [SCHOOL], note: 'x' }), b.deps);
  assertEquals([settled.status, (await json(settled)).error], [409, 'not_a_link']);
  assertEquals(b.tables.item_areas.map((row) => row.area_id), filedBefore);
  assertEquals(b.tables.corrections.length, 0);
});

Deno.test('review 3: another phone’s token does not reach what this phone’s card saved', async () => {
  const b = await withPhone();
  b.tables.devices.push({ id: SECOND_DEVICE, user_id: USER_A, capture_token_hash: await sha256(SECOND_TOKEN), last_used_at: null });
  await handleCapture(share(picture()), b.deps);
  const signedBefore = b.signed.length;
  b.files.add(ORIGINAL);

  const again = await handleCapture(share(picture(), SECOND_TOKEN), b.deps);
  assertEquals([again.status, await json(again)], [409, { error: 'conflict' }]);
  assertEquals(b.signed.length, signedBefore);
  assertEquals((await json(await handleCapture(share({ action: 'uploaded', id: ITEM }, SECOND_TOKEN), b.deps))).error, 'not_a_share');
  assertEquals((await json(await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids: [SCHOOL], note: null }, SECOND_TOKEN), b.deps))).error, 'not_a_link');
  assertEquals(b.tables.job_log.filter((job) => job.stage === 'ingest').length, 0);

  // The phone that saved it still finishes it.
  assertEquals((await handleCapture(share({ action: 'uploaded', id: ITEM }), b.deps)).status, 200);
  assertEquals((await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids: [SCHOOL], note: null }), b.deps)).status, 200);
});

Deno.test('review 3: signed in, the app finishes a picture the card started, as it does from the outbox', async () => {
  const b = await withPhone();
  await handleCapture(share(picture()), b.deps);
  // The card was closed before the upload. Scribe sends the same picture as the person.
  const again = await json(await handleCapture(post(picture({ thumb: undefined })), b.deps));
  assertEquals([again.duplicate, 'upload_path' in again], [true, false]);
  b.files.add(ORIGINAL);
  assertEquals((await handleCapture(post({ action: 'uploaded', id: ITEM }), b.deps)).status, 200);
  assertEquals(b.tables.job_log.filter((job) => job.stage === 'ingest').length, 1);
});

// ------------------------------------------------------------------ 4. a save its owner deleted

Deno.test('review 4: a token is not answered for a save its owner deleted, and gets no address', async () => {
  const b = await withPhone();
  await handleCapture(share(picture()), b.deps);
  const signedBefore = b.signed.length;
  b.tables.items[0].deleted_at = NOW.toISOString();

  const again = await handleCapture(share(picture()), b.deps);
  assertEquals([again.status, await json(again)], [409, { error: 'conflict' }]);
  assertEquals(b.signed.length, signedBefore);
  assertEquals(b.tables.items.length, 1);
  assertEquals(captures(b), 1);

  // Nor can the token say its file is there, or settle it.
  b.files.add(ORIGINAL);
  assertEquals((await handleCapture(share({ action: 'uploaded', id: ITEM }), b.deps)).status, 404);
  assertEquals((await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids: [SCHOOL], note: null }), b.deps)).status, 404);

  // Signed in, the person's own app is still answered, as before M15: that answer is what lets
  // its outbox finish a save that was sent, lost its answer and was deleted meanwhile.
  const asOwner = await handleCapture(post(picture({ thumb: undefined })), b.deps);
  assertEquals([asOwner.status, (await json(asOwner)).duplicate], [200, true]);
});

// ------------------------------------------------------------------ 5. what a settle teaches

Deno.test('review 5: however often the card settles a save, triage is taught one thing about it', async () => {
  const b = await withPhone();
  await handleCapture(share(picture()), b.deps);
  const moves = [[SCHOOL], [SPORTS], [SCHOOL, SPORTS], [FUN], [SCHOOL]];
  for (let round = 0; round < 6; round += 1) {
    for (const area_ids of moves) assertEquals((await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids, note: null }), b.deps)).status, 200);
  }
  const taught = b.tables.corrections.filter((row) => row.item_id === ITEM);
  assertEquals(taught.length, 1);
  // Where Scribe had put it, and where the card left it last.
  assertEquals([taught[0].kind, taught[0].user_id, taught[0].before, taught[0].after], ['area', USER_A, { areas: ['Fun'] }, { areas: ['School'] }]);
  assertEquals(b.tables.item_areas.map((row) => row.area_id), [SCHOOL]);
});

Deno.test('review 5: settles sent at the same moment still leave one', async () => {
  const b = await withPhone();
  await handleCapture(share(picture()), b.deps);
  await Promise.all([[SCHOOL], [SPORTS], [SCHOOL], [SPORTS]].map((area_ids) => handleCapture(share({ action: 'share_settle', id: ITEM, area_ids, note: null }), b.deps)));
  assertEquals(b.tables.corrections.filter((row) => row.item_id === ITEM).length, 1);
});

// ------------------------------------------------------------------ 6. what is taken as a picture

Deno.test('review 6: a thumbnail that is not a small JPEG is refused, and nothing is saved or counted', async () => {
  const b = await withPhone();
  const jpeg = Uint8Array.from(atob(THUMB), (char) => char.charCodeAt(0));
  const frame = jpeg.findIndex((byte, index) => byte === 0xff && jpeg[index + 1] === 0xc0);
  const huge = jpeg.slice();
  // The same JPEG, saying it is 4096 pixels wide.
  huge[frame + 7] = 0x10;
  huge[frame + 8] = 0x00;
  const refused: Record<string, string> = {
    'an SVG with a script in it': base64('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
    'three bytes': base64('abc'),
    'text': base64('EVILTHUMB'.repeat(40)),
    'a PNG': btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82)),
    'bytes that only begin like a JPEG': btoa(String.fromCharCode(0xff, 0xd8, 0xff) + 'and then anything at all'),
    'a JPEG far larger than a thumbnail': btoa(String.fromCharCode(...huge)),
    'a JPEG with something else after its end': btoa(String.fromCharCode(...jpeg) + '<script>alert(1)</script>'),
    'a JPEG cut off before its end': btoa(String.fromCharCode(...jpeg.slice(0, 600))),
  };
  for (const [what, thumb] of Object.entries(refused)) {
    const answer = await handleCapture(share(picture({ thumb })), b.deps);
    assertEquals(answer.status, 400, what);
    assertEquals(await json(answer), { error: 'invalid request' }, what);
  }
  assertEquals(b.tables.items.length, 0);
  assertEquals(b.tables.usage_daily.length, 0);
  assertEquals(storageCalls(b).length, 0);
  assertEquals(b.openaiCalls().length, 0);
});

Deno.test('review 6: the largest thumbnail and triage picture the contract allows fit in one request', async () => {
  const b = await withPhone();
  // A real JPEG made as large as a thumbnail may be (two comment segments after its first marker), and a triage picture at its limit.
  const jpeg = Uint8Array.from(atob(THUMB), (char) => char.charCodeAt(0));
  const comment = (length: number) => [0xff, 0xfe, (length + 2) >> 8, (length + 2) & 0xff, ...new Uint8Array(length).fill(0x20)];
  const large = new Uint8Array([...jpeg.slice(0, 2), ...comment(65_533), ...comment(90_000 - jpeg.length - 65_537 - 4), ...jpeg.slice(2)]);
  assertEquals(large.length, 90_000);
  let text = '';
  for (let at = 0; at < large.length; at += 3000) text += String.fromCharCode(...large.subarray(at, at + 3000));
  const thumb = btoa(text);
  assertEquals(thumb.length, 120_000);
  const answer = await handleCapture(share(picture({ thumb, triage_image: 'A'.repeat(400_000) })), b.deps);
  assertEquals(answer.status, 200);
  assertEquals(b.stored.get(THUMB_PATH)?.bytes, 90_000);
});

Deno.test('review 6: a token cannot date a save in another year', async () => {
  const b = await withPhone();
  await handleCapture(share(picture({ captured_at: '1970-01-01T00:00:00.000Z' })), b.deps);
  await handleCapture(share(picture({ id: OTHER, captured_at: '2099-06-01T00:00:00.000Z' })), b.deps);
  await handleCapture(share(link(REEL, { id: THIRD, captured_at: '2031-01-01T00:00:00.000Z' })), b.deps);
  // The server's own clock is used instead; nothing is refused, so a phone with a wrong clock loses no picture.
  assertEquals(b.tables.items.map((item) => item.captured_at), [NOW.toISOString(), NOW.toISOString(), NOW.toISOString()]);

  // A time the card could honestly send is kept: a few seconds ago, or a clock a few minutes fast.
  const b2 = await withPhone();
  await handleCapture(share(picture({ captured_at: '2026-12-24T14:59:58.000Z' })), b2.deps);
  await handleCapture(share(picture({ id: OTHER, captured_at: '2026-12-24T15:04:00.000Z' })), b2.deps);
  assertEquals(b2.tables.items.map((item) => item.captured_at), ['2026-12-24T14:59:58.000Z', '2026-12-24T15:04:00.000Z']);

  // Signed in, the app says when: a photo taken offline last week is dated last week.
  const b3 = await withPhone();
  await handleCapture(post(shot({ captured_at: '2026-12-17T09:00:00.000Z' })), b3.deps);
  assertEquals(b3.tables.items[0].captured_at, '2026-12-17T09:00:00.000Z');
});

Deno.test('review 6: a token cannot add its picture to a batch the app made', async () => {
  const b = await withPhone();
  await handleCapture(post(picture({ thumb: undefined, batch_id: BATCH })), b.deps);
  const joined = await handleCapture(share(picture({ id: OTHER, batch_id: BATCH })), b.deps);
  assertEquals([joined.status, await json(joined)], [409, { error: 'conflict' }]);
  assertEquals(b.tables.items.map((item) => item.id), [ITEM]);
  assertEquals(b.signed.length, 0);
  assertEquals(captures(b), 1);

  // Nor to a batch another phone's card made.
  b.tables.devices.push({ id: SECOND_DEVICE, user_id: USER_A, capture_token_hash: await sha256(SECOND_TOKEN), last_used_at: null });
  const b2batch = 'b0000002-0000-4000-8000-000000000000';
  assertEquals((await handleCapture(share(picture({ id: OTHER, batch_id: b2batch }), SECOND_TOKEN), b.deps)).status, 200);
  assertEquals((await handleCapture(share(picture({ id: THIRD, batch_id: b2batch })), b.deps)).status, 409);
  // The phone that started the batch goes on with it: ten photos shared together are one batch.
  assertEquals((await handleCapture(share(picture({ id: THIRD, batch_id: b2batch }), SECOND_TOKEN), b.deps)).status, 200);
  assertEquals(b.tables.items.filter((item) => item.import_batch_id === b2batch).map((item) => item.id), [OTHER, THIRD]);
});

Deno.test('review 6: “the file is there” is not heard for a file that was put there as something else than a JPEG', async () => {
  const b = await withPhone();
  await handleCapture(share(picture()), b.deps);
  for (const type of ['application/pdf', 'image/png', 'image/heic', 'text/html']) {
    b.files.add(ORIGINAL);
    b.declared.set(ORIGINAL, type);
    const said = await handleCapture(share({ action: 'uploaded', id: ITEM }), b.deps);
    assertEquals([said.status, await json(said)], [409, { error: 'not_a_picture' }], type);
  }
  assertEquals(b.tables.job_log.filter((job) => job.stage === 'ingest').length, 0);
  assertEquals(b.sqsCalls().length, 0);

  // Declared as what it is, it is queued.
  b.declared.set(ORIGINAL, 'image/jpeg');
  assertEquals((await handleCapture(share({ action: 'uploaded', id: ITEM }), b.deps)).status, 200);
  assertEquals(b.tables.job_log.filter((job) => job.stage === 'ingest').length, 1);
});

// ------------------------------------------------------------------ what still works

Deno.test('review: a link from the card is saved, sent again and settled as before', async () => {
  const b = await withPhone();
  const first = await json(await handleCapture(share(link(REEL)), b.deps));
  assertEquals([first.status, first.type], ['queued', 'reel']);
  const again = await json(await handleCapture(share(link(REEL)), b.deps));
  assertEquals([again.duplicate, again.area_ids], [true, first.area_ids]);
  const settled = await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids: [SCHOOL], note: 'For class' }), b.deps);
  assertEquals(await json(settled), { id: ITEM, area_ids: [SCHOOL] });
  assertEquals(b.tables.items[0].context_note, 'For class');
  assertEquals(captures(b), 1);
});

Deno.test('review: signed in, a settle still teaches triage each time, as the app’s own moves do', async () => {
  const b = await withPhone();
  await handleCapture(post(link(REEL)), b.deps);
  await handleCapture(post({ action: 'share_settle', id: ITEM, area_ids: [SCHOOL], note: null }), b.deps);
  await handleCapture(post({ action: 'share_settle', id: ITEM, area_ids: [SPORTS], note: null }), b.deps);
  assertEquals(b.tables.corrections.length, 2);
  assert(b.tables.corrections.every((row) => row.id !== ITEM));
});

Deno.test('review: nothing new is logged: no token, no thumbnail, no zone, no note', async () => {
  const b = await withPhone();
  b.tables.usage_daily.push({ user_id: USER_A, day: TODAY, captures: 100 });
  const lines: string[] = [];
  const original = { log: console.log, error: console.error, warn: console.warn };
  const capture = (...parts: unknown[]) => void lines.push(parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' '));
  Object.assign(console, { log: capture, error: capture, warn: capture });
  try {
    await handleCapture(share(picture({ text: 'A private note', timezone: 'Pacific/Kiritimati' })), b.deps);
    await handleCapture(share(picture({ id: OTHER, thumb: base64('EVILTHUMB') })), b.deps);
    await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids: [SCHOOL], note: 'A private note' }), b.deps);
  } finally {
    Object.assign(console, original);
  }
  const output = lines.join('\n');
  for (const secret of [CAPTURE_TOKEN, THUMB.slice(0, 40), 'EVILTHUMB', 'A private note', 'Kiritimati', TOKEN_A]) assertFalse(output.includes(secret), secret);
});

// The size the stand-in reports for a thumbnail kept by the server, so a change to the fixture shows here.
Deno.test('review: the thumbnail these tests send is the real JPEG it says it is', () => {
  assertEquals(Uint8Array.from(atob(THUMB), (char) => char.charCodeAt(0)).length, THUMB_BYTES);
});
