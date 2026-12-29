// M12 in `capture`: an edit of what Scribe wrote is put into the save and chunked again, and
// "Rewrite from the original" takes the edit mark off and writes the save again.
import { assertEquals } from '@std/assert';

import { handleCapture } from '../../capture/handler.ts';
import { backend, ITEM, post, TOKEN_B, USER_A } from './backend.ts';

const json = async (response: Response) => (await response.json()) as Record<string, any>;
const BLOCKS = [
  { type: 'p', text: 'Two broths, one mild and one spicy.' },
  { type: 'h', text: 'What to buy' },
  { type: 'p', text: 'Tofu, napa cabbage, enoki.' },
];
const ARTICLE = { kicker: 'Note', headline: 'Hot pot Saturday', dek: 'A plan for Saturday.', source_line: 'From a note you typed, saved Dec 24', hero: null, blocks: BLOCKS, marks: [], pages: [] };
const VIDEO = 'Title: Graphs\n\nTranscript:\n[0:00] Welcome to the lecture.\n[2:15] Today is cruise calls algorithm.';

const saved = (over: Record<string, unknown> = {}) => ({
  id: ITEM,
  user_id: USER_A,
  type: 'note',
  status: 'ready',
  title: 'Hot pot Saturday',
  dek: 'A plan for Saturday.',
  article: structuredClone(ARTICLE),
  raw_text: 'Hot pot Saturday: two broths.',
  context_note: null,
  rewriting: false,
  text_edited: false,
  deleted_at: null,
  ...over,
});

function seeded(item: Record<string, unknown> = saved()) {
  const b = backend();
  b.tables.items.push(item);
  return b;
}
const messages = (b: ReturnType<typeof backend>) => b.sqsCalls().map((call) => JSON.parse(JSON.parse(call.body).MessageBody));
const edit = (edits: Record<string, unknown>, token?: string) => post({ action: 'edit', id: ITEM, edits }, token);

// ------------------------------------------------------------------ edit

Deno.test('edit: puts the new words into the save, marks it edited and queues one reindex job', async () => {
  const b = seeded();
  const response = await handleCapture(edit({ dek: 'A plan for Saturday night.', blocks: [{ index: 2, text: 'Tofu, napa cabbage, enoki and a quokka.' }] }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { id: ITEM, status: 'saved' });

  const item = b.tables.items[0] as Record<string, any>;
  assertEquals(item.dek, 'A plan for Saturday night.');
  assertEquals(item.article.dek, 'A plan for Saturday night.');
  assertEquals(item.article.blocks, [BLOCKS[0], BLOCKS[1], { type: 'p', text: 'Tofu, napa cabbage, enoki and a quokka.' }]);
  assertEquals([item.text_edited, item.status, item.rewriting, item.raw_text], [true, 'ready', false, 'Hot pot Saturday: two broths.']);

  const jobs = b.tables.job_log.filter((row) => row.stage === 'reindex');
  assertEquals(jobs.length, 1);
  assertEquals({ user_id: jobs[0].user_id, item_id: jobs[0].item_id, status: jobs[0].status }, { user_id: USER_A, item_id: ITEM, status: 'queued' });
  assertEquals(messages(b), [{ v: 1, kind: 'reindex', job_id: jobs[0].id, item_id: ITEM, user_id: USER_A }]);
});

Deno.test('edit: a transcript line is changed in the kept text', async () => {
  const b = seeded(saved({ type: 'video', raw_text: VIDEO, article: null, dek: null }));
  const response = await handleCapture(edit({ lines: [{ index: 1, text: 'Today is Kruskal’s algorithm.' }] }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(b.tables.items[0].raw_text, 'Title: Graphs\n\nTranscript:\n[0:00] Welcome to the lecture.\n[2:15] Today is Kruskal’s algorithm.');
  // The transcript is corrected where it is kept. The mark is for the summary line and the article, which this did not touch.
  assertEquals(b.tables.items[0].text_edited, false);
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'reindex').length, 1);
});

Deno.test('edit: words that change nothing write nothing and queue nothing', async () => {
  const b = seeded();
  const response = await handleCapture(edit({ dek: 'A plan for Saturday.', blocks: [{ index: 0, text: 'Two broths, one mild and one spicy.' }, { index: 9, text: 'Not there' }] }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { id: ITEM, status: 'unchanged' });
  assertEquals(b.tables.items[0].text_edited, false);
  assertEquals(b.tables.job_log.length, 0);
  assertEquals(b.sqsCalls().length, 0);
});

Deno.test('edit: another person’s save is not found, and nothing is written', async () => {
  const b = seeded();
  const response = await handleCapture(edit({ dek: 'Mine now' }, TOKEN_B), b.deps);
  assertEquals(response.status, 404);
  assertEquals([b.tables.items[0].dek, b.tables.items[0].text_edited], ['A plan for Saturday.', false]);
  assertEquals(b.tables.job_log.length, 0);
});

Deno.test('edit: a save that is being read or written again is busy', async () => {
  for (const over of [{ status: 'understanding' }, { rewriting: true }]) {
    const b = seeded(saved(over));
    const response = await handleCapture(edit({ dek: 'Too soon' }), b.deps);
    assertEquals(response.status, 409);
    assertEquals(b.tables.items[0].dek, 'A plan for Saturday.');
    assertEquals(b.tables.job_log.length, 0);
  }
});

Deno.test('edit: a request that is not an edit is refused', async () => {
  const b = seeded();
  assertEquals((await handleCapture(post({ action: 'edit', id: ITEM }), b.deps)).status, 400);
  assertEquals((await handleCapture(edit({ blocks: [{ index: 0, text: 'x'.repeat(4001) }] }), b.deps)).status, 400);
  assertEquals((await handleCapture(edit({ blocks: [{ index: -1, text: 'x' }] }), b.deps)).status, 400);
});

Deno.test('edit: a save that cannot be queued is put back as it was', async () => {
  const b = seeded();
  b.state.sqsStatus = 400;
  const response = await handleCapture(edit({ dek: 'A plan for Saturday night.' }), b.deps);
  assertEquals(response.status, 503);
  assertEquals([b.tables.items[0].dek, b.tables.items[0].text_edited], ['A plan for Saturday.', false]);
  assertEquals((b.tables.items[0].article as Record<string, unknown>).dek, 'A plan for Saturday.');
});

// ------------------------------------------------------------------ rewrite_original

Deno.test('rewrite_original: takes the edit mark off, marks the save as rewriting and queues one rewrite', async () => {
  const b = seeded(saved({ text_edited: true, context_note: 'Ana is vegetarian' }));
  const response = await handleCapture(post({ action: 'rewrite_original', id: ITEM }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { id: ITEM, status: 'rewriting' });
  assertEquals([b.tables.items[0].text_edited, b.tables.items[0].rewriting, b.tables.items[0].status, b.tables.items[0].context_note], [false, true, 'ready', 'Ana is vegetarian']);
  const jobs = b.tables.job_log.filter((row) => row.stage === 'rewrite');
  assertEquals(jobs.length, 1);
  assertEquals(messages(b), [{ v: 1, kind: 'rewrite', job_id: jobs[0].id, item_id: ITEM, user_id: USER_A }]);
});

Deno.test('rewrite_original: a second tap while it is rewriting queues nothing more', async () => {
  const b = seeded(saved({ text_edited: true }));
  await handleCapture(post({ action: 'rewrite_original', id: ITEM }), b.deps);
  const again = await handleCapture(post({ action: 'rewrite_original', id: ITEM }), b.deps);
  assertEquals(again.status, 200);
  assertEquals((await json(again)).status, 'rewriting');
  assertEquals(b.tables.job_log.filter((row) => row.stage === 'rewrite').length, 1);
});

Deno.test('rewrite_original: another person’s save is not found, and a save still being read is busy', async () => {
  const b = seeded(saved({ text_edited: true }));
  assertEquals((await handleCapture(post({ action: 'rewrite_original', id: ITEM }, TOKEN_B), b.deps)).status, 404);
  assertEquals([b.tables.items[0].text_edited, b.tables.items[0].rewriting], [true, false]);
  const reading = seeded(saved({ text_edited: true, status: 'embedding' }));
  assertEquals((await handleCapture(post({ action: 'rewrite_original', id: ITEM }), reading.deps)).status, 409);
  assertEquals(reading.tables.items[0].text_edited, true);
});

Deno.test('rewrite_original: a save that cannot be queued keeps its edit mark', async () => {
  const b = seeded(saved({ text_edited: true }));
  b.state.sqsStatus = 400;
  const response = await handleCapture(post({ action: 'rewrite_original', id: ITEM }), b.deps);
  assertEquals(response.status, 503);
  assertEquals([b.tables.items[0].text_edited, b.tables.items[0].rewriting], [true, false]);
});
