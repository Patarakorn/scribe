// M18 in `capture`: Undo on Ask's Edited card. The save gets back exactly the words it had before
// the edit, the revision is marked undone, and the save is chunked again; refused when the save
// changed since the edit, and never for someone else's revision.
import { assertEquals } from '@std/assert';

import { handleCapture } from '../../capture/handler.ts';
import { applyWriteupEdit, writeupDigest, writeupOf } from '../../_shared/shared/writeup-edit.ts';
import { backend, ITEM, post, share, sha256, CAPTURE_TOKEN, TOKEN_B, USER_A, withConsole } from './backend.ts';

const json = async (response: Response) => (await response.json()) as Record<string, any>;
const REVISION = '5e000001-0000-4000-8000-000000000000';
const BLOCKS = [
  { type: 'p', text: 'Two broths, one mild and one spicy.' },
  { type: 'h', text: 'What to buy' },
  { type: 'p', text: 'Tofu, napa cabbage, enoki.' },
];
const ARTICLE = { kicker: 'Note', headline: 'Hot pot Saturday', dek: 'A plan for Saturday, with two broths.', source_line: null, hero: null, blocks: BLOCKS, marks: [], pages: [] };

const original = () => ({
  id: ITEM,
  user_id: USER_A,
  type: 'note',
  status: 'ready',
  title: 'Hot pot Saturday',
  title_edited: false,
  dek: 'A plan for Saturday, with two broths.',
  article: structuredClone(ARTICLE),
  raw_text: 'Hot pot Saturday: two broths.',
  rewriting: false,
  text_edited: false,
  updated_at: '2026-12-24T14:00:00.000000+00:00',
  deleted_at: null,
});

/** A save Ask edited, as the chat function leaves it: the new words in the save and the old in a revision. */
function edited(change = { dek: 'A plan for Saturday.', title: 'Weekly hot pot', blocks: [{ keep: 0 }, { keep: 2 }] }) {
  const b = backend();
  const item: Record<string, unknown> = original();
  const before = writeupOf(item);
  const result = applyWriteupEdit(before, change);
  if (!result.ok) throw new Error(result.reason);
  Object.assign(item, result.after, { updated_at: '2026-12-24T14:30:00.000000+00:00' });
  b.tables.items.push(item);
  b.tables.item_revisions = [{ id: REVISION, user_id: USER_A, item_id: ITEM, before, after_digest: writeupDigest(result.after), summary: 'Shortened the summary', created_at: '2026-12-24T14:30:00.000Z', undone_at: null }];
  return { b, item, before };
}
const undo = (token?: string) => post({ action: 'revision_undo', revision_id: REVISION }, token);
const messages = (b: ReturnType<typeof backend>) => b.sqsCalls().map((call) => JSON.parse(JSON.parse(call.body).MessageBody));

Deno.test('capture: Undo puts back exactly what the save said before Ask edited it', async () => {
  const { b, item, before } = edited();
  const response = await handleCapture(undo(), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { id: ITEM, status: 'undone' });
  assertEquals(writeupOf(item), before);
  assertEquals((item.article as Record<string, unknown>).blocks, BLOCKS);
  assertEquals(item.raw_text, 'Hot pot Saturday: two broths.');
  assertEquals(b.tables.item_revisions[0].undone_at, b.deps.now().toISOString());
  // Ask finds the old words again.
  assertEquals(b.tables.job_log.map((job) => [job.stage, job.item_id, job.user_id, job.status]), [['reindex', ITEM, USER_A, 'queued']]);
  assertEquals(messages(b).map((message) => [message.kind, message.item_id]), [['reindex', ITEM]]);
});

Deno.test('capture: Undo is refused when the save changed since the edit, and nothing changes', async () => {
  const { b, item } = edited();
  item.dek = 'Typed by hand afterwards.';
  (item.article as Record<string, unknown>).dek = 'Typed by hand afterwards.';
  const now = structuredClone(item);
  const response = await handleCapture(undo(), b.deps);
  assertEquals(response.status, 409);
  assertEquals(await json(response), { error: 'changed' });
  assertEquals(item, now);
  assertEquals(b.tables.item_revisions[0].undone_at, null);
  assertEquals(b.tables.job_log.length, 0);
});

Deno.test('capture: Undo twice is one Undo', async () => {
  const { b } = edited();
  await (await handleCapture(undo(), b.deps)).body?.cancel();
  const again = await handleCapture(undo(), b.deps);
  assertEquals(again.status, 200);
  assertEquals(await json(again), { id: ITEM, status: 'undone' });
  assertEquals(b.tables.job_log.length, 1);
});

Deno.test('capture: a save being written again is not undone now', async () => {
  const { b, item } = edited();
  item.rewriting = true;
  const response = await handleCapture(undo(), b.deps);
  assertEquals(response.status, 409);
  assertEquals(await json(response), { error: 'busy' });
  assertEquals(b.tables.item_revisions[0].undone_at, null);
});

Deno.test('capture: someone else’s revision is not found, and their save is untouched', async () => {
  const { b, item } = edited();
  const now = structuredClone(item);
  const response = await handleCapture(undo(TOKEN_B), b.deps);
  assertEquals(response.status, 404);
  await response.body?.cancel();
  assertEquals(item, now);
  assertEquals(b.tables.item_revisions[0].undone_at, null);
});

Deno.test('capture: when the save cannot be queued to be chunked again, Undo is taken back', async () => {
  const { b, item } = edited();
  const after = writeupOf(structuredClone(item));
  b.state.sqsStatus = 500;
  const { result: response, output } = await withConsole(() => handleCapture(undo(), b.deps));
  assertEquals(response.status, 503);
  await response.body?.cancel();
  assertEquals(writeupOf(item), after);
  assertEquals(b.tables.item_revisions[0].undone_at, null);
  assertEquals(b.tables.job_log.map((job) => job.status), ['failed']);
  assertEquals(output.includes('Weekly hot pot'), false, 'no words of the save reach the log');
});

Deno.test('capture: the share card’s token cannot undo an edit', async () => {
  const { b } = edited();
  b.tables.devices.push({ id: 'd0000001-0000-4000-8000-000000000000', user_id: USER_A, capture_token_hash: await sha256(CAPTURE_TOKEN) });
  const response = await handleCapture(share({ action: 'revision_undo', revision_id: REVISION }), b.deps);
  assertEquals(response.status, 403);
  await response.body?.cancel();
  assertEquals(b.tables.item_revisions[0].undone_at, null);
});

Deno.test('capture: Undo needs a revision id', async () => {
  const { b } = edited();
  for (const body of [{ action: 'revision_undo' }, { action: 'revision_undo', revision_id: 'not-a-uuid' }]) {
    const response = await handleCapture(post(body), b.deps);
    assertEquals(response.status, 400);
    await response.body?.cancel();
  }
});
