// M15: the share card saves a picture with the phone's capture token.
//
// The card has no session, so it cannot upload to Storage the way the app does. The server signs
// one upload address for the picture, keeps the small thumbnail the card sends along itself, and
// lets the token say "the file is there" for the picture it has just saved. Everything else the
// token could not do before, it still cannot do.
import { assert, assertEquals, assertFalse, assertStringIncludes } from '@std/assert';

import { handleCapture } from '../../capture/handler.ts';
import { backend, CAPTURE_TOKEN, FUN, ITEM, link, note, NOW, post, SCHOOL, SECRET_KEY, sha256, share, shot, SUPABASE_URL, TOKEN_A, TOKEN_B, USER_A, USER_B, withConsole } from './backend.ts';

const json = async (response: Response) => (await response.json()) as Record<string, any>;
const OTHER = '9b2f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const BATCH = 'b0000001-0000-4000-8000-000000000000';
const REEL = 'https://www.instagram.com/reel/C8onigiri/';
/** Twelve bytes, as base64: what stands for a 256-pixel JPEG here. */
const THUMB = 'c2NyaWJlLXRodW1i';
const ORIGINAL = `originals/${USER_A}/${ITEM}/original.jpg`;
const THUMB_PATH = `derived/${USER_A}/${ITEM}/thumb.jpg`;

const picture = (over: Record<string, unknown> = {}) => shot({ type: 'photo', original: { name: 'IMG_0412.jpg', mime: 'image/jpeg', bytes: 412_345, width: 1536, height: 2048 }, thumb: THUMB, ...over });

async function withPhone(options: Parameters<typeof backend>[0] = {}) {
  const b = backend(options);
  b.tables.devices.push({ id: 'd0000001-0000-4000-8000-000000000000', user_id: USER_A, capture_token_hash: await sha256(CAPTURE_TOKEN), last_used_at: null });
  return b;
}
const storageCalls = (b: ReturnType<typeof backend>) => b.calls.filter((call) => new URL(call.request.url).pathname.startsWith('/storage/v1/'));

// ------------------------------------------------------------------ create

Deno.test('capture token: the share card saves a picture, and is told where to put it', async () => {
  const b = await withPhone();
  const { result: response, output } = await withConsole(() => handleCapture(share(picture()), b.deps));
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals([body.id, body.status, body.area_ids], [ITEM, 'queued', [FUN]]);
  assertEquals(body.triage.areas[0].area_id, FUN);

  // The save is its owner's, a picture like one picked in the app, and nothing reads it before the file is there.
  const item = b.tables.items[0];
  assertEquals([item.user_id, item.type, item.original_path, item.thumb_path, item.original_mime], [USER_A, 'photo', `${USER_A}/${ITEM}/original.jpg`, `${USER_A}/${ITEM}/thumb.jpg`, 'image/jpeg']);
  assertEquals(b.tables.job_log.filter((job) => job.stage === 'ingest').length, 0);
  assertEquals(b.sqsCalls().length, 0);

  // One upload address, for this picture's own path, relative to the project's storage.
  assertEquals(b.signed, [ORIGINAL]);
  assertStringIncludes(body.upload_path, `/storage/v1/object/upload/sign/${ORIGINAL}?token=`);
  assertFalse(body.upload_path.includes(SUPABASE_URL));
  assertFalse('uploaded' in body);
  // The thumbnail is kept by the server itself, as a JPEG, under the owner's folder.
  assertEquals(b.stored.get(THUMB_PATH), { type: 'image/jpeg', bytes: 12 });

  // It counts as one of the day's captures, and the token's use is noted.
  assertEquals(b.tables.usage_daily.map((row) => [row.user_id, row.captures]), [[USER_A, 1]]);
  assertEquals(b.tables.devices[0].last_used_at, NOW.toISOString());
  // Triage saw the small picture, as it does from the app.
  assertStringIncludes(b.openaiCalls()[0].body, 'QUJDRA==');

  // No session was asked for, storage was only ever asked with the server key, and the token went nowhere.
  assertFalse(b.calls.some((call) => new URL(call.request.url).pathname === '/auth/v1/user'));
  for (const call of storageCalls(b)) {
    assertEquals(call.request.headers.get('apikey'), SECRET_KEY);
    assertStringIncludes(decodeURIComponent(new URL(call.request.url).pathname), `/${USER_A}/${ITEM}/`);
  }
  assertFalse(output.includes(CAPTURE_TOKEN));
  for (const call of b.calls) {
    assertFalse(call.request.url.includes(CAPTURE_TOKEN));
    assertFalse(call.body.includes(CAPTURE_TOKEN));
  }
});

Deno.test('capture token: a screenshot, a note about it, chosen Areas and a batch are taken as from the app', async () => {
  const b = await withPhone();
  const response = await handleCapture(share(picture({ type: 'screenshot', text: '  Friction log for my app  ', area_ids: [SCHOOL], batch_id: BATCH })), b.deps);
  assertEquals(response.status, 200);
  const item = b.tables.items[0];
  assertEquals([item.type, item.context_note, item.import_batch_id, item.hidden_in_areas], ['screenshot', 'Friction log for my app', BATCH, false]);
  assertEquals(b.tables.item_areas.map((row) => [row.area_id, row.assigned_by, row.user_id]), [[SCHOOL, 'user', USER_A]]);
  // The note reaches triage with the picture (M13).
  assertStringIncludes(b.openaiCalls()[0].body, 'Friction log for my app');
});

Deno.test('capture token: the only file it may save is a picture that comes with its thumbnail', async () => {
  const b = await withPhone();
  const refused = [
    // A PDF: the card is not offered for files.
    shot({ type: 'document', original: { name: 'a.pdf', mime: 'application/pdf', bytes: 1000 }, triage_image: undefined }),
    // A page of a save made of several photos: only the app puts photos together.
    picture({ batch_id: BATCH, context: 'Trip notes' }),
    // No thumbnail: the card cannot upload one afterwards, so the save would have none.
    picture({ thumb: undefined }),
  ];
  for (const body of refused) {
    const response = await handleCapture(share(body), b.deps);
    assertEquals(response.status, 403, JSON.stringify(body).slice(0, 80));
    assertEquals((await json(response)).error, 'not allowed with a capture token');
  }
  assertEquals(b.tables.items.length, 0);
  assertEquals(storageCalls(b).length, 0);
  assertEquals(b.openaiCalls().length, 0);
  assertEquals(b.tables.usage_daily.length, 0);
});

Deno.test('capture token: everything that is not a link, a picture or settling one is still refused', async () => {
  const b = await withPhone();
  b.tables.items.push({ id: OTHER, user_id: USER_A, type: 'note', status: 'failed', raw_text: 'x', deleted_at: null, created_at: NOW.toISOString() });
  const refused = [
    note(),
    note({ type: 'chat', text: 'You: hi\n\nChatGPT: hello' }),
    { action: 'retry', id: OTHER },
    { action: 'rewrite', id: OTHER, note: 'changed' },
    { action: 'cover', area_id: FUN },
    { action: 'refile', area_id: FUN, item_ids: [OTHER] },
    { action: 'warm' },
    { action: 'combine', id: ITEM, item_ids: [OTHER] },
    { action: 'apart', item_ids: [OTHER] },
    { action: 'moved', id: OTHER, was_area_ids: [] },
    { action: 'relation', op: 'accept', kind: 'combined', item_id: OTHER },
    { action: 'memory', kind: 'fact', id: ITEM, text: 'I live in Tokyo' },
    { action: 'tag_reminder', id: OTHER },
    { action: 'correction', kind: 'area', item_id: OTHER },
    { action: 'record_start', id: ITEM, captured_at: NOW.toISOString(), timezone: 'UTC', title: 'Lecture' },
    { action: 'record_stop', id: OTHER, duration_seconds: 10, title: 'Lecture', title_edited: false },
    { action: 'retranscribe', id: OTHER },
    // M12, which met this branch after it was written: the words of a save are not the card's to change.
    { action: 'edit', id: OTHER, edits: { dek: { text: 'changed', was: '' } } },
    { action: 'rewrite_original', id: OTHER },
  ];
  for (const body of refused) {
    const response = await handleCapture(share(body), b.deps);
    assertEquals(response.status, 403, JSON.stringify(body).slice(0, 60));
    assertEquals((await json(response)).error, 'not allowed with a capture token');
  }
  assertEquals(b.tables.items.length, 1);
  assertEquals(b.tables.job_log.length, 0);
  assertEquals(storageCalls(b).length, 0);
});

Deno.test('capture token: a picture over the day’s limit is not saved, and nothing of it is kept', async () => {
  const b = await withPhone();
  b.tables.usage_daily.push({ user_id: USER_A, day: '2026-12-24', captures: 200 });
  const response = await handleCapture(share(picture()), b.deps);
  assertEquals(response.status, 429);
  assertEquals(await json(response), { error: 'limit', limit: 'captures' });
  assertEquals(b.tables.items.length, 0);
  assertEquals(b.signed.length, 0);
  assertEquals(b.stored.size, 0);
});

Deno.test('capture token: when storage cannot be reached the card is told to try again, and the save is there for the app to finish', async () => {
  const b = await withPhone();
  b.state.storageStatus = 500;
  const { result: response } = await withConsole(() => handleCapture(share(picture()), b.deps));
  assertEquals(response.status, 503);
  assertEquals(await json(response), { error: 'try again' });
  assertEquals(b.tables.items.length, 1);
  assertEquals(b.tables.usage_daily[0].captures, 1);

  // Sent again once storage is back: the same save, counted once, and now with its address.
  b.state.storageStatus = 200;
  const again = await json(await handleCapture(share(picture()), b.deps));
  assertEquals([again.duplicate, b.tables.items.length, b.tables.usage_daily[0].captures], [true, 1, 1]);
  assertStringIncludes(again.upload_path, ORIGINAL);
  assertEquals(b.stored.get(THUMB_PATH)?.bytes, 12);
});

// ------------------------------------------------------------------ the same picture sent again

Deno.test('capture token: a picture sent again gets its address again, until the file is there', async () => {
  const b = await withPhone();
  await handleCapture(share(picture()), b.deps);

  // The answer was lost on the way: the same request, one save, the address once more.
  const again = await json(await handleCapture(share(picture()), b.deps));
  assertEquals([again.duplicate, again.area_ids, b.tables.items.length], [true, [FUN], 1]);
  assertStringIncludes(again.upload_path, ORIGINAL);
  // The thumbnail was there already: that is not an error.
  assertEquals(b.stored.size, 1);

  // The upload got through but its answer did not: there is nothing left to upload.
  b.files.add(ORIGINAL);
  const there = await json(await handleCapture(share(picture()), b.deps));
  assertEquals([there.duplicate, there.uploaded, 'upload_path' in there], [true, true, false]);

  // And once the read is queued the answer is the same, without storage being asked again.
  await handleCapture(share({ action: 'uploaded', id: ITEM }), b.deps);
  const before = storageCalls(b).length;
  const queued = await json(await handleCapture(share(picture()), b.deps));
  assertEquals([queued.uploaded, 'upload_path' in queued, storageCalls(b).length], [true, false, before]);
});

Deno.test('capture token: an older picture is not reached by sending its id again', async () => {
  const b = await withPhone();
  await handleCapture(share(picture()), b.deps);
  b.tables.items[0].created_at = new Date(NOW.getTime() - 60 * 60_000).toISOString();
  const signedBefore = b.signed.length;
  const late = await handleCapture(share(picture()), b.deps);
  assertEquals(late.status, 409);
  assertEquals(await json(late), { error: 'conflict' });
  assertEquals(b.signed.length, signedBefore);

  // A PDF the app saved a moment ago is not a picture: no answer and no address for it.
  b.tables.items.push({ id: OTHER, user_id: USER_A, type: 'document', status: 'queued', original_path: `${USER_A}/${OTHER}/original.pdf`, original_mime: 'application/pdf', triage: { summary: 'Private' }, source_url: null, deleted_at: null, created_at: NOW.toISOString() });
  const pdf = await handleCapture(share(picture({ id: OTHER })), b.deps);
  assertEquals(pdf.status, 409);
  assertEquals(b.signed.length, signedBefore);
});

// ------------------------------------------------------------------ uploaded

Deno.test('capture token: once the picture is in storage the card says so, and the read is queued once', async () => {
  const b = await withPhone();
  await handleCapture(share(picture()), b.deps);

  // Not there yet: nothing is queued.
  const early = await handleCapture(share({ action: 'uploaded', id: ITEM }), b.deps);
  assertEquals(early.status, 409);
  assertEquals(await json(early), { error: 'original_missing' });
  assertEquals(b.tables.job_log.filter((job) => job.stage === 'ingest').length, 0);

  b.files.add(ORIGINAL);
  const response = await handleCapture(share({ action: 'uploaded', id: ITEM }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { id: ITEM, status: 'queued' });
  assertEquals(b.tables.job_log.filter((job) => job.stage === 'ingest' && job.user_id === USER_A && job.item_id === ITEM).length, 1);
  assertEquals(b.sqsCalls().length, 1);

  // Whether the file is there is asked with the server key, for the path the save names: there is no session to ask with.
  const checks = storageCalls(b).filter((call) => call.request.method === 'HEAD');
  assert(checks.length >= 1);
  for (const check of checks) {
    assertEquals(decodeURIComponent(new URL(check.request.url).pathname), `/storage/v1/object/${ORIGINAL}`);
    assertEquals(check.request.headers.get('apikey'), SECRET_KEY);
  }

  // Said twice: still one read.
  assertEquals((await handleCapture(share({ action: 'uploaded', id: ITEM }), b.deps)).status, 200);
  assertEquals(b.tables.job_log.filter((job) => job.stage === 'ingest').length, 1);
});

Deno.test('capture token: “the file is there” is only heard for a picture saved in the last few minutes', async () => {
  const b = await withPhone();
  // An older picture of the owner's, a PDF and a note saved just now, and someone else's picture.
  b.tables.items.push(
    { id: OTHER, user_id: USER_A, type: 'photo', status: 'queued', original_path: `${USER_A}/${OTHER}/original.jpg`, original_mime: 'image/jpeg', deleted_at: null, created_at: new Date(NOW.getTime() - 60 * 60_000).toISOString() },
    { id: 'c0000001-0000-4000-8000-000000000000', user_id: USER_A, type: 'document', status: 'queued', original_path: `${USER_A}/c0000001-0000-4000-8000-000000000000/original.pdf`, original_mime: 'application/pdf', deleted_at: null, created_at: NOW.toISOString() },
    { id: 'c0000002-0000-4000-8000-000000000000', user_id: USER_A, type: 'note', status: 'failed', raw_text: 'x', deleted_at: null, created_at: NOW.toISOString() },
    { id: 'c0000003-0000-4000-8000-000000000000', user_id: USER_B, type: 'photo', status: 'queued', original_path: `${USER_B}/c0000003-0000-4000-8000-000000000000/original.jpg`, original_mime: 'image/jpeg', deleted_at: null, created_at: NOW.toISOString() },
  );
  for (const row of b.tables.items) if (typeof row.original_path === 'string') b.files.add(`originals/${row.original_path}`);

  assertEquals(await json(await handleCapture(share({ action: 'uploaded', id: OTHER }), b.deps)), { error: 'too_late' });
  assertEquals(await json(await handleCapture(share({ action: 'uploaded', id: 'c0000001-0000-4000-8000-000000000000' }), b.deps)), { error: 'not_a_share' });
  assertEquals(await json(await handleCapture(share({ action: 'uploaded', id: 'c0000002-0000-4000-8000-000000000000' }), b.deps)), { error: 'not_a_share' });
  assertEquals((await handleCapture(share({ action: 'uploaded', id: 'c0000003-0000-4000-8000-000000000000' }), b.deps)).status, 404);
  assertEquals(b.tables.job_log.length, 0);
  assertEquals(b.sqsCalls().length, 0);
});

Deno.test('uploaded: the app still asks storage as the person, and is not held to the card’s few minutes', async () => {
  const b = backend();
  await handleCapture(post(shot()), b.deps);
  b.tables.items[0].created_at = new Date(NOW.getTime() - 3 * 60 * 60_000).toISOString();
  b.files.add(ORIGINAL);
  const response = await handleCapture(post({ action: 'uploaded', id: ITEM }), b.deps);
  assertEquals(await json(response), { id: ITEM, status: 'queued' });
  const checks = storageCalls(b);
  assertEquals(checks.map((call) => new URL(call.request.url).pathname), [`/storage/v1/object/authenticated/${ORIGINAL}`]);
  assertEquals(checks[0].request.headers.get('authorization'), `Bearer ${TOKEN_A}`);
  // Another person's session finds nothing.
  assertEquals((await handleCapture(post({ action: 'uploaded', id: ITEM }, TOKEN_B), b.deps)).status, 404);
});

Deno.test('create: the app’s own pictures are saved as before, with no address and no thumbnail kept by the server', async () => {
  const b = backend();
  const body = await json(await handleCapture(post(picture()), b.deps));
  assertEquals([body.status, 'upload_path' in body, 'uploaded' in body], ['queued', false, false]);
  assertEquals(storageCalls(b).length, 0);
  assertEquals(b.stored.size, 0);
  // Sent twice: answered from what is stored, still without one.
  const again = await json(await handleCapture(post(picture()), b.deps));
  assertEquals([again.duplicate, 'upload_path' in again], [true, false]);
  assertEquals(storageCalls(b).length, 0);
});

// ------------------------------------------------------------------ share_settle

Deno.test('share_settle: the card’s chips and note settle a picture as they settle a link', async () => {
  const b = await withPhone();
  await handleCapture(share(picture()), b.deps);
  const response = await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids: [SCHOOL], note: '  For class  ' }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { id: ITEM, area_ids: [SCHOOL] });
  assertEquals(b.tables.item_areas.map((row) => [row.area_id, row.assigned_by, row.user_id]), [[SCHOOL, 'user', USER_A]]);
  // The note is marked as new, so the read that follows files by it (M13).
  assertEquals([b.tables.items[0].context_note, b.tables.items[0].note_changed], ['For class', true]);
  assertEquals(b.tables.corrections.map((row) => [row.kind, row.before, row.after]), [['area', { areas: ['Fun'] }, { areas: ['School'] }]]);
});

Deno.test('share_settle: still only a link or a picture, and only one saved in the last few minutes', async () => {
  const b = await withPhone();
  b.tables.items.push(
    { id: OTHER, user_id: USER_A, type: 'note', status: 'ready', raw_text: 'A note', source_url: null, deleted_at: null, created_at: NOW.toISOString() },
    { id: 'c0000001-0000-4000-8000-000000000000', user_id: USER_A, type: 'document', status: 'ready', original_path: `${USER_A}/c0000001-0000-4000-8000-000000000000/original.pdf`, original_mime: 'application/pdf', source_url: null, deleted_at: null, created_at: NOW.toISOString() },
  );
  for (const id of [OTHER, 'c0000001-0000-4000-8000-000000000000']) {
    const response = await handleCapture(share({ action: 'share_settle', id, area_ids: [FUN], note: 'mine' }), b.deps);
    assertEquals(response.status, 409, id);
    assertEquals((await json(response)).error, 'not_a_link');
  }
  await handleCapture(share(picture()), b.deps);
  b.tables.items.find((item) => item.id === ITEM)!.created_at = new Date(NOW.getTime() - 60 * 60_000).toISOString();
  const late = await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids: [SCHOOL], note: 'late' }), b.deps);
  assertEquals(await json(late), { error: 'too_late' });
  assertEquals(b.tables.item_areas.map((row) => row.area_id), [FUN]);
  assertEquals(b.tables.items.filter((item) => item.context_note).length, 0);
});

// ------------------------------------------------------------------ whose rows

Deno.test('capture token: a picture never reaches another person’s rows or folder', async () => {
  const b = await withPhone();
  const theirs = b.tables.areas.find((area) => area.user_id === USER_B)!;
  b.tables.items.push({ id: OTHER, user_id: USER_B, type: 'photo', status: 'queued', original_path: `${USER_B}/${OTHER}/original.jpg`, original_mime: 'image/jpeg', deleted_at: null, created_at: NOW.toISOString() });

  // Their save's id cannot be taken over to get an address into their folder.
  const clash = await handleCapture(share(picture({ id: OTHER })), b.deps);
  assertEquals(clash.status, 409);
  assertEquals(b.signed.length, 0);
  assertEquals(b.stored.size, 0);

  // Their Area is neither shown to the model nor accepted as a choice.
  await handleCapture(share(picture({ area_ids: [theirs.id] })), b.deps);
  assertFalse(b.openaiCalls().some((call) => call.body.includes('Secret Plans')));
  assertFalse(b.tables.item_areas.some((row) => row.area_id === theirs.id));
  for (const path of [...b.signed, ...b.stored.keys()]) assertEquals(path.split('/')[1], USER_A);
  assert(b.tables.items.filter((item) => item.id !== OTHER).every((item) => item.user_id === USER_A));
});

Deno.test('capture token: a link is still saved, settled and answered as before', async () => {
  const b = await withPhone();
  const body = await json(await handleCapture(share(link(REEL)), b.deps));
  assertEquals([body.status, body.type, 'upload_path' in body, 'uploaded' in body], ['queued', 'reel', false, false]);
  assertEquals(storageCalls(b).length, 0);
  // "The file is there" means nothing for a link.
  assertEquals(await json(await handleCapture(share({ action: 'uploaded', id: ITEM }), b.deps)), { error: 'not_a_share' });
  assertEquals(b.tables.job_log.filter((job) => job.stage === 'ingest').length, 1);
});

Deno.test('capture: nothing of a shared picture is logged', async () => {
  const b = await withPhone();
  b.state.storageStatus = 500;
  const { output } = await withConsole(async () => {
    await handleCapture(share(picture({ text: 'A private note about this picture' })), b.deps);
    await handleCapture(share({ action: 'uploaded', id: ITEM }), b.deps);
  });
  for (const secret of [CAPTURE_TOKEN, THUMB, 'QUJDRA==', 'A private note', 'IMG_0412', SECRET_KEY]) assertFalse(output.includes(secret), secret);
});
