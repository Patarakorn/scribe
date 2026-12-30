// M11, M12 and M13 in one tree, in `capture`: a note sent while the save is already being written
// again (the answer must not read as stored), and M12's `edit` on the saves M13 makes: a guide,
// and a photo that is a page of one.
import { assertEquals } from '@std/assert';

import { handleCapture } from '../../capture/handler.ts';
import { backend, post, USER_A } from './backend.ts';

const json = async (response: Response) => (await response.json()) as Record<string, any>;
const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66af${String(n).padStart(2, '0')}`;
const ONE = id(1);
const TWO = id(2);
const GUIDE = id(9);
const APP = 'a0000004-0000-4000-8000-000000000000';
const BLOCKS = [
  { type: 'p', text: 'The Ask field is one line tall.' },
  { type: 'p', text: 'The drawer overlays the chat list.' },
];
const article = (pages: unknown[] = []) => ({ kicker: 'Guide', headline: 'Friction log', dek: 'Two things that got in the way.', source_line: 'From 2 sources, saved Dec 29', hero: null, blocks: structuredClone(BLOCKS), marks: [], pages });

const saved = (itemId: string, over: Record<string, unknown> = {}) => ({
  id: itemId,
  user_id: USER_A,
  type: 'screenshot',
  status: 'ready',
  title: `Save ${itemId.slice(-2)}`,
  dek: 'Two things that got in the way.',
  article: article(),
  raw_text: 'Words on the screen.',
  view: 'article',
  context_note: null,
  note_changed: false,
  triage: null,
  rewriting: false,
  text_edited: false,
  hidden_in_areas: false,
  captured_at: '2026-12-24T14:00:00.000Z',
  created_at: '2026-12-24T14:00:00.000Z',
  deleted_at: null,
  ...over,
});
const item = (b: ReturnType<typeof backend>, itemId: string) => b.tables.items.find((row) => row.id === itemId)! as Record<string, any>;
const jobs = (b: ReturnType<typeof backend>, stage: string) => b.tables.job_log.filter((row) => row.stage === stage);

/** A guide of two photos as the worker leaves it: ready, its photos hidden pages. */
function guide() {
  const b = backend();
  b.tables.areas.push({ id: APP, user_id: USER_A, name: 'App Notes', emoji: '📱', sort: 4, deleted_at: null });
  const pages = [ONE, TWO].map((itemId, index) => ({ label: `Photo ${index + 1}`, item_id: itemId, note: null, path: null }));
  b.tables.items.push(saved(ONE, { hidden_in_areas: true }), saved(TWO, { hidden_in_areas: true }), saved(GUIDE, { type: 'document', article: article(pages), context_note: 'friction log for my app Scribe' }));
  b.tables.item_relations.push(...[ONE, TWO].map((child, n) => ({ id: `rel-${n}`, user_id: USER_A, parent_item_id: GUIDE, child_item_id: child, kind: 'combined', status: 'accepted', in_guide: true })));
  b.tables.item_areas.push({ item_id: GUIDE, area_id: APP, user_id: USER_A, assigned_by: 'ai' });
  return b;
}

// ------------------------------------------------------------------ a note while the save is being written again

Deno.test('rewrite: another note while the save is already being written again is not stored, and the answer says so', async () => {
  const b = backend();
  b.tables.items.push(saved(ONE, { context_note: 'Old words' }));
  assertEquals((await json(await handleCapture(post({ action: 'rewrite', id: ONE, note: 'First change' }), b.deps))).status, 'rewriting');

  const second = await handleCapture(post({ action: 'rewrite', id: ONE, note: 'Second change' }), b.deps);
  // Not "rewriting": that is the answer to a note that was taken. This one was not.
  assertEquals(second.status, 409);
  assertEquals(await json(second), { error: 'busy' });
  assertEquals([item(b, ONE).context_note, item(b, ONE).rewriting, item(b, ONE).note_changed], ['First change', true, true]);
  assertEquals(jobs(b, 'rewrite').length, 1);
  assertEquals(b.sqsCalls().length, 1);
});

Deno.test('rewrite: the same note sent twice (two taps on Save) is one rewrite, and both are told it is being written', async () => {
  const b = backend();
  b.tables.items.push(saved(ONE, { context_note: 'Old words' }));
  const first = await handleCapture(post({ action: 'rewrite', id: ONE, note: 'New words' }), b.deps);
  const again = await handleCapture(post({ action: 'rewrite', id: ONE, note: '  New words ' }), b.deps);
  assertEquals([first.status, again.status], [200, 200]);
  assertEquals([(await json(first)).status, (await json(again)).status], ['rewriting', 'rewriting']);
  assertEquals(jobs(b, 'rewrite').length, 1);
});

Deno.test('rewrite: a note while "Rewrite from the original" or a page being added has the save is refused the same way', async () => {
  const original = backend();
  original.tables.items.push(saved(ONE, { text_edited: true, context_note: 'Old words' }));
  await handleCapture(post({ action: 'rewrite_original', id: ONE }), original.deps);
  assertEquals((await handleCapture(post({ action: 'rewrite', id: ONE, note: 'New words' }), original.deps)).status, 409);
  assertEquals([item(original, ONE).context_note, item(original, ONE).note_changed], ['Old words', false]);
  assertEquals(jobs(original, 'rewrite').length, 0);

  const adding = guide();
  adding.tables.items.push(saved(id(3), { type: 'photo' }));
  assertEquals((await json(await handleCapture(post({ action: 'combine', id: id(10), item_ids: [id(3)], into: GUIDE }), adding.deps))).combined, 'added');
  assertEquals((await handleCapture(post({ action: 'rewrite', id: GUIDE, note: 'Something else' }), adding.deps)).status, 409);
  assertEquals(item(adding, GUIDE).context_note, 'friction log for my app Scribe');
});

// ------------------------------------------------------------------ edit, on a guide and on a page of one

Deno.test('edit: a guide’s words are edited like any save’s, and its pages stay as they are', async () => {
  const b = guide();
  const response = await handleCapture(post({ action: 'edit', id: GUIDE, edits: { blocks: [{ index: 0, text: 'The Ask field should grow.', was: BLOCKS[0].text }] } }), b.deps);
  assertEquals([response.status, (await json(response)).status], [200, 'saved']);
  const now = item(b, GUIDE);
  assertEquals([now.text_edited, now.article.blocks[0].text, now.article.pages.length, now.raw_text], [true, 'The Ask field should grow.', 2, 'Words on the screen.']);
  assertEquals(jobs(b, 'reindex').map((row) => row.item_id), [GUIDE]);
  // The photos are not written to: an edit to the guide is the guide's.
  assertEquals([item(b, ONE).text_edited, item(b, ONE).article.blocks[0].text], [false, BLOCKS[0].text]);
});

Deno.test('edit: a photo that is a page of a guide is edited where it is; the guide is not written again and does not get the words', async () => {
  const b = guide();
  const response = await handleCapture(post({ action: 'edit', id: ONE, edits: { dek: { text: 'What I meant by this.', was: 'Two things that got in the way.' } } }), b.deps);
  assertEquals([response.status, (await json(response)).status], [200, 'saved']);
  assertEquals([item(b, ONE).dek, item(b, ONE).text_edited, item(b, ONE).hidden_in_areas], ['What I meant by this.', true, true]);
  assertEquals(jobs(b, 'reindex').map((row) => row.item_id), [ONE]);
  const now = item(b, GUIDE);
  assertEquals([now.dek, now.rewriting, now.text_edited], ['Two things that got in the way.', false, false]);
  assertEquals(jobs(b, 'combine').length + jobs(b, 'rewrite').length, 0);
});

Deno.test('edit: refused while a page is being added to the guide, as for any save being written again', async () => {
  const b = guide();
  b.tables.items.push(saved(id(3), { type: 'photo' }));
  await handleCapture(post({ action: 'combine', id: id(10), item_ids: [id(3)], into: GUIDE }), b.deps);
  const response = await handleCapture(post({ action: 'edit', id: GUIDE, edits: { blocks: [{ index: 0, text: 'Mine.', was: BLOCKS[0].text }] } }), b.deps);
  assertEquals([response.status, await json(response)], [409, { error: 'busy' }]);
  assertEquals(item(b, GUIDE).text_edited, false);
});

Deno.test('combine: a save whose words were edited is taken as a source like any other, and keeps its words and its mark', async () => {
  const b = backend();
  b.tables.areas.push({ id: APP, user_id: USER_A, name: 'App Notes', emoji: '📱', sort: 4, deleted_at: null });
  b.tables.items.push(saved(ONE, { text_edited: true, dek: 'My own summary line.' }), saved(TWO));
  b.tables.item_areas.push({ item_id: ONE, area_id: APP, user_id: USER_A, assigned_by: 'ai' }, { item_id: TWO, area_id: APP, user_id: USER_A, assigned_by: 'ai' });
  const response = await handleCapture(post({ action: 'combine', id: GUIDE, item_ids: [ONE, TWO], note: 'One log' }), b.deps);
  assertEquals([response.status, (await json(response)).combined], [200, 'combining']);
  assertEquals([item(b, ONE).text_edited, item(b, ONE).dek], [true, 'My own summary line.']);
  assertEquals(item(b, GUIDE).text_edited ?? false, false);
});
