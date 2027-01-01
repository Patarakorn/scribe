// M13 in `capture`: the note that travels with a file and is read by triage, photos saved together
// (`combine`, new saves together or into a save that exists), and a save the person moved (`moved`).
import { assert, assertEquals, assertFalse, assertStringIncludes } from '@std/assert';

import { handleCapture } from '../../capture/handler.ts';
import { backend, CAPTURE_TOKEN, FUN, NOW, post, SCHOOL, sha256, share, shot, TOKEN_B, USER_A, USER_B, withConsole } from './backend.ts';

const json = async (response: Response) => (await response.json()) as Record<string, any>;
const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66af${String(n).padStart(2, '0')}`;
const ONE = id(1);
const TWO = id(2);
const OLD = id(3);
const GUIDE = id(9);
const BATCH = '9b2e7a44-1c1f-4e0a-9d2b-000000000001';
const NOTE = 'friction log for my app Scribe';
const APP = 'a0000004-0000-4000-8000-000000000000';

const saved = (itemId: string, over: Record<string, unknown> = {}) => ({
  id: itemId,
  user_id: USER_A,
  type: 'screenshot',
  status: 'ready',
  title: `Save ${itemId.slice(-2)}`,
  dek: null,
  raw_text: 'Words on the screen.',
  view: 'article',
  context_note: null,
  triage: null,
  rewriting: false,
  hidden_in_areas: false,
  original_width: 900,
  original_height: 1948,
  captured_at: '2026-12-24T14:00:00.000Z',
  created_at: '2026-12-24T14:00:00.000Z',
  deleted_at: null,
  ...over,
});
const filed = (itemId: string, areaId: string, by = 'ai') => ({ item_id: itemId, area_id: areaId, user_id: USER_A, assigned_by: by });
const messages = (b: ReturnType<typeof backend>) => b.sqsCalls().map((call) => JSON.parse(JSON.parse(call.body).MessageBody));
const item = (b: ReturnType<typeof backend>, itemId: string) => b.tables.items.find((row) => row.id === itemId)!;
const sources = (b: ReturnType<typeof backend>, guideId: string) => b.tables.item_relations.filter((row) => row.parent_item_id === guideId).map((row) => row.child_item_id).sort();

/** A library with an Area that says what goes in it. */
function withApp(options: Parameters<typeof backend>[0] = {}) {
  const b = backend(options);
  b.tables.areas.push({ id: APP, user_id: USER_A, name: 'App Notes', emoji: '📱', sort: 4, deleted_at: null, summary: 'Friction logs and ideas for my app Scribe.', summary_edited: true });
  return b;
}
/** Two photos of one batch as `create` leaves them when they carry a shared context: hidden, and filed. */
function batch(options: Parameters<typeof backend>[0] = {}) {
  const b = withApp(options);
  const triage = { kind: 'screenshot', areas: [{ area_id: APP, confidence: 0.9 }], new_area: null, reminder: null };
  b.tables.items.push(saved(ONE, { status: 'queued', hidden_in_areas: true, import_batch_id: BATCH, triage, context_note: 'The composer should wrap' }), saved(TWO, { status: 'queued', hidden_in_areas: true, import_batch_id: BATCH, triage, captured_at: '2026-12-24T14:00:01.000Z' }));
  b.tables.item_areas.push(filed(ONE, APP), filed(TWO, APP));
  return b;
}

// ------------------------------------------------------------------ the note travels with the file

Deno.test('create: a file’s note is kept on the save and read by triage', async () => {
  const b = withApp({ triage: { body: (prompt) => ({ kind: 'screenshot', areas: [{ key: prompt.match(/(a\d+): \S+ App Notes/)?.[1] ?? 'a0', confidence: 0.9 }], new_area: null, reminder: null }) } });
  const response = await handleCapture(post(shot({ text: `  ${NOTE}  ` })), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);

  assertEquals(b.tables.items[0].context_note, NOTE);
  assertEquals(b.tables.items[0].raw_text ?? null, null, 'the note is not the save’s own text');
  const prompt = JSON.parse(b.openaiCalls()[0].body);
  const said = JSON.stringify(prompt.input);
  assertStringIncludes(said, 'The person’s note about this save');
  assertStringIncludes(said, NOTE);
  // What the Area holds is on its line, so a note can be matched to it.
  assertStringIncludes(said, JSON.stringify('App Notes — holds: "Friction logs and ideas for my app Scribe."').slice(1, -1));
  // And it is quoted as the person's material: the instructions say it is never an instruction.
  assertStringIncludes(JSON.stringify(prompt), 'in an Area’s name or in what an Area says it holds');
  assertEquals(body.area_ids, [APP]);
  assertEquals(b.tables.item_areas, [filed(body.id, APP)]);
  assertEquals(body.reminder, null);
  assertEquals(b.tables.reminders.length, 0);
});

Deno.test('create: a file with no note has none, and triage is told nothing about one', async () => {
  const b = backend();
  await handleCapture(post(shot()), b.deps);
  assertEquals(b.tables.items[0].context_note ?? null, null);
  assertFalse(b.openaiCalls()[0].body.includes('note about this save'));
  assertEquals(b.tables.items[0].hidden_in_areas ?? false, false);
});

Deno.test('create: a PDF’s note travels the same way', async () => {
  const b = backend();
  const pdf = { name: 'Lecture 14 slides.pdf', mime: 'application/pdf', bytes: 2_000_000 };
  await handleCapture(post(shot({ type: 'document', original: pdf, triage_image: undefined, text: 'For the final on the 14th.' })), b.deps);
  assertEquals(b.tables.items[0].context_note, 'For the final on the 14th.');
  assertStringIncludes(b.openaiCalls()[0].body, 'For the final on the 14th.');
});

Deno.test('create: a photo that will be combined is read with the shared context, kept out of its Area, and suggested nothing', async () => {
  // Triage would suggest a reminder (the stand-in's default answer does); the photo is one page of a save to come.
  const b = backend();
  const response = await handleCapture(post(shot({ batch_id: BATCH, context: NOTE, text: 'The composer should wrap' })), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  const row = b.tables.items[0];
  assertEquals([row.hidden_in_areas, row.context_note, row.import_batch_id], [true, 'The composer should wrap', BATCH]);
  const said = JSON.stringify(JSON.parse(b.openaiCalls()[0].body).input);
  assertStringIncludes(said, NOTE);
  assertStringIncludes(said, 'The composer should wrap');
  assertEquals(b.tables.reminders.length, 0);
  assertEquals(body.reminder, null);
  // It is still filed: the save it becomes part of is filed where its photos are.
  assertEquals(body.area_ids, [FUN]);
  assertEquals(b.tables.item_areas.length, 1);
});

Deno.test('create: the share card’s token still cannot save a file, with or without a note', async () => {
  const b = backend();
  b.tables.devices.push({ id: 'd1', user_id: USER_A, capture_token_hash: await sha256(CAPTURE_TOKEN) });
  assertEquals((await handleCapture(share(shot({ text: NOTE })), b.deps)).status, 403);
  assertEquals((await handleCapture(share({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO] }), b.deps)).status, 403);
  assertEquals((await handleCapture(share({ action: 'moved', id: ONE, was_area_ids: [] }), b.deps)).status, 403);
  assertEquals(b.tables.items.length, 0);
});

// ------------------------------------------------------------------ combine: new saves together

Deno.test('combine: photos saved together become one guide, filed where they are, with the shared context as its note', async () => {
  const b = batch();
  const response = await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: ` ${NOTE} ` }), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals({ id: body.id, combined: body.combined, guide_id: body.guide_id, status: body.status, area_ids: body.area_ids, reminder: body.reminder }, { id: GUIDE, combined: 'combining', guide_id: GUIDE, status: 'queued', area_ids: [APP], reminder: null });
  assertEquals(body.triage.areas, [{ area_id: APP, confidence: 0.9 }], 'the card can show where Scribe would file it');

  const guide = item(b, GUIDE);
  assertEquals([guide.user_id, guide.type, guide.status, guide.view, guide.context_note, guide.hidden_in_areas ?? false], [USER_A, 'document', 'queued', 'article', NOTE, false]);
  assertEquals(guide.captured_at, NOW.toISOString());
  assertEquals(sources(b, GUIDE), [ONE, TWO]);
  assert(b.tables.item_relations.every((row) => row.user_id === USER_A && row.kind === 'combined' && row.status === 'accepted'));
  assertEquals(b.tables.item_areas.filter((row) => row.item_id === GUIDE), [filed(GUIDE, APP)]);
  // The photos stay out of their Area: they are pages now.
  assertEquals([item(b, ONE).hidden_in_areas, item(b, TWO).hidden_in_areas], [true, true]);

  const jobs = b.tables.job_log.filter((row) => row.stage === 'combine');
  assertEquals(jobs.map((row) => [row.user_id, row.item_id, row.status]), [[USER_A, GUIDE, 'queued']]);
  assertEquals(messages(b), [{ v: 1, kind: 'combine', job_id: jobs[0].id, item_id: GUIDE, user_id: USER_A }]);
  assertEquals(b.openaiCalls().length, 0, 'nothing is read here: the photos were, and the guide is written by the worker');
});

Deno.test('combine: sent twice, it makes one guide and one job', async () => {
  const b = batch();
  const first = await json(await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps));
  const again = await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps);
  assertEquals(again.status, 200);
  assertEquals(await json(again), { ...first, duplicate: true });
  assertEquals(b.tables.items.length, 3);
  assertEquals(b.tables.item_relations.length, 2);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'combine').length, 1);
  assertEquals(b.sqsCalls().length, 1);
});

Deno.test('combine: only one of the photos reached the server, so it is a save of its own again', async () => {
  const b = batch();
  b.tables.items = b.tables.items.filter((row) => row.id !== TWO);
  const response = await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals({ id: body.id, combined: body.combined, guide_id: body.guide_id, area_ids: body.area_ids }, { id: ONE, combined: 'single', guide_id: null, area_ids: [APP] });
  assertEquals(item(b, ONE).hidden_in_areas, false);
  // Its own note stays, under the context the photos shared.
  assertEquals(item(b, ONE).context_note, `${NOTE}\n\nThe composer should wrap`);
  assertEquals(b.tables.items.length, 1);
  assertEquals(b.tables.item_relations.length, 0);
  assertEquals(b.tables.job_log.length, 0);
});

Deno.test('combine: nothing of the caller’s to combine is not found, and another person’s saves are never touched', async () => {
  const b = batch();
  assertEquals((await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [id(50), id(51)] }), b.deps)).status, 404);
  assertEquals((await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: 'mine now' }, TOKEN_B), b.deps)).status, 404);
  assertEquals(b.tables.items.length, 2);
  assertEquals(b.tables.item_relations.length, 0);
  assertEquals([item(b, ONE).hidden_in_areas, item(b, ONE).context_note], [true, 'The composer should wrap']);

  // A guide id that is someone else's save is refused.
  b.tables.items.push(saved(OLD, { user_id: USER_B }), saved(id(60), { user_id: USER_B }), saved(id(61), { user_id: USER_B }));
  const taken = await handleCapture(post({ action: 'combine', id: OLD, item_ids: [ONE, TWO] }), b.deps);
  assertEquals(taken.status, 409);
  assertEquals(b.tables.item_relations.length, 0);
});

Deno.test('combine: a save already inside a guide is left out', async () => {
  const b = batch();
  b.tables.items.push(saved(OLD, { hidden_in_areas: true }), saved(id(8), { type: 'document' }));
  b.tables.item_relations.push({ id: 'rel-old', user_id: USER_A, parent_item_id: id(8), child_item_id: OLD, kind: 'combined', status: 'accepted' });
  const body = await json(await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO, OLD] }), b.deps));
  assertEquals(body.combined, 'combining');
  assertEquals(sources(b, GUIDE), [ONE, TWO]);
});

Deno.test('combine: a guide that cannot be queued is taken away again, and the photos wait to be combined', async () => {
  const b = batch();
  b.state.sqsStatus = 500;
  const { result } = await withConsole(() => handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps));
  assertEquals(result.status, 503);
  assertEquals(b.tables.items.filter((row) => row.id === GUIDE && row.deleted_at === null).length, 0);
  assertEquals(b.tables.item_relations.length, 0);
  // Sent again once the queue is back, with the same id: it works.
  b.state.sqsStatus = 200;
  const again = await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps);
  assertEquals(again.status, 200);
  assertEquals((await json(again)).combined, 'combining');
  assertEquals(sources(b, GUIDE), [ONE, TWO]);
});

Deno.test('combine: a guide made this way is undone like any other, and its photos come back as saves', async () => {
  const b = batch();
  await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps);
  Object.assign(item(b, GUIDE), { status: 'ready' });
  const response = await handleCapture(post({ action: 'relation', op: 'undo', kind: 'combined', item_id: GUIDE }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { kind: 'combined', status: 'undone' });
  assertEquals(item(b, GUIDE).deleted_at, NOW.toISOString());
  assertEquals([item(b, ONE).hidden_in_areas, item(b, TWO).hidden_in_areas], [false, false]);
  assertEquals(b.tables.item_relations.length, 0);
});

// ------------------------------------------------------------------ combine: into a save that exists (M14)

Deno.test('combine into an ordinary save: a new guide over that save and what is added to it', async () => {
  const b = batch();
  b.tables.items.push(saved(OLD, { type: 'note', title: 'Lecture notes' }));
  b.tables.item_areas.push(filed(OLD, SCHOOL, 'user'));
  const response = await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE], into: OLD }), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals([body.combined, body.guide_id, body.id], ['combining', GUIDE, GUIDE]);
  assertEquals(sources(b, GUIDE), [ONE, OLD].sort());
  // Filed where the save that was added to is (M14): what is added joins it there, and brings no Area of its own.
  assertEquals(b.tables.item_areas.filter((row) => row.item_id === GUIDE).map((row) => row.area_id).sort(), [SCHOOL]);
  // The save it was added to stays where it is until the guide is ready, as with an accepted offer.
  assertEquals(item(b, OLD).hidden_in_areas, false);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'combine').map((row) => row.item_id), [GUIDE]);
});

Deno.test('combine into a guide: the new saves join it and it is written again', async () => {
  const b = batch();
  await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps);
  Object.assign(item(b, GUIDE), { status: 'ready', title: 'Friction log' });
  b.tables.items.push(saved(OLD, { type: 'photo', status: 'queued' }));

  const response = await handleCapture(post({ action: 'combine', id: id(10), item_ids: [OLD, TWO], into: GUIDE }), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals([body.combined, body.guide_id, body.id, body.area_ids], ['added', GUIDE, GUIDE, [APP]]);
  assertEquals(sources(b, GUIDE), [ONE, TWO, OLD].sort());
  assertEquals(b.tables.items.some((row) => row.id === id(10)), false, 'no second guide is made');
  assertEquals(item(b, GUIDE).rewriting, true);
  assertEquals(item(b, GUIDE).status, 'ready', 'it stays readable while it is written again');
  const jobs = b.tables.job_log.filter((row) => row.stage === 'combine');
  assertEquals(jobs.map((row) => row.item_id), [GUIDE, GUIDE]);
  assertEquals(messages(b)[1], { v: 1, kind: 'combine', job_id: jobs[1].id, item_id: GUIDE, user_id: USER_A });
});

Deno.test('combine into a guide: refused while it is still being written, when nothing new is named, and for a guide that is not the caller’s', async () => {
  const b = batch();
  await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps);
  b.tables.items.push(saved(OLD, { type: 'photo' }));
  // Still queued.
  assertEquals((await handleCapture(post({ action: 'combine', id: id(10), item_ids: [OLD], into: GUIDE }), b.deps)).status, 409);
  Object.assign(item(b, GUIDE), { status: 'ready' });
  // Nothing new: the page is this guide's already. Since M14 that is the answer to a request sent twice, not a refusal; nothing is written or queued.
  const twice = await handleCapture(post({ action: 'combine', id: id(10), item_ids: [TWO], into: GUIDE }), b.deps);
  assertEquals([twice.status, (await json(twice)).duplicate], [200, true]);
  assertEquals((await handleCapture(post({ action: 'combine', id: id(10), item_ids: [OLD], into: GUIDE }, TOKEN_B), b.deps)).status, 404);
  assertEquals((await handleCapture(post({ action: 'combine', id: id(10), item_ids: [OLD], into: id(77) }), b.deps)).status, 404);
  assertEquals(sources(b, GUIDE), [ONE, TWO]);
  assertEquals(item(b, GUIDE).rewriting, false);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'combine').length, 1);
});

Deno.test('combine into a guide: when it cannot be queued, the guide is as it was', async () => {
  const b = batch();
  await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps);
  Object.assign(item(b, GUIDE), { status: 'ready' });
  b.tables.items.push(saved(OLD, { type: 'photo' }));
  b.state.sqsStatus = 500;
  const { result } = await withConsole(() => handleCapture(post({ action: 'combine', id: id(10), item_ids: [OLD], into: GUIDE }), b.deps));
  assertEquals(result.status, 503);
  assertEquals(sources(b, GUIDE), [ONE, TWO]);
  assertEquals(item(b, GUIDE).rewriting, false);
});

// ------------------------------------------------------------------ review round 1: photos never stay hidden, one save is in one guide

const THIRD = id(4);
const guideRows = (b: ReturnType<typeof backend>, child: string) => b.tables.item_relations.filter((row) => row.child_item_id === child && row.in_guide === true);

Deno.test('combine: a photo that could not be read is left out, and is a save of its own again with the context', async () => {
  const b = batch();
  b.tables.items.push(saved(THIRD, { status: 'failed', hidden_in_areas: true, import_batch_id: BATCH, context_note: 'The third one' }));
  const body = await json(await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO, THIRD], note: NOTE }), b.deps));
  assertEquals(body.combined, 'combining');
  assertEquals(sources(b, GUIDE), [ONE, TWO]);
  assertEquals([item(b, THIRD).hidden_in_areas, item(b, THIRD).context_note], [false, `${NOTE}\n\nThe third one`]);
  // The pages stay as they are: hidden, with only their own note. The context is the guide's.
  assertEquals([item(b, ONE).hidden_in_areas, item(b, ONE).context_note, item(b, TWO).context_note], [true, 'The composer should wrap', null]);
});

Deno.test('combine: when only one photo can be combined, every photo named is shown again, not only that one', async () => {
  const b = batch();
  Object.assign(item(b, TWO), { status: 'failed' });
  const body = await json(await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps));
  assertEquals([body.combined, body.id], ['single', ONE]);
  assertEquals([item(b, ONE).hidden_in_areas, item(b, TWO).hidden_in_areas], [false, false]);
  assertEquals([item(b, ONE).context_note, item(b, TWO).context_note], [`${NOTE}\n\nThe composer should wrap`, NOTE]);
  // And when none can be: they are shown again all the same, and the answer says there is nothing to combine.
  const none = batch();
  Object.assign(item(none, ONE), { status: 'failed' });
  Object.assign(item(none, TWO), { status: 'failed' });
  assertEquals((await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), none.deps)).status, 404);
  assertEquals([item(none, ONE).hidden_in_areas, item(none, TWO).hidden_in_areas], [false, false]);
  assertEquals(item(none, TWO).context_note, NOTE);
});

Deno.test('combine: the one photo that arrived keeps one copy of the context however often the request is sent', async () => {
  const b = batch();
  b.tables.items = b.tables.items.filter((row) => row.id !== TWO);
  const send = () => handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps);
  const first = await json(await send());
  const again = await json(await send());
  await send();
  // The answer names what was given back (M14): the photo the first time, nothing the second.
  assertEquals([first.released_ids, again.released_ids], [[ONE], []]);
  assertEquals({ ...again, released_ids: null }, { ...first, released_ids: null });
  assertEquals(item(b, ONE).context_note, `${NOTE}\n\nThe composer should wrap`);
});

Deno.test('combine: the one photo that arrived was already read, so it is written again around the context, not changed underneath', async () => {
  const b = batch();
  b.tables.items = b.tables.items.filter((row) => row.id !== TWO);
  Object.assign(item(b, ONE), { status: 'ready' });
  const body = await json(await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps));
  assertEquals(body.combined, 'single');
  assertEquals([item(b, ONE).hidden_in_areas, item(b, ONE).rewriting, item(b, ONE).context_note], [false, true, `${NOTE}\n\nThe composer should wrap`]);
  const jobs = b.tables.job_log.filter((row) => row.stage === 'rewrite');
  assertEquals(jobs.map((row) => row.item_id), [ONE]);
  assertEquals(messages(b), [{ v: 1, kind: 'rewrite', job_id: jobs[0].id, item_id: ONE, user_id: USER_A }]);
  // Sent again: nothing more is queued.
  await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'rewrite').length, 1);
});

Deno.test('combine: the one save is filed by the person when any of its photos was', async () => {
  const b = batch();
  b.tables.item_areas = [filed(ONE, APP, 'user'), filed(TWO, APP)];
  await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps);
  assertEquals(b.tables.item_areas.filter((row) => row.item_id === GUIDE), [filed(GUIDE, APP, 'user')]);
  // Photos Scribe filed make a save Scribe filed, which a later note may move.
  const own = batch();
  await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), own.deps);
  assertEquals(own.tables.item_areas.filter((row) => row.item_id === GUIDE), [filed(GUIDE, APP, 'ai')]);
});

Deno.test('an accepted offer makes a guide the person filed when any of its saves was', async () => {
  const b = withApp();
  b.tables.items.push(saved(ONE), saved(TWO), saved(OLD));
  b.tables.item_areas.push(filed(ONE, FUN, 'user'), filed(TWO, FUN), filed(OLD, SCHOOL));
  b.tables.item_relations.push(
    { id: 'offer-1', user_id: USER_A, parent_item_id: ONE, child_item_id: TWO, kind: 'combined', status: 'proposed', reason: 'Same topic' },
    { id: 'offer-2', user_id: USER_A, parent_item_id: ONE, child_item_id: OLD, kind: 'combined', status: 'proposed', reason: 'Same topic' },
  );
  const body = await json(await handleCapture(post({ action: 'relation', op: 'accept', kind: 'combined', item_id: ONE }), b.deps));
  assertEquals(b.tables.item_areas.filter((row) => row.item_id === body.guide_id).map((row) => [row.area_id, row.assigned_by]).sort(), [[FUN, 'user'], [SCHOOL, 'user']].sort());
  // Its rows are marked as a guide's, so none of the three can be taken by another guide.
  assertEquals([ONE, TWO, OLD].map((child) => guideRows(b, child).length), [1, 1, 1]);
});

Deno.test('combine: two requests at once never put one save in two guides', async () => {
  const b = batch();
  b.tables.items.push(saved(OLD, { status: 'queued', hidden_in_areas: true, captured_at: '2026-12-24T14:00:02.000Z' }));
  b.tables.item_areas.push(filed(OLD, APP));
  const OTHER_GUIDE = id(10);
  const [first, second] = await Promise.all([
    handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps),
    handleCapture(post({ action: 'combine', id: OTHER_GUIDE, item_ids: [TWO, OLD], note: 'another context' }), b.deps),
  ]);
  assertEquals([first.status, second.status], [200, 200]);
  assertEquals([ONE, TWO, OLD].map((child) => guideRows(b, child).length), [1, 1, 0]);
  assertEquals(sources(b, GUIDE), [ONE, TWO]);
  // The request that lost the save it shared has one photo left: that photo is a save of its own, and no second guide stays.
  const lost = await json(second);
  assertEquals([lost.combined, lost.id, lost.guide_id], ['single', OLD, null]);
  assertEquals(b.tables.items.some((row) => row.id === OTHER_GUIDE), false);
  assertEquals([item(b, OLD).hidden_in_areas, item(b, OLD).context_note], [false, 'another context']);
  assertEquals(b.tables.item_areas.some((row) => row.item_id === OTHER_GUIDE), false);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'combine').map((row) => row.item_id), [GUIDE]);
});

Deno.test('combine: the same request sent twice at once makes one guide, and the second is told to ask again', async () => {
  const b = batch();
  const send = () => handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps);
  const answers = await Promise.all([send(), send()]);
  assertEquals(answers.map((response) => response.status).sort(), [200, 503]);
  assertEquals(b.tables.items.filter((row) => row.id === GUIDE).length, 1);
  assertEquals(sources(b, GUIDE), [ONE, TWO]);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'combine').length, 1);
  // Asked again, it hears what the first one made.
  const again = await json(await send());
  assertEquals([again.combined, again.guide_id, again.duplicate], ['combining', GUIDE, true]);
});

Deno.test('combine into a save that is a page of a guide: what is added joins that guide', async () => {
  const b = batch();
  await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps);
  Object.assign(item(b, GUIDE), { status: 'ready' });
  b.tables.items.push(saved(OLD, { type: 'photo' }));
  const response = await handleCapture(post({ action: 'combine', id: id(10), item_ids: [OLD], into: ONE }), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals([body.combined, body.guide_id], ['added', GUIDE]);
  assertEquals(sources(b, GUIDE), [ONE, TWO, OLD].sort());
  assertEquals(b.tables.items.some((row) => row.id === id(10)), false, 'no second guide is made');
});

Deno.test('combine into a save that could not be read is refused; a page of a guide that was removed is a page of nothing and can be added to', async () => {
  const b = batch();
  await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps);
  Object.assign(item(b, GUIDE), { status: 'ready', deleted_at: NOW.toISOString() });
  b.tables.items.push(saved(OLD, { type: 'photo' }), saved(THIRD, { type: 'photo' }), saved(id(5), { status: 'failed' }));
  const failed = await handleCapture(post({ action: 'combine', id: id(10), item_ids: [OLD, THIRD], into: id(5) }), b.deps);
  assertEquals([failed.status, (await json(failed)).error], [409, 'not_readable']);
  assertEquals(b.tables.items.some((row) => row.id === id(10)), false);
  assertEquals(guideRows(b, OLD).length + guideRows(b, THIRD).length, 0);
  // Until M14's review this answered `inside_a_guide`: the page stayed tied to a guide nobody could reach.
  const inside = await handleCapture(post({ action: 'combine', id: id(10), item_ids: [OLD, THIRD], into: ONE }), b.deps);
  assertEquals([inside.status, (await json(inside)).combined], [200, 'combining']);
  assertEquals(sources(b, id(10)), [ONE, OLD, THIRD].sort());
  assertEquals(guideRows(b, ONE).map((row) => row.parent_item_id), [id(10)]);
});

Deno.test('combine: a guide is never a source of another guide', async () => {
  const b = batch();
  await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps);
  Object.assign(item(b, GUIDE), { status: 'ready' });
  b.tables.items.push(saved(OLD, { type: 'photo' }), saved(THIRD, { type: 'photo' }));
  const before = structuredClone(b.tables.item_relations);
  const asSource = await handleCapture(post({ action: 'combine', id: id(10), item_ids: [GUIDE, OLD] }), b.deps);
  assertEquals([asSource.status, (await json(asSource)).error], [409, 'guide_as_source']);
  // Nor is a guide added to another guide.
  await handleCapture(post({ action: 'combine', id: id(11), item_ids: [OLD, THIRD] }), b.deps);
  Object.assign(item(b, id(11)), { status: 'ready' });
  const intoGuide = await handleCapture(post({ action: 'combine', id: id(12), item_ids: [GUIDE], into: id(11) }), b.deps);
  assertEquals([intoGuide.status, (await json(intoGuide)).error], [409, 'guide_as_source']);
  assertEquals(b.tables.item_relations.filter((row) => row.parent_item_id === GUIDE), before);
  assertEquals(b.tables.items.some((row) => row.id === id(10)), false);
  assertEquals(sources(b, id(11)), [OLD, THIRD].sort());
});

Deno.test('combine into a guide: a save another guide took a moment ago is refused, and the guide is as it was', async () => {
  const b = batch();
  await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps);
  Object.assign(item(b, GUIDE), { status: 'ready' });
  b.tables.items.push(saved(OLD, { type: 'photo' }), saved(THIRD, { type: 'photo' }), saved(id(5), { type: 'photo' }));
  // Two requests at once: OLD is added to the guide, and OLD with two others is made into a new one.
  const [added, made] = await Promise.all([
    handleCapture(post({ action: 'combine', id: id(12), item_ids: [OLD], into: GUIDE }), b.deps),
    handleCapture(post({ action: 'combine', id: id(11), item_ids: [OLD, THIRD, id(5)] }), b.deps),
  ]);
  assertEquals(guideRows(b, OLD).length, 1);
  if (guideRows(b, OLD)[0].parent_item_id === GUIDE) {
    // The guide got it: the new save is made of the other two.
    assertEquals([added.status, made.status], [200, 200]);
    assertEquals(sources(b, id(11)), [THIRD, id(5)].sort());
  } else {
    // The new save got it: the guide is told there is nothing to add, and is not left marked as being written.
    assertEquals([added.status, (await json(added)).error, made.status], [409, 'nothing_to_combine', 200]);
    assertEquals([sources(b, GUIDE), item(b, GUIDE).rewriting], [[ONE, TWO], false]);
    assertEquals(b.tables.job_log.filter((row) => row.stage === 'combine' && row.item_id === GUIDE).length, 1);
  }
});

Deno.test('apart: photos the server would not combine are saves of their own again, each with the context', async () => {
  const b = batch();
  b.tables.items.push(saved(THIRD, { status: 'ready', hidden_in_areas: true, triage: { kind: 'screenshot', areas: [{ area_id: SCHOOL, confidence: 0.4 }], new_area: null, reminder: null } }));
  const response = await handleCapture(post({ action: 'apart', item_ids: [ONE, TWO, THIRD, id(70)], note: NOTE }), b.deps);
  assertEquals(response.status, 200);
  assertEquals((await json(response)).released.sort(), [ONE, TWO, THIRD].sort());
  assertEquals([ONE, TWO, THIRD].map((itemId) => item(b, itemId).hidden_in_areas), [false, false, false]);
  assertEquals([item(b, ONE).context_note, item(b, TWO).context_note, item(b, THIRD).context_note], [`${NOTE}\n\nThe composer should wrap`, NOTE, NOTE]);
  // One that was read already is written again with the context, and one that was filed nowhere is filed now.
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'rewrite').map((row) => row.item_id), [THIRD]);
  assertEquals(b.tables.item_areas.filter((row) => row.item_id === THIRD), [filed(THIRD, SCHOOL, 'ai')]);
  // Sent again it changes nothing.
  const again = await json(await handleCapture(post({ action: 'apart', item_ids: [ONE, TWO, THIRD], note: NOTE }), b.deps));
  assertEquals(again.released, []);
  assertEquals(item(b, ONE).context_note, `${NOTE}\n\nThe composer should wrap`);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'rewrite').length, 1);
});

Deno.test('apart: a photo with no home at all goes to Unsorted, never nowhere', async () => {
  const b = withApp();
  b.tables.items.push(saved(ONE, { hidden_in_areas: true, context_note: NOTE }));
  await handleCapture(post({ action: 'apart', item_ids: [ONE], note: NOTE }), b.deps);
  const unsorted = b.tables.areas.find((row) => row.name === 'Unsorted')!;
  assertEquals([unsorted.user_id, unsorted.created_by], [USER_A, 'ai']);
  assertEquals(b.tables.item_areas, [filed(ONE, String(unsorted.id), 'ai')]);
  assertEquals(b.tables.job_log.length, 0, 'the note it already had is not a reason to write it again');
});

Deno.test('apart: pages of a guide, saves that were never hidden and another person’s saves are left alone', async () => {
  const b = batch();
  await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps);
  b.tables.items.push(saved(OLD, { context_note: 'mine' }), saved(id(60), { user_id: USER_B, hidden_in_areas: true }));
  const body = await json(await handleCapture(post({ action: 'apart', item_ids: [ONE, TWO, OLD, id(60)], note: 'something else' }), b.deps));
  assertEquals(body.released, []);
  assertEquals([item(b, ONE).hidden_in_areas, item(b, ONE).context_note, item(b, OLD).context_note], [true, 'The composer should wrap', 'mine']);
  assertEquals([item(b, id(60)).hidden_in_areas, item(b, id(60)).context_note], [true, null]);
  assertEquals((await handleCapture(post({ action: 'apart', item_ids: [ONE] }, TOKEN_B), b.deps)).status, 200);
  assertEquals(item(b, ONE).hidden_in_areas, true);
  // Not something the share card may ask.
  const b2 = batch();
  b2.tables.devices.push({ id: 'device-a', user_id: USER_A, capture_token_hash: await sha256(CAPTURE_TOKEN) });
  assertEquals((await handleCapture(share({ action: 'apart', item_ids: [ONE] }), b2.deps)).status, 403);
});

Deno.test('a guide undone gives its pages back as saves that are filed: one that never was goes where the guide was', async () => {
  const b = batch();
  b.tables.item_areas = [filed(ONE, APP)];
  await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: NOTE }), b.deps);
  Object.assign(item(b, GUIDE), { status: 'ready' });
  Object.assign(item(b, ONE), { status: 'ready' });
  Object.assign(item(b, TWO), { status: 'ready' });
  // The person moved the guide to School meanwhile.
  b.tables.item_areas = [filed(ONE, APP), filed(GUIDE, SCHOOL, 'user')];
  await handleCapture(post({ action: 'relation', op: 'undo', kind: 'combined', item_id: GUIDE }), b.deps);
  assertEquals(b.tables.item_areas.filter((row) => row.item_id === ONE), [filed(ONE, APP)], 'a page that had an Area keeps it');
  assertEquals(b.tables.item_areas.filter((row) => row.item_id === TWO), [filed(TWO, SCHOOL, 'ai')]);
});

// ------------------------------------------------------------------ moved: reminders follow the save

const reminder = (rid: string, over: Record<string, unknown> = {}) => ({ id: rid, user_id: USER_A, title: 'Buy groceries', due_date: '2026-12-26', due_time: '10:00', status: 'open', created_via: 'suggestion', source_item_id: ONE, deleted_at: null, ...over });

function moved(options: Parameters<typeof backend>[0] = {}) {
  const b = withApp(options);
  // The save was in Fun; the person has just moved it to App Notes.
  b.tables.items.push(saved(ONE, { title: 'Hot pot night groceries', context_note: 'not a shopping list' }));
  b.tables.item_areas.push(filed(ONE, APP, 'user'));
  return b;
}

Deno.test('moved: an added reminder that only had the save’s Areas takes its new ones', async () => {
  const b = moved();
  b.tables.reminders.push(reminder('r-follows'), reminder('r-own', { title: 'Call Ana' }), reminder('r-other', { source_item_id: TWO }));
  b.tables.reminder_areas.push({ reminder_id: 'r-follows', area_id: FUN, user_id: USER_A }, { reminder_id: 'r-own', area_id: SCHOOL, user_id: USER_A }, { reminder_id: 'r-other', area_id: FUN, user_id: USER_A });
  const response = await handleCapture(post({ action: 'moved', id: ONE, was_area_ids: [FUN] }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { id: ONE, followed: 1, suggestion: 'none', reminder: null });
  const areasOf = (rid: string) => b.tables.reminder_areas.filter((row) => row.reminder_id === rid).map((row) => row.area_id);
  assertEquals(areasOf('r-follows'), [APP]);
  assertEquals(areasOf('r-own'), [SCHOOL], 'one the person filed elsewhere stays there');
  assertEquals(areasOf('r-other'), [FUN], 'a reminder from another save is not this save’s');
  assertEquals(b.openaiCalls().length, 0, 'with no suggestion waiting there is nothing to ask');
});

Deno.test('moved: a still-suggested reminder is dropped and made again, knowing where the save is now', async () => {
  const b = moved({ triage: { body: () => ({ kind: 'screenshot', areas: [], new_area: null, reminder: { title: 'File the friction log', due_date: null, due_time: null } }) } });
  b.tables.reminders.push(reminder('r-old', { status: 'suggested' }));
  const response = await handleCapture(post({ action: 'moved', id: ONE, was_area_ids: [FUN] }), b.deps);
  const body = await json(response);
  assertEquals([body.suggestion, body.reminder.title], ['replaced', 'File the friction log']);
  assertEquals(b.tables.reminders.map((row) => [row.title, row.status, row.created_via, row.source_item_id]), [['File the friction log', 'suggested', 'suggestion', ONE]]);
  const said = JSON.stringify(JSON.parse(b.openaiCalls()[0].body).input);
  assertStringIncludes(said, 'The person filed this save in: 📱 App Notes');
  assertStringIncludes(said, 'Hot pot night groceries');
  assertStringIncludes(said, 'not a shopping list');
  // Filing is not asked again: the person chose.
  assertEquals(b.tables.item_areas, [filed(ONE, APP, 'user')]);
});

Deno.test('moved: the suggestion is changed in place, so the card that shows it keeps the same reminder', async () => {
  const b = moved({ triage: { body: () => ({ kind: 'screenshot', areas: [], new_area: null, reminder: { title: 'File the friction log', due_date: null, due_time: null } }) } });
  b.tables.reminders.push(reminder('r-old', { status: 'suggested' }));
  const body = await json(await handleCapture(post({ action: 'moved', id: ONE, was_area_ids: [FUN] }), b.deps));
  // Said with no day or time, it is given the next sensible one (M18): two hours on from 10:00 in New York.
  assertEquals(body.reminder, { id: 'r-old', title: 'File the friction log', due_date: '2026-12-24', due_time: '12:00', repeat_rule: null });
  assertEquals(b.tables.reminders.map((row) => [row.id, row.title, row.due_date, row.due_time, row.repeat_rule, row.status]), [['r-old', 'File the friction log', '2026-12-24', '12:00', null, 'suggested']]);
});

Deno.test('moved: two requests at once leave one suggestion, not two', async () => {
  // Both read the old suggestion before either has asked the model (a second chip pressed on the card).
  const b = moved({ triage: { delayMs: 15, body: () => ({ kind: 'screenshot', areas: [], new_area: null, reminder: { title: 'File the friction log', due_date: null, due_time: null } }) } });
  b.tables.reminders.push(reminder('r-old', { status: 'suggested' }));
  const send = () => handleCapture(post({ action: 'moved', id: ONE, was_area_ids: [FUN] }), b.deps);
  const [first, second] = await Promise.all([send(), send()]);
  assertEquals([first.status, second.status], [200, 200]);
  assertEquals(b.tables.reminders.map((row) => [row.id, row.title, row.status]), [['r-old', 'File the friction log', 'suggested']]);
  // And one after the other: still the one row.
  await send();
  assertEquals(b.tables.reminders.length, 1);
});

Deno.test('moved: Add pressed while Scribe was asked leaves the reminder the person added, and no suggestion beside it', async () => {
  const b = moved({
    triage: {
      body: () => {
        // The person presses Add on the card while the model is answering.
        b.tables.reminders.find((row) => row.id === 'r-old')!.status = 'open';
        return { kind: 'screenshot', areas: [], new_area: null, reminder: { title: 'File the friction log', due_date: null, due_time: null } };
      },
    },
  });
  b.tables.reminders.push(reminder('r-old', { status: 'suggested' }));
  const body = await json(await handleCapture(post({ action: 'moved', id: ONE, was_area_ids: [FUN] }), b.deps));
  assertEquals([body.suggestion, body.reminder], ['none', null]);
  assertEquals(b.tables.reminders.map((row) => [row.id, row.title, row.status]), [['r-old', 'Buy groceries', 'open']]);
});

Deno.test('moved: when nothing is worth suggesting where it is now, the old suggestion goes', async () => {
  const b = moved({ triage: { body: () => ({ kind: 'screenshot', areas: [], new_area: null, reminder: null }) } });
  b.tables.reminders.push(reminder('r-old', { status: 'suggested' }), reminder('r-added'));
  const body = await json(await handleCapture(post({ action: 'moved', id: ONE, was_area_ids: [FUN] }), b.deps));
  assertEquals([body.suggestion, body.reminder], ['dropped', null]);
  assertEquals(b.tables.reminders.map((row) => row.id), ['r-added'], 'a reminder the person added is theirs and stays');
});

Deno.test('moved: a suggestion is left alone when Scribe cannot be asked, and when suggestions are off', async () => {
  const down = moved({ triage: { status: 500 } });
  down.tables.reminders.push(reminder('r-old', { status: 'suggested' }));
  const { result } = await withConsole(() => handleCapture(post({ action: 'moved', id: ONE, was_area_ids: [FUN] }), down.deps));
  assertEquals((await json(result)).suggestion, 'kept');
  assertEquals(down.tables.reminders.map((row) => row.id), ['r-old']);

  const off = moved();
  off.tables.profiles[0].settings = { suggestions_on: false };
  off.tables.reminders.push(reminder('r-old', { status: 'suggested' }));
  assertEquals((await json(await handleCapture(post({ action: 'moved', id: ONE, was_area_ids: [FUN] }), off.deps))).suggestion, 'kept');
  assertEquals(off.openaiCalls().length, 0);
});

Deno.test('moved: a save that has not been read yet keeps its suggestion: the read decides, knowing where it was put', async () => {
  for (const status of ['queued', 'extracting', 'understanding']) {
    const b = moved();
    b.tables.items[0].status = status;
    b.tables.reminders.push(reminder('r-old', { status: 'suggested' }));
    const body = await json(await handleCapture(post({ action: 'moved', id: ONE, was_area_ids: [FUN] }), b.deps));
    assertEquals([status, body.suggestion, body.reminder], [status, 'kept', null]);
    assertEquals(b.tables.reminders.map((row) => row.id), ['r-old']);
    assertEquals(b.openaiCalls().length, 0);
  }
  // Written up and only waiting to be indexed: what it says is there to ask about.
  const written = moved({ triage: { body: () => ({ kind: 'screenshot', areas: [], new_area: null, reminder: null }) } });
  written.tables.items[0].status = 'embedding';
  written.tables.reminders.push(reminder('r-old', { status: 'suggested' }));
  assertEquals((await json(await handleCapture(post({ action: 'moved', id: ONE, was_area_ids: [FUN] }), written.deps))).suggestion, 'dropped');
});

Deno.test('moved: another person’s save is not found, and nothing of theirs changes', async () => {
  const b = moved();
  b.tables.reminders.push(reminder('r-old', { status: 'suggested' }), reminder('r-follows'));
  b.tables.reminder_areas.push({ reminder_id: 'r-follows', area_id: FUN, user_id: USER_A });
  const response = await handleCapture(post({ action: 'moved', id: ONE, was_area_ids: [FUN] }, TOKEN_B), b.deps);
  assertEquals(response.status, 404);
  assertEquals(b.tables.reminders.length, 2);
  assertEquals(b.tables.reminder_areas, [{ reminder_id: 'r-follows', area_id: FUN, user_id: USER_A }]);
  assertEquals(b.openaiCalls().length, 0);
});

// ------------------------------------------------------------------ a note that changed (review round 1)

Deno.test('rewrite: a note typed before the save is read is marked, so the first read files by it', async () => {
  for (const status of ['queued', 'extracting', 'understanding']) {
    const b = withApp();
    b.tables.items.push(saved(ONE, { status, note_changed: false }));
    assertEquals(await json(await handleCapture(post({ action: 'rewrite', id: ONE, note: NOTE }), b.deps)), { id: ONE, status: 'saved' });
    assertEquals([status, item(b, ONE).context_note, item(b, ONE).note_changed], [status, NOTE, true]);
    assertEquals(b.sqsCalls().length, 0);
  }
});

Deno.test('rewrite: the note the save already has is not a change (the app sends it again after a create)', async () => {
  const unread = withApp();
  unread.tables.items.push(saved(ONE, { status: 'queued', context_note: NOTE, note_changed: false }));
  await handleCapture(post({ action: 'rewrite', id: ONE, note: `  ${NOTE} ` }), unread.deps);
  assertEquals(item(unread, ONE).note_changed, false);

  // A ready save is still written again (the person asked), and stays where it is filed.
  const ready = withApp();
  ready.tables.items.push(saved(ONE, { context_note: NOTE, note_changed: false }));
  assertEquals((await json(await handleCapture(post({ action: 'rewrite', id: ONE, note: NOTE }), ready.deps))).status, 'rewriting');
  assertEquals([item(ready, ONE).rewriting, item(ready, ONE).note_changed], [true, false]);
});

Deno.test('rewrite: a changed note on a ready save is marked with the same statement that claims it', async () => {
  const b = withApp();
  b.tables.items.push(saved(ONE, { context_note: 'Old words', note_changed: false }));
  assertEquals((await json(await handleCapture(post({ action: 'rewrite', id: ONE, note: NOTE }), b.deps))).status, 'rewriting');
  assertEquals([item(b, ONE).context_note, item(b, ONE).rewriting, item(b, ONE).note_changed], [NOTE, true, true]);
  // Cleared notes count: the save was filed by words that are gone.
  const cleared = withApp();
  cleared.tables.items.push(saved(ONE, { context_note: 'Old words', note_changed: false }));
  await handleCapture(post({ action: 'rewrite', id: ONE, note: '  ' }), cleared.deps);
  assertEquals([item(cleared, ONE).context_note, item(cleared, ONE).note_changed], [null, true]);
  // A mark that is waiting is not taken off by sending the same note again.
  const waiting = withApp();
  waiting.tables.items.push(saved(ONE, { context_note: NOTE, note_changed: true }));
  await handleCapture(post({ action: 'rewrite', id: ONE, note: NOTE }), waiting.deps);
  assertEquals(item(waiting, ONE).note_changed, true);
});

Deno.test('share_settle: a note typed in the share card for a link still being read is marked too', async () => {
  const b = withApp();
  // Saved by this phone's card a moment ago (since M15's review a token settles only what its own card saved).
  b.tables.items.push(saved(ONE, { type: 'link', status: 'queued', source_url: 'https://example.com/a', created_at: NOW.toISOString(), note_changed: false, card_device_id: 'device-a' }));
  b.tables.item_areas.push(filed(ONE, FUN));
  b.tables.devices.push({ id: 'device-a', user_id: USER_A, capture_token_hash: await sha256(CAPTURE_TOKEN), last_used_at: null });
  const response = await handleCapture(share({ action: 'share_settle', id: ONE, area_ids: [FUN], note: NOTE }), b.deps);
  assertEquals(response.status, 200);
  assertEquals([item(b, ONE).context_note, item(b, ONE).note_changed], [NOTE, true]);
  // The chips were left alone, so the save is still Scribe's to file.
  assertEquals(b.tables.item_areas.map((row) => row.assigned_by), ['ai']);
});
