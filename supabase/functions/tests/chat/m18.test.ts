// M18: Ask edits a save's write-up from what the person says, at once, with Undo. The edit goes
// through the person's own token, keeps what the save said before (item_revisions), has the save
// chunked again, and shows an Edited card. What it may not do is refused with a reason.
import { assert, assertEquals, assertFalse, assertStringIncludes } from '@std/assert';

import { handleChat } from '../../chat/handler.ts';
import { writeupDigest, writeupOf } from '../../_shared/shared/writeup-edit.ts';
import { ask, backend, ENV, post, read, SECRET, TOKYO1, TOKYO2, USER_A, withConsole } from './backend.ts';

type Row = Record<string, unknown>;

const BLOCKS = [
  { type: 'p', text: 'Tsukemen is ramen taken apart.' },
  { type: 'ts', at: '0:18', title: 'Dip, do not pour', text: 'A third of the noodles at a time.' },
  { type: 'img', path: `${USER_A}/${TOKYO2}/frame-1.jpg`, caption: 'The broth.' },
  { type: 'p', text: 'Finish with soup-wari.' },
];
const DEK = 'How to order it, dip it and finish the broth.';
const chip = { kind: 'item', id: TOKYO2, label: 'Tsukemen, explained' };

/** A backend where TOKYO2 has a written article, as a save Scribe wrote up does. */
function withArticle(options: Parameters<typeof backend>[0] = {}) {
  const b = backend(options);
  const item = b.tables.items.find((row) => row.id === TOKYO2)!;
  Object.assign(item, {
    dek: DEK,
    title_edited: false,
    text_edited: false,
    rewriting: false,
    updated_at: '2026-12-20T10:00:00.123456+00:00',
    article: { kicker: 'Reel', headline: item.title, dek: DEK, source_line: null, hero: null, blocks: structuredClone(BLOCKS), marks: [{ time: 18, label: 'Dip, do not pour' }], pages: [] },
  });
  return { b, item };
}
const editAsked = (text: string) => ask(text, { chips: [chip] });

Deno.test('chat: "make the summary one sentence" edits the save Ask is about, at once', async () => {
  const { b, item } = withArticle();
  const before = writeupOf(structuredClone(item));
  const answer = await read(await handleChat(post(editAsked('make the summary one sentence')), b.deps));
  await b.settled();

  // The save says it now, in the column and in its article, marked as the person's words.
  assertEquals(item.dek, 'How to order it.');
  assertEquals((item.article as Row).dek, 'How to order it.');
  assertEquals((item.article as Row).blocks, BLOCKS);
  assertEquals(item.text_edited, true);
  assertEquals(item.raw_text, 'Tsukemen, explained in ninety seconds\n\nHow to eat tsukemen in Tokyo.', 'the original is never touched');

  // What it said before is kept for Undo, with a digest of what the edit wrote.
  assertEquals(b.tables.item_revisions.length, 1);
  const revision = b.tables.item_revisions[0];
  assertEquals([revision.user_id, revision.item_id, revision.summary, revision.undone_at ?? null], [USER_A, TOKYO2, 'Shortened the summary', null]);
  assertEquals(revision.before, before);
  assertEquals(revision.after_digest, writeupDigest(writeupOf(item)));

  // Ask finds the new words: the save is chunked again.
  assertEquals(b.tables.job_log.map((job) => [job.stage, job.item_id, job.user_id, job.status]), [['reindex', TOKYO2, USER_A, 'queued']]);

  // The thread: a step, one sentence, and the Edited card with what Undo needs.
  assert(answer.steps.some((step) => step.label === 'Editing the save' && step.detail === 'Shortened the summary'));
  assert(answer.steps.some((step) => step.label === 'Reading the write-up'));
  assertEquals(answer.text, 'Done. Shortened the summary.');
  assertEquals(answer.cards, [{ kind: 'edit', item_id: TOKYO2, revision_id: revision.id, title: 'Tsukemen, explained in ninety seconds', summary: 'Shortened the summary', undone: false }]);
  assertFalse(answer.order.includes('label:Not from your saves'), 'an edit rests on the save itself');
  const stored = b.tables.messages.find((message) => message.role === 'assistant')!;
  assert((stored.parts as Row[]).some((part) => part.type === 'data-card' && (part.data as Row).kind === 'edit'));
});

Deno.test('chat: the write-up is read as numbered blocks, a picture by its caption only', async () => {
  const { b } = withArticle({ steps: [{ calls: [{ tool: 'get_writeup', input: { item_id: TOKYO2 } }] }, { text: 'Read.' }] });
  await read(await handleChat(post(editAsked('what would you change?')), b.deps));
  const prompt = b.modelCalls[1].prompt;
  assertStringIncludes(prompt, '"i":0,"type":"p"');
  assertStringIncludes(prompt, 'Dip, do not pour');
  assertStringIncludes(prompt, 'The broth.');
  assertFalse(prompt.includes('frame-1.jpg'), 'the file of a picture is not read out');
});

Deno.test('chat: an edit adds, removes and reorders blocks, and the moments follow', async () => {
  const blocks = [{ keep: 3 }, { keep: 1, title: 'Dip it, a third at a time' }, { keep: 2 }, { type: 'h', text: 'Cardio' }, { type: 'p', text: 'Walk to the shop.' }];
  const { b, item } = withArticle({
    steps: [{ calls: [{ tool: 'get_writeup', input: { item_id: TOKYO2 } }] }, { calls: [{ tool: 'edit_save', input: { item_id: TOKYO2, blocks, summary: 'Added a section on cardio' } }] }, { text: 'Done.' }],
  });
  const answer = await read(await handleChat(post(editAsked('move the ending up, drop the intro, and add a section on cardio')), b.deps));
  assertEquals((item.article as Row).blocks, [
    BLOCKS[3],
    { ...BLOCKS[1], title: 'Dip it, a third at a time' },
    BLOCKS[2],
    { type: 'h', text: 'Cardio' },
    { type: 'p', text: 'Walk to the shop.' },
  ]);
  assertEquals((item.article as Row).marks, [{ time: 18, label: 'Dip it, a third at a time' }]);
  assertEquals(item.dek, DEK);
  assertEquals(answer.cards[0].summary, 'Added a section on cardio');
});

Deno.test('chat: renaming a save marks the title as the person’s', async () => {
  const { b, item } = withArticle({
    steps: [{ calls: [{ tool: 'edit_save', input: { item_id: TOKYO2, title: 'Weekly tsukemen plan', summary: 'Renamed it' } }] }, { text: 'Done.' }],
  });
  const answer = await read(await handleChat(post(editAsked('rename it Weekly tsukemen plan')), b.deps));
  assertEquals([item.title, item.title_edited, (item.article as Row).headline], ['Weekly tsukemen plan', true, 'Weekly tsukemen plan']);
  assertEquals(answer.cards[0].title, 'Weekly tsukemen plan');
});

Deno.test('chat: an edit that adds a picture the save does not have is refused, and nothing is written', async () => {
  const { b, item } = withArticle({
    steps: [
      { calls: [{ tool: 'edit_save', input: { item_id: TOKYO2, blocks: [{ keep: 0 }, { type: 'img', path: `${USER_A}/${TOKYO1}/thumb.jpg`, caption: 'Look' }], summary: 'Added a picture' } }] },
      { text: 'I can’t add a picture.' },
    ],
  });
  const before = structuredClone(item);
  const answer = await read(await handleChat(post(editAsked('add the sushi photo')), b.deps));
  assertEquals(item, before);
  assertEquals(b.tables.item_revisions.length, 0);
  assertEquals(b.tables.job_log.length, 0);
  assertEquals(answer.cards.filter((card) => card.kind === 'edit'), []);
  assertStringIncludes(b.modelCalls[1].prompt, 'picture the save does not have');
});

Deno.test('chat: a save being written again is not edited; the model is told to wait', async () => {
  const { b, item } = withArticle({ steps: [{ calls: [{ tool: 'edit_save', input: { item_id: TOKYO2, dek: 'Shorter.', summary: 'Shortened the summary' } }] }, { text: 'Not now.' }] });
  item.rewriting = true;
  await read(await handleChat(post(editAsked('shorten the summary')), b.deps));
  assertEquals(item.dek, DEK);
  assertEquals(b.tables.item_revisions.length, 0);
  assertStringIncludes(b.modelCalls[1].prompt, 'writing this save again');
});

Deno.test('chat: another person’s save, or a save outside the chips, cannot be edited', async () => {
  for (const target of [SECRET, TOKYO1]) {
    const { b } = withArticle({ steps: [{ calls: [{ tool: 'edit_save', input: { item_id: target, dek: 'Mine now.', summary: 'Shortened the summary' } }] }, { text: 'No.' }] });
    const secret = b.tables.items.find((row) => row.id === target)!;
    const before = structuredClone(secret);
    await read(await handleChat(post(editAsked('shorten the summary')), b.deps));
    assertEquals(secret, before, target);
    assertEquals(b.tables.item_revisions.length, 0);
    assertStringIncludes(b.modelCalls[1].prompt, 'no such save');
  }
});

Deno.test('chat: with no chips, only a save found or shown in the conversation can be edited', async () => {
  // Never found: refused.
  const { b, item } = withArticle({ steps: [{ calls: [{ tool: 'edit_save', input: { item_id: TOKYO2, dek: 'Shorter.', summary: 'Shortened the summary' } }] }, { text: 'No.' }] });
  await read(await handleChat(post(ask('shorten the summary of the tsukemen reel')), b.deps));
  assertEquals(item.dek, DEK);

  // Shown by the answer before: edited.
  const shown = withArticle({ steps: [{ calls: [{ tool: 'edit_save', input: { item_id: TOKYO2, dek: 'Shorter.', summary: 'Shortened the summary' } }] }, { text: 'Done.' }] });
  shown.b.tables.conversations.push({ id: ask('x').conversation_id, user_id: USER_A, title: 'Tsukemen', context: { chips: [] }, deleted_at: null });
  shown.b.tables.messages.push(
    { id: '0e000001-0000-4000-8000-000000000000', user_id: USER_A, conversation_id: ask('x').conversation_id, role: 'user', parts: [{ type: 'text', text: 'tsukemen?' }], created_at: '2026-12-24T14:00:00.000Z' },
    {
      id: '0e000002-0000-4000-8000-000000000000',
      user_id: USER_A,
      conversation_id: ask('x').conversation_id,
      role: 'assistant',
      parts: [{ type: 'text', text: 'Here.' }, { type: 'data-card', id: 'c1', data: { kind: 'save', item_id: TOKYO2, title: 'Tsukemen', meta: '', type: 'reel', thumb_path: null } }],
      created_at: '2026-12-24T14:00:01.000Z',
    },
  );
  await read(await handleChat(post(ask('shorten its summary')), shown.b.deps));
  assertEquals(shown.item.dek, 'Shorter.');
});

Deno.test('chat: when the save cannot be queued to be chunked again, the edit is taken back', async () => {
  const env = { ...ENV, SCRIBE_QUEUE_MODE: '', SCRIBE_AWS_ACCESS_KEY_ID: 'AKIATESTTESTTESTTEST', SCRIBE_AWS_SECRET_ACCESS_KEY: 'test/secret', SCRIBE_AWS_REGION: 'us-east-2', SCRIBE_SQS_QUEUE_URL: 'https://sqs.us-east-2.amazonaws.com/123456789012/scribe-jobs' };
  const { b, item } = withArticle({ env, steps: [{ calls: [{ tool: 'edit_save', input: { item_id: TOKYO2, dek: 'Shorter.', summary: 'Shortened the summary' } }] }, { text: 'Try again.' }] });
  b.state.sqsStatus = 500;
  const before = writeupOf(structuredClone(item));
  const { output } = await withConsole(async () => await read(await handleChat(post(editAsked('shorten the summary')), b.deps)));
  assertEquals(writeupOf(item), before);
  assertEquals(b.tables.job_log.map((job) => job.status), ['failed']);
  // The revision never took: Undo has nothing to put back.
  assert(b.tables.item_revisions.every((revision) => revision.undone_at));
  assertFalse(output.includes('Shorter.'), 'no words of the save reach the log');
});

Deno.test('chat: an SQS queue takes the job when it answers', async () => {
  const env = { ...ENV, SCRIBE_QUEUE_MODE: '', SCRIBE_AWS_ACCESS_KEY_ID: 'AKIATESTTESTTESTTEST', SCRIBE_AWS_SECRET_ACCESS_KEY: 'test/secret', SCRIBE_AWS_REGION: 'us-east-2', SCRIBE_SQS_QUEUE_URL: 'https://sqs.us-east-2.amazonaws.com/123456789012/scribe-jobs' };
  const { b, item } = withArticle({ env, steps: [{ calls: [{ tool: 'edit_save', input: { item_id: TOKYO2, dek: 'Shorter.', summary: 'Shortened the summary' } }] }, { text: 'Done.' }] });
  await read(await handleChat(post(editAsked('shorten the summary')), b.deps));
  assertEquals(item.dek, 'Shorter.');
  const sent = b.calls.filter((call) => new URL(call.request.url).host.startsWith('sqs.'));
  assertEquals(sent.length, 1);
  assertStringIncludes(sent[0].body, '\\"kind\\":\\"reindex\\"');
});

Deno.test('chat: with no queue configured, Ask still answers and says editing is unavailable', async () => {
  const env = { ...ENV, SCRIBE_QUEUE_MODE: '' };
  const { b, item } = withArticle({ env, steps: [{ calls: [{ tool: 'edit_save', input: { item_id: TOKYO2, dek: 'Shorter.', summary: 'Shortened the summary' } }] }, { text: 'Not now.' }] });
  const { result } = await withConsole(async () => await read(await handleChat(post(editAsked('shorten the summary')), b.deps)));
  assertEquals(result.text, 'Not now.');
  assertEquals(item.dek, DEK);
  assertStringIncludes(b.modelCalls[1].prompt, 'not available');
});
