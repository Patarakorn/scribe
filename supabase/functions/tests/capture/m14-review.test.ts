// M14 after its first review: no save stays hidden with no way out.
//
// A save is out of the Areas only while it is a page of a save that exists. These tests hold the
// server's half of that: a page whose save was removed can be given back (`apart`), what `combine`
// leaves out is given back before it answers and the answer says what was added, two requests for
// one save at the same moment do not lose the second, and "Transcribe again" says when it cannot run.
import { assertEquals } from '@std/assert';

import { handleCapture } from '../../capture/handler.ts';
import { backend, post, SCHOOL, USER_A } from './backend.ts';

const json = async (response: Response) => (await response.json()) as Record<string, any>;
const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66af${String(n).padStart(2, '0')}`;
const LECTURE = id(1);
const PHOTO = id(2);
const GOOD = id(3);
const BAD = id(4);
const OTHER = id(5);
const GUIDE = id(9);
const ASKED = id(10);
const ASKED_TOO = id(11);
const GONE = id(12);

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
const pages = (b: ReturnType<typeof backend>, parent: string) => b.tables.item_relations.filter((row) => row.parent_item_id === parent).map((row) => row.child_item_id).sort();
const page = (parent: string, child: string, over: Record<string, unknown> = {}) => ({ id: `rel-${parent.slice(-2)}-${child.slice(-2)}`, user_id: USER_A, parent_item_id: parent, child_item_id: child, kind: 'combined', status: 'accepted', in_guide: true, ...over });
const DELETED = '2026-12-24T15:00:00.000Z';

// ------------------------------------------------------------------ a page of a save that is gone

Deno.test('apart: something attached to a recording that was removed is a save of its own again, and is listed on nothing', async () => {
  const b = backend();
  b.tables.items.push(saved(LECTURE, { type: 'recording', status: 'recording', deleted_at: DELETED }), saved(PHOTO, { hidden_in_areas: true }));
  b.tables.item_relations.push(page(LECTURE, PHOTO, { t_seconds: 2 }));
  b.tables.item_areas.push(filed(PHOTO, SCHOOL));
  const response = await handleCapture(post({ action: 'apart', item_ids: [PHOTO] }), b.deps);
  assertEquals(response.status, 200);
  assertEquals((await json(response)).released, [PHOTO]);
  assertEquals(item(b, PHOTO).hidden_in_areas, false);
  assertEquals(pages(b, LECTURE), []);
});

Deno.test('apart: a page of a save that is still there is left alone', async () => {
  const b = backend();
  b.tables.items.push(saved(LECTURE, { type: 'recording' }), saved(PHOTO, { hidden_in_areas: true }));
  b.tables.item_relations.push(page(LECTURE, PHOTO));
  const response = await handleCapture(post({ action: 'apart', item_ids: [PHOTO] }), b.deps);
  assertEquals((await json(response)).released, []);
  assertEquals(item(b, PHOTO).hidden_in_areas, true);
  assertEquals(pages(b, LECTURE), [PHOTO]);
});

Deno.test('combine: a page of a save that was removed can be added to another save', async () => {
  const b = backend();
  b.tables.items.push(saved(LECTURE, { type: 'recording', deleted_at: DELETED }), saved(PHOTO, { hidden_in_areas: true }), saved(OTHER));
  b.tables.item_relations.push(page(LECTURE, PHOTO));
  b.tables.item_areas.push(filed(OTHER, SCHOOL));
  const response = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: [PHOTO], into: OTHER }), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals([body.combined, body.added_ids], ['combining', [PHOTO]]);
  assertEquals(pages(b, ASKED), [OTHER, PHOTO].sort());
  assertEquals(pages(b, LECTURE), []);
});

// ------------------------------------------------------------------ what could not be added is given back

/** A guide of two photos that is written, and two notes saved to join it: one read, one that could not be. */
function guideAndTwo() {
  const b = backend();
  b.tables.items.push(
    saved(GUIDE, { type: 'document', title: 'Hot pot night' }),
    saved(PHOTO, { hidden_in_areas: true }),
    saved(OTHER, { hidden_in_areas: true }),
    saved(GOOD, { type: 'note', hidden_in_areas: true }),
    saved(BAD, { type: 'note', status: 'failed', hidden_in_areas: true }),
  );
  b.tables.item_relations.push(page(GUIDE, PHOTO), page(GUIDE, OTHER));
  b.tables.item_areas.push(filed(GUIDE, SCHOOL));
  return b;
}

Deno.test('combine into a guide: the thing that could not be read is a save of its own again, and the answer says what was added', async () => {
  const b = guideAndTwo();
  const response = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: [GOOD, BAD], into: GUIDE }), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals([body.combined, body.added_ids, body.released_ids], ['added', [GOOD], [BAD]]);
  assertEquals([item(b, GOOD).hidden_in_areas, item(b, BAD).hidden_in_areas], [true, false]);
  assertEquals(pages(b, GUIDE), [PHOTO, GOOD, OTHER].sort());
});

Deno.test('combine into a guide: when nothing named can be added, what could not be read is still given back', async () => {
  const b = guideAndTwo();
  const response = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: [BAD], into: GUIDE }), b.deps);
  assertEquals(response.status, 409);
  const body = await json(response);
  assertEquals([body.error, body.released_ids], ['nothing_to_combine', [BAD]]);
  assertEquals(item(b, BAD).hidden_in_areas, false);
  assertEquals(item(b, GUIDE).rewriting, false);
});

Deno.test('combine into a recording: the thing that could not be read is a save of its own again, and the answer says what was added', async () => {
  const b = backend();
  b.tables.items.push(saved(LECTURE, { type: 'recording', view: 'transcript' }), saved(GOOD, { type: 'note', hidden_in_areas: true }), saved(BAD, { type: 'note', status: 'failed', hidden_in_areas: true }));
  b.tables.item_areas.push(filed(LECTURE, SCHOOL));
  const response = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: [GOOD, BAD], into: LECTURE, at_seconds: [3, 9] }), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals([body.combined, body.added_ids, body.released_ids], ['added', [GOOD], [BAD]]);
  assertEquals([item(b, GOOD).hidden_in_areas, item(b, BAD).hidden_in_areas], [true, false]);
  assertEquals(pages(b, LECTURE), [GOOD]);
  assertEquals(b.tables.item_relations.find((row) => row.child_item_id === GOOD)?.t_seconds, 3);
});

Deno.test('combine into a photo: when the one thing added could not be read, nothing is added and the answer says so', async () => {
  const b = backend();
  b.tables.items.push(saved(PHOTO), saved(BAD, { type: 'note', status: 'failed', hidden_in_areas: true }));
  b.tables.item_areas.push(filed(PHOTO, SCHOOL));
  const response = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: [BAD], into: PHOTO }), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals([body.combined, body.added_ids, body.released_ids], ['single', [], [BAD]]);
  assertEquals([item(b, PHOTO).hidden_in_areas, item(b, BAD).hidden_in_areas], [false, false]);
  assertEquals(b.tables.items.some((row) => row.id === ASKED), false);
});

Deno.test('combine into a photo: when the one thing added never arrived, nothing is added and nothing was given back', async () => {
  const b = backend();
  b.tables.items.push(saved(PHOTO));
  const response = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: [GONE], into: PHOTO }), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  assertEquals([body.combined, body.added_ids, body.released_ids], ['single', [], []]);
});

Deno.test('combine into a photo: a new save says which things it took', async () => {
  const b = backend();
  b.tables.items.push(saved(PHOTO), saved(GOOD, { type: 'note', hidden_in_areas: true }), saved(BAD, { type: 'note', status: 'failed', hidden_in_areas: true }));
  b.tables.item_areas.push(filed(PHOTO, SCHOOL));
  const response = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: [GOOD, BAD], into: PHOTO }), b.deps);
  const body = await json(response);
  assertEquals([response.status, body.combined, body.added_ids, body.released_ids], [200, 'combining', [GOOD], [BAD]]);
  assertEquals(item(b, BAD).hidden_in_areas, false);
});

// ------------------------------------------------------------------ two things added to one save at the same moment

Deno.test('combine into a photo, twice at the same moment: the second is told to ask again, never that it cannot be added', async () => {
  const b = backend();
  b.tables.items.push(saved(PHOTO), saved(GOOD, { type: 'note', hidden_in_areas: true }), saved(OTHER, { type: 'note', hidden_in_areas: true }));
  b.tables.item_areas.push(filed(PHOTO, SCHOOL));
  const [first, second] = await Promise.all([
    handleCapture(post({ action: 'combine', id: ASKED, item_ids: [GOOD], into: PHOTO }), b.deps),
    handleCapture(post({ action: 'combine', id: ASKED_TOO, item_ids: [OTHER], into: PHOTO }), b.deps),
  ]);
  const answers = [
    [first.status, (await json(first)).error],
    [second.status, (await json(second)).error],
  ];
  const lost = answers.filter(([status]) => status !== 200);
  assertEquals(answers.filter(([status]) => status === 200).length, 1);
  assertEquals(lost, [[409, 'busy']]);
  // Whichever lost is still waiting to be added: not given back, and no second save was started.
  const won = first.status === 200 ? ASKED : ASKED_TOO;
  const waiting = first.status === 200 ? OTHER : GOOD;
  assertEquals(item(b, waiting).hidden_in_areas, true);
  assertEquals(b.tables.items.some((row) => row.id === (won === ASKED ? ASKED_TOO : ASKED)), false);
  assertEquals(pages(b, won).includes(PHOTO), true);

  // Asked again once the new save is written, it joins that save.
  Object.assign(item(b, won), { status: 'ready' });
  const again = await handleCapture(post({ action: 'combine', id: won === ASKED ? ASKED_TOO : ASKED, item_ids: [waiting], into: PHOTO }), b.deps);
  const body = await json(again);
  assertEquals([again.status, body.combined, body.guide_id, body.added_ids], [200, 'added', won, [waiting]]);
  assertEquals(pages(b, won).length, 3);
});

// ------------------------------------------------------------------ "Transcribe again" while the recording is being written

Deno.test('retranscribe: a recording that is being written for another reason answers busy', async () => {
  const b = backend();
  b.tables.items.push(saved(LECTURE, { type: 'recording', view: 'transcript', rewriting: true }));
  const response = await handleCapture(post({ action: 'retranscribe', id: LECTURE }), b.deps);
  assertEquals([response.status, (await json(response)).error], [409, 'busy']);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'retranscribe').length, 0);
});

Deno.test('retranscribe: a second tap while it is being transcribed again starts nothing new and says so', async () => {
  const b = backend();
  b.tables.items.push(saved(LECTURE, { type: 'recording', view: 'transcript', rewriting: true }));
  b.tables.job_log.push({ id: 'job-1', user_id: USER_A, item_id: LECTURE, stage: 'retranscribe', status: 'running' });
  const response = await handleCapture(post({ action: 'retranscribe', id: LECTURE }), b.deps);
  assertEquals([response.status, (await json(response)).status], [200, 'transcribing']);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'retranscribe').length, 1);
});
