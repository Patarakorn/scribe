// M14 in `capture`: something added to a save that exists. A capture that says which save it
// joins (`joins`) is kept out of its Area from the start; `combine` with `into` a recording keeps
// the recording a recording and lists what was added with the second it was attached at; one page
// can be taken out again (Undo); and a save holds at most twenty pages.
import { assert, assertEquals } from '@std/assert';

import { handleCapture } from '../../capture/handler.ts';
import { backend, FUN, note, post, SCHOOL, shot, TOKEN_B, USER_A, USER_B, withConsole } from './backend.ts';

const json = async (response: Response) => (await response.json()) as Record<string, any>;
const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66ae${String(n).padStart(2, '0')}`;
const LECTURE = id(1);
const PHOTO = id(2);
const SLIDES = id(3);
const EXTRA = id(4);
const OLD = id(5);
const GUIDE = id(9);
const ASKED = id(10);

const saved = (itemId: string, over: Record<string, unknown> = {}) => ({
  id: itemId,
  user_id: USER_A,
  type: 'photo',
  status: 'ready',
  title: `Save ${itemId.slice(-2)}`,
  dek: null,
  raw_text: 'Words in the picture.',
  view: 'article',
  context_note: null,
  triage: null,
  rewriting: false,
  hidden_in_areas: false,
  captured_at: '2026-12-24T14:00:00.000Z',
  created_at: '2026-12-24T14:00:00.000Z',
  deleted_at: null,
  ...over,
});
const filed = (itemId: string, areaId: string, by = 'ai') => ({ item_id: itemId, area_id: areaId, user_id: USER_A, assigned_by: by });
const item = (b: ReturnType<typeof backend>, itemId: string) => b.tables.items.find((row) => row.id === itemId)!;
const rows = (b: ReturnType<typeof backend>, parent: string) => b.tables.item_relations.filter((row) => row.parent_item_id === parent);
const pages = (b: ReturnType<typeof backend>, parent: string) => rows(b, parent).map((row) => row.child_item_id).sort();
const messages = (b: ReturnType<typeof backend>) => b.sqsCalls().map((call) => JSON.parse(JSON.parse(call.body).MessageBody));
const page = (parent: string, child: string, over: Record<string, unknown> = {}) => ({ id: `rel-${parent.slice(-2)}-${child.slice(-2)}`, user_id: USER_A, parent_item_id: parent, child_item_id: child, kind: 'combined', status: 'accepted', in_guide: true, ...over });

/** A lecture that has been read, and a photo and a PDF that were saved to join it. */
function lecture(over: Record<string, unknown> = {}) {
  const b = backend();
  b.tables.items.push(
    saved(LECTURE, { type: 'recording', title: 'Lecture 14', view: 'transcript', raw_text: 'Transcript:\n[0:00] Today, islands.', ...over }),
    saved(PHOTO, { hidden_in_areas: true, captured_at: '2026-12-24T14:12:00.000Z' }),
    saved(SLIDES, { type: 'document', hidden_in_areas: true, captured_at: '2026-12-24T14:20:00.000Z' }),
  );
  b.tables.item_areas.push(filed(LECTURE, SCHOOL, 'user'));
  return b;
}

/** A guide of two photos that is written, as `combine` and the worker leave it. */
function guide() {
  const b = backend();
  b.tables.items.push(saved(GUIDE, { type: 'document', title: 'Hot pot night' }), saved(PHOTO, { hidden_in_areas: true }), saved(SLIDES, { hidden_in_areas: true }), saved(EXTRA, { hidden_in_areas: true }));
  b.tables.item_relations.push(page(GUIDE, PHOTO), page(GUIDE, SLIDES), page(GUIDE, EXTRA));
  b.tables.item_areas.push(filed(GUIDE, SCHOOL));
  return b;
}

// ------------------------------------------------------------------ a capture that joins a save

Deno.test('create: a capture that joins a save stays out of its Area and is suggested no reminder', async () => {
  const b = backend({ triage: { body: () => ({ kind: 'photo', areas: [{ key: 'a0', confidence: 0.9 }], new_area: null, reminder: { title: 'Book the table', due_date: null, due_time: null } }) } });
  b.tables.items.push(saved(OLD));
  const response = await handleCapture(post(shot({ id: PHOTO, joins: OLD })), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals(item(b, PHOTO).hidden_in_areas, true);
  assertEquals(body.reminder, null);
  assertEquals(b.tables.reminders.length, 0);
});

Deno.test('create: a note can join a save too, and one that joins nothing is shown as before', async () => {
  const b = backend();
  await handleCapture(post(note({ id: PHOTO, joins: OLD })), b.deps);
  await handleCapture(post(note({ id: EXTRA })), b.deps);
  assertEquals([item(b, PHOTO).hidden_in_areas, item(b, EXTRA).hidden_in_areas ?? false], [true, false]);
});

Deno.test('record_start: a voice note that joins a save is kept out of its Area from the first second', async () => {
  const b = backend();
  const response = await handleCapture(post({ action: 'record_start', id: PHOTO, captured_at: '2026-12-24T14:00:00.000Z', timezone: 'America/New_York', title: 'Voice note', joins: OLD }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(item(b, PHOTO).hidden_in_areas, true);
});

// ------------------------------------------------------------------ added to a recording

Deno.test('combine into a recording: it stays a recording, and what is added is listed with its second', async () => {
  const b = lecture();
  const response = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: [PHOTO, SLIDES], into: LECTURE, at_seconds: [760.4, null] }), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals([body.combined, body.guide_id, body.id, body.area_ids], ['added', LECTURE, LECTURE, [SCHOOL]]);
  assertEquals(b.tables.items.some((row) => row.id === ASKED), false, 'no new save is made');
  assertEquals([item(b, LECTURE).type, item(b, LECTURE).raw_text, item(b, LECTURE).status], ['recording', 'Transcript:\n[0:00] Today, islands.', 'ready']);
  assertEquals(item(b, LECTURE).rewriting, true);
  const listed = rows(b, LECTURE);
  assertEquals(listed.map((row) => [row.child_item_id, row.kind, row.status, row.in_guide, row.t_seconds ?? null]), [
    [PHOTO, 'combined', 'accepted', true, 760.4],
    [SLIDES, 'combined', 'accepted', true, null],
  ]);
  assert(listed.every((row) => row.user_id === USER_A));
  const jobs = b.tables.job_log.filter((row) => row.stage === 'combine');
  assertEquals(jobs.map((row) => row.item_id), [LECTURE]);
  assertEquals(messages(b)[0], { v: 1, kind: 'combine', job_id: jobs[0].id, item_id: LECTURE, user_id: USER_A });
});

Deno.test('combine into a recording that has not been read yet: the rows are written and nothing is queued', async () => {
  for (const status of ['recording', 'queued', 'extracting', 'understanding', 'embedding']) {
    const b = lecture({ status });
    const response = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: [PHOTO], into: LECTURE, at_seconds: [12] }), b.deps);
    assertEquals(response.status, 200, status);
    assertEquals((await json(response)).combined, 'added');
    assertEquals(rows(b, LECTURE).map((row) => [row.child_item_id, row.t_seconds]), [[PHOTO, 12]]);
    assertEquals([item(b, LECTURE).rewriting, item(b, LECTURE).status], [false, status], 'the read that is under way picks the attachment up');
    assertEquals(b.sqsCalls().length, 0);
  }
});

Deno.test('combine into a recording: the same request sent twice lists each thing once and queues one job', async () => {
  const b = lecture();
  const request = { action: 'combine', id: ASKED, item_ids: [PHOTO], into: LECTURE, at_seconds: [30] };
  assertEquals((await handleCapture(post(request), b.deps)).status, 200);
  const again = await handleCapture(post(request), b.deps);
  assertEquals(again.status, 200);
  const body = await json(again);
  assertEquals([body.combined, body.duplicate], ['added', true]);
  assertEquals(rows(b, LECTURE).length, 1);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'combine').length, 1);
});

Deno.test('combine into a recording: refused while it is being written again, for one that failed, and for another person’s', async () => {
  const busy = lecture({ rewriting: true });
  const first = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: [PHOTO], into: LECTURE }), busy.deps);
  assertEquals([first.status, (await json(first)).error], [409, 'busy']);
  assertEquals(rows(busy, LECTURE).length, 0);

  const failed = lecture({ status: 'failed' });
  const second = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: [PHOTO], into: LECTURE }), failed.deps);
  assertEquals([second.status, (await json(second)).error], [409, 'not_readable']);

  const theirs = lecture();
  const third = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: [PHOTO], into: LECTURE }, TOKEN_B), theirs.deps);
  assertEquals(third.status, 404);
  assertEquals([rows(theirs, LECTURE).length, item(theirs, LECTURE).rewriting], [0, false]);
});

Deno.test('combine into a recording: when it cannot be queued, the recording is as it was', async () => {
  const b = lecture();
  b.state.sqsStatus = 500;
  const { result: response } = await withConsole(() => handleCapture(post({ action: 'combine', id: ASKED, item_ids: [PHOTO], into: LECTURE }), b.deps));
  assertEquals(response.status, 503);
  assertEquals([rows(b, LECTURE).length, item(b, LECTURE).rewriting], [0, false]);
});

Deno.test('combine into a recording that already has attachments adds to it, seconds and all', async () => {
  const b = lecture();
  b.tables.item_relations.push(page(LECTURE, PHOTO, { t_seconds: 5 }));
  const response = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: [SLIDES], into: LECTURE, at_seconds: [90] }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(rows(b, LECTURE).map((row) => [row.child_item_id, row.t_seconds]), [[PHOTO, 5], [SLIDES, 90]]);
  assertEquals(item(b, LECTURE).type, 'recording');
});

Deno.test('an Undo that names no page never removes a recording', async () => {
  const b = lecture();
  b.tables.item_relations.push(page(LECTURE, PHOTO));
  const response = await handleCapture(post({ action: 'relation', op: 'undo', kind: 'combined', item_id: LECTURE }), b.deps);
  assertEquals(response.status, 409);
  assertEquals(item(b, LECTURE).deleted_at, null);
  assertEquals(rows(b, LECTURE).length, 1);
});

// ------------------------------------------------------------------ seconds

Deno.test('combine: seconds are only for a save that is added to, one for each thing added', async () => {
  const b = lecture();
  for (const body of [
    { action: 'combine', id: ASKED, item_ids: [PHOTO, SLIDES], at_seconds: [1, 2] },
    { action: 'combine', id: ASKED, item_ids: [PHOTO, SLIDES], into: LECTURE, at_seconds: [1] },
    { action: 'combine', id: ASKED, item_ids: [PHOTO], into: LECTURE, at_seconds: [-4] },
  ]) {
    assertEquals((await handleCapture(post(body), b.deps)).status, 400, JSON.stringify(body));
  }
});

Deno.test('combine into a guide ignores seconds: a guide has no clock', async () => {
  const b = guide();
  b.tables.items.push(saved(OLD));
  const response = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: [OLD], into: GUIDE, at_seconds: [44] }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(rows(b, GUIDE).find((row) => row.child_item_id === OLD)?.t_seconds ?? null, null);
});

// ------------------------------------------------------------------ where the new save is filed

Deno.test('combine into a photo: the new save is filed where the photo was, not where what was added happened to land', async () => {
  const b = backend();
  b.tables.items.push(saved(OLD), saved(PHOTO, { type: 'document', hidden_in_areas: true }));
  // The person filed the photo. Triage filed the PDF somewhere else before it was known to be a page.
  b.tables.item_areas.push(filed(OLD, SCHOOL, 'user'), filed(PHOTO, FUN));
  const response = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: [PHOTO], into: OLD }), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals(body.combined, 'combining');
  assertEquals(body.area_ids, [SCHOOL]);
  assertEquals(b.tables.item_areas.filter((row) => row.item_id === ASKED).map((row) => [row.area_id, row.assigned_by]), [[SCHOOL, 'user']]);
});

Deno.test('combine into a photo that is in no Area: the new save goes where what was added is', async () => {
  const b = backend();
  b.tables.items.push(saved(OLD), saved(PHOTO, { hidden_in_areas: true }));
  b.tables.item_areas.push(filed(PHOTO, FUN));
  const response = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: [PHOTO], into: OLD }), b.deps);
  assertEquals((await json(response)).area_ids, [FUN]);
});

// ------------------------------------------------------------------ twenty pages

Deno.test('a save holds at most twenty pages: one more is refused, and nothing is listed', async () => {
  const b = backend();
  b.tables.items.push(saved(GUIDE, { type: 'document' }), saved(OLD));
  for (let n = 20; n < 40; n++) {
    b.tables.items.push(saved(id(n), { hidden_in_areas: true }));
    b.tables.item_relations.push(page(GUIDE, id(n)));
  }
  const response = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: [OLD], into: GUIDE }), b.deps);
  assertEquals([response.status, (await json(response)).error], [409, 'full']);
  assertEquals([rows(b, GUIDE).length, item(b, GUIDE).rewriting], [20, false]);
});

Deno.test('twenty pages is the limit for a recording and for a new save over an old one too', async () => {
  const b = lecture();
  const many = Array.from({ length: 20 }, (_, n) => id(40 + n));
  b.tables.items.push(...many.map((itemId) => saved(itemId, { hidden_in_areas: true })));
  b.tables.item_relations.push(page(LECTURE, PHOTO));
  const first = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: many, into: LECTURE }), b.deps);
  assertEquals([first.status, (await json(first)).error], [409, 'full']);

  b.tables.items.push(saved(OLD));
  const second = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: many, into: OLD }), b.deps);
  assertEquals([second.status, (await json(second)).error], [409, 'full']);
  assertEquals(b.tables.items.some((row) => row.id === ASKED), false);
});

// ------------------------------------------------------------------ added twice

Deno.test('combine into a guide: a retry after the answer was lost is told it was added, and nothing is queued twice', async () => {
  const b = guide();
  b.tables.items.push(saved(OLD, { hidden_in_areas: true }));
  const request = { action: 'combine', id: ASKED, item_ids: [OLD], into: GUIDE };
  assertEquals((await handleCapture(post(request), b.deps)).status, 200);
  const again = await handleCapture(post(request), b.deps);
  assertEquals(again.status, 200);
  assertEquals((await json(again)).duplicate, true);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'combine').length, 1);
});

// ------------------------------------------------------------------ one page taken out (Undo)

Deno.test('undo with a page named: that page leaves the guide, is a save of its own again, and the guide is written without it', async () => {
  const b = guide();
  const response = await handleCapture(post({ action: 'relation', op: 'undo', kind: 'combined', item_id: GUIDE, other_ids: [EXTRA] }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { kind: 'combined', status: 'undone' });
  assertEquals(pages(b, GUIDE), [PHOTO, SLIDES].sort());
  assertEquals([item(b, EXTRA).hidden_in_areas, item(b, PHOTO).hidden_in_areas], [false, true]);
  assertEquals(b.tables.item_areas.filter((row) => row.item_id === EXTRA).map((row) => row.area_id), [SCHOOL], 'it is filed where the save it left is');
  assertEquals([item(b, GUIDE).deleted_at, item(b, GUIDE).rewriting], [null, true]);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'combine').map((row) => row.item_id), [GUIDE]);
});

// Found by the hosted acceptance (31 Dec 2026): a capture sent to join a save is filed by triage
// when it is made, hidden. Taken out again it kept that Area, wherever the save was.
Deno.test('undo with a page named: a page triage had filed elsewhere goes where the save it left is, and only there', async () => {
  const b = guide();
  b.tables.item_areas.push(filed(EXTRA, FUN));
  const response = await handleCapture(post({ action: 'relation', op: 'undo', kind: 'combined', item_id: GUIDE, other_ids: [EXTRA] }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(b.tables.item_areas.filter((row) => row.item_id === EXTRA).map((row) => row.area_id), [SCHOOL]);
});

Deno.test('undo with a page named: a page the person filed keeps their Area', async () => {
  const b = guide();
  b.tables.item_areas.push(filed(EXTRA, FUN, 'user'));
  const response = await handleCapture(post({ action: 'relation', op: 'undo', kind: 'combined', item_id: GUIDE, other_ids: [EXTRA] }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(b.tables.item_areas.filter((row) => row.item_id === EXTRA).map((row) => row.area_id), [FUN]);
});

Deno.test('undo with a page named: tapped twice it takes the page out once', async () => {
  const b = guide();
  const request = { action: 'relation', op: 'undo', kind: 'combined', item_id: GUIDE, other_ids: [EXTRA] };
  assertEquals((await handleCapture(post(request), b.deps)).status, 200);
  const again = await handleCapture(post(request), b.deps);
  assertEquals(again.status, 200);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'combine').length, 1);
});

Deno.test('undo with a page named: refused while the save is being written, and for a page that is not this save’s', async () => {
  const busy = guide();
  Object.assign(item(busy, GUIDE), { rewriting: true });
  const first = await handleCapture(post({ action: 'relation', op: 'undo', kind: 'combined', item_id: GUIDE, other_ids: [EXTRA] }), busy.deps);
  assertEquals([first.status, (await json(first)).error], [409, 'busy']);
  assertEquals(pages(busy, GUIDE).length, 3);

  const other = guide();
  other.tables.items.push(saved(OLD));
  const second = await handleCapture(post({ action: 'relation', op: 'undo', kind: 'combined', item_id: GUIDE, other_ids: [OLD] }), other.deps);
  assertEquals(second.status, 404);
  assertEquals([pages(other, GUIDE).length, item(other, GUIDE).rewriting], [3, false]);

  const theirs = guide();
  const third = await handleCapture(post({ action: 'relation', op: 'undo', kind: 'combined', item_id: GUIDE, other_ids: [EXTRA] }, TOKEN_B), theirs.deps);
  assertEquals(third.status, 404);
  assertEquals(pages(theirs, GUIDE).length, 3);
});

Deno.test('undo with a page named: a guide left with one page is undone whole, and both are saves again', async () => {
  const b = backend();
  b.tables.items.push(saved(GUIDE, { type: 'document' }), saved(PHOTO, { hidden_in_areas: true }), saved(SLIDES, { hidden_in_areas: true }));
  b.tables.item_relations.push(page(GUIDE, PHOTO), page(GUIDE, SLIDES));
  const response = await handleCapture(post({ action: 'relation', op: 'undo', kind: 'combined', item_id: GUIDE, other_ids: [SLIDES] }), b.deps);
  assertEquals(response.status, 200);
  assert(item(b, GUIDE).deleted_at, 'a guide of one page is no guide');
  assertEquals([item(b, PHOTO).hidden_in_areas, item(b, SLIDES).hidden_in_areas], [false, false]);
  assertEquals(rows(b, GUIDE).length, 0);
  assertEquals(b.sqsCalls().length, 0);
});

Deno.test('undo with a page named, on a recording: the attachment is a save of its own and the recording is written without it', async () => {
  const b = lecture();
  b.tables.item_relations.push(page(LECTURE, PHOTO, { t_seconds: 40 }));
  const response = await handleCapture(post({ action: 'relation', op: 'undo', kind: 'combined', item_id: LECTURE, other_ids: [PHOTO] }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(rows(b, LECTURE).length, 0);
  assertEquals([item(b, PHOTO).hidden_in_areas, item(b, LECTURE).deleted_at, item(b, LECTURE).rewriting, item(b, LECTURE).type], [false, null, true, 'recording']);
  assertEquals(messages(b)[0].kind, 'combine');
  assertEquals(b.tables.items.filter((row) => row.user_id === USER_B).length, 0);
});

Deno.test('relation: pages are only named when a combination is undone', async () => {
  const b = guide();
  for (const body of [
    { action: 'relation', op: 'accept', kind: 'combined', item_id: GUIDE, other_ids: [EXTRA] },
    { action: 'relation', op: 'undo', kind: 'linked', item_id: GUIDE, other_id: EXTRA, other_ids: [EXTRA] },
    { action: 'relation', op: 'undo', kind: 'combined', item_id: GUIDE, other_ids: [] },
    { action: 'relation', op: 'undo', kind: 'combined', item_id: GUIDE, other_ids: [GUIDE] },
  ]) {
    assertEquals((await handleCapture(post(body), b.deps)).status, 400, JSON.stringify(body));
  }
});
