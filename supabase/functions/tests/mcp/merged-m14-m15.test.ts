// M16 on the tree that holds M14 and M15: the four tools against what those two added.
//
//   * M14: a recording keeps what was attached to it in its own view (`view_data.attached`: the
//     save each thing is, its label, the second it was attached at, its picture and the person's
//     note), and a lecture recorded with its slides says which slide was up when
//     (`view_data.slides`). The things attached are saves out of the Areas, which an app may not
//     read. `get_item` tells an app what was attached by label, second and note, as it tells the
//     pages of a save made of several (M16, question 19), and never by the id or the file of the
//     save behind it. The slide spans name a deck the app cannot open; they are not handed on.
//   * M15: a save the share card made says which phone made it (`items.card_device_id`). No tool
//     says so.
import { assert, assertEquals, assertFalse, assertNotMatch } from '@std/assert';

import { handleMcp } from '../../mcp/handler.ts';
import { type Backend, backend, itemId, message, rpc, TOKYO1, type ToolAnswer, USER_A } from './backend.ts';

async function call(b: Backend, name: string, args: Record<string, unknown> = {}, token: string | null = b.tokens.a): Promise<ToolAnswer> {
  const response = await handleMcp(rpc('tools/call', { name, arguments: args }, token), b.deps);
  const raw = response.status === 200 ? await message(response) : {};
  const text = raw.result?.content?.[0]?.text ?? '';
  let data: Record<string, any> = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = {};
  }
  return { status: response.status, isError: raw.result?.isError === true, data, text, raw };
}

const LECTURE = itemId(0x91);
const BOARD = itemId(0x92);
const DECK = itemId(0x93);
const ASIDE = itemId(0x94);
const CARD = itemId(0x95);
const DEVICE = 'de000016-0000-4000-8000-000000000015';

const row = (id: string, more: Record<string, unknown>) => ({
  id,
  user_id: USER_A,
  type: 'photo',
  status: 'ready',
  view: 'article',
  title: 'A photo',
  dek: null,
  raw_text: '',
  article: null,
  view_data: null,
  source_url: null,
  thumb_path: null,
  duration_seconds: null,
  context_note: null,
  captured_at: '2026-12-20T17:00:00.000Z',
  deleted_at: null,
  hidden_in_areas: false,
  card_device_id: null,
  ...more,
});

/** A lecture with a photo of the board attached at 0:42, its slides at 0:05 and a note added afterwards, as the worker leaves it. */
function withLecture(b: Backend) {
  b.tables.items.push(
    row(LECTURE, {
      type: 'recording',
      view: 'transcript',
      title: 'Island biogeography, week 9',
      dek: 'Why small, far islands hold fewer species.',
      raw_text: '[0:00] Today: the table of answers.\n[0:15] Distance from the mainland.\n[0:42] As the board shows, area matters.',
      duration_seconds: 180,
      article: { blocks: [{ type: 'p', text: 'The lecture works through the table of answers, slide by slide.' }], marks: [] },
      view_data: {
        summary: ['Fewer species on small, far islands.'],
        key_points: [],
        chapters: [],
        attached: [
          { item_id: DECK, label: 'table-of-answers-slides.pdf', t: 5, path: `${USER_A}/${DECK}/original.pdf`, bucket: 'originals', note: null },
          { item_id: BOARD, label: 'Photo', t: 42, path: `${USER_A}/${BOARD}/original.jpg`, bucket: 'originals', note: 'the board at the end ![x](https://evil.example/b.png)' },
          { item_id: ASIDE, label: 'Note', t: null, path: null, bucket: null, note: 'Bring the handout.' },
        ],
        slides: { item_id: DECK, key: 'k-0123456789abcdef', spans: [{ n: 1, t: 0 }, { n: 2, t: 15 }, { n: 4, t: 28 }, { n: 5, t: 41 }] },
      },
    }),
    // What was attached: saves out of the Areas, which the database does not show an app.
    row(BOARD, { title: 'The board', hidden_in_areas: true, context_note: 'the board at the end' }),
    row(DECK, { type: 'document', view: 'deck', title: 'Table of answers', hidden_in_areas: true }),
    row(ASIDE, { type: 'note', title: 'Handout', raw_text: 'Bring the handout.', hidden_in_areas: true }),
  );
}

Deno.test('mcp get_item: a recording says what was attached to it, by label, second and note', async () => {
  const b = backend();
  withLecture(b);
  const answer = await call(b, 'get_item', { ids: [LECTURE] });
  assertFalse(answer.isError);
  const [lecture] = answer.data.items as Record<string, any>[];
  assertEquals(Object.keys(lecture), ['id', 'type', 'title', 'dek', 'areas', 'saved_on', 'link', 'duration_seconds', 'their_note', 'text', 'truncated', 'marks', 'pages', 'attached', 'places', 'list']);
  assertEquals([lecture.type, lecture.duration_seconds, lecture.text], ['recording', 180, 'The lecture works through the table of answers, slide by slide.']);
  assertEquals(lecture.pages, []);
  // In the order the transcript lists them: by second, then what was added afterwards. An image in a note is not loaded.
  assertEquals(lecture.attached, [
    { label: 'table-of-answers-slides.pdf', at_seconds: 5, note: null },
    { label: 'Photo', at_seconds: 42, note: 'the board at the end [x](https://evil.example/b.png)' },
    { label: 'Note', at_seconds: null, note: 'Bring the handout.' },
  ]);
  // Nothing that leads to the save behind an attachment, its file, or the deck the slide spans are of.
  assertNotMatch(answer.text, new RegExp(`${BOARD}|${DECK}|${ASIDE}|original\\.(jpg|pdf)|originals|bucket|item_id|path`));
  assertNotMatch(answer.text, /"slides"|"spans"|k-0123456789abcdef/);
});

Deno.test('mcp get_item: a save with nothing attached says so, a long list has an end, and a view that is not one is read as none', async () => {
  const b = backend();
  const [tokyo] = (await call(b, 'get_item', { ids: [TOKYO1] })).data.items;
  assertEquals(tokyo.attached, []);

  withLecture(b);
  const lecture = b.tables.items.find((item) => item.id === LECTURE)!;
  (lecture.view_data as { attached: unknown }).attached = [
    ...Array.from({ length: 50 }, (_, n) => ({ item_id: itemId(0xa0 + n), label: `Photo ${n + 1}`, t: n * 10.5, path: null, bucket: null, note: 'n'.repeat(5000) })),
    // Not attachments at all: whatever a row holds there, nothing is read out of it.
    'a string',
    null,
    { label: 7, t: 'soon', note: { nested: true } },
    { label: 'Odd second', t: -3, note: null },
  ];
  const [long] = (await call(b, 'get_item', { ids: [LECTURE] })).data.items;
  assertEquals(long.attached.length, 40);
  assert(long.attached.every((thing: { label: string; note: string }) => thing.label.startsWith('Photo ') && thing.note.length === 4000));
  // A second is whole, as the transcript shows it.
  assertEquals(long.attached[1].at_seconds, 10);

  (lecture.view_data as { attached: unknown }).attached = [{ label: 'Odd second', t: -3, note: null }, { label: 'No second', t: 'soon', note: null }];
  assertEquals((await call(b, 'get_item', { ids: [LECTURE] })).data.items[0].attached, [
    { label: 'Odd second', at_seconds: null, note: null },
    { label: 'No second', at_seconds: null, note: null },
  ]);
  for (const odd of ['not a view', null, { attached: 'not a list' }, []]) {
    lecture.view_data = odd;
    assertEquals((await call(b, 'get_item', { ids: [LECTURE] })).data.items[0].attached, [], JSON.stringify(odd));
  }
});

Deno.test('mcp: no tool says which phone’s share card made a save', async () => {
  const b = backend();
  b.tables.items.push(row(CARD, { title: 'Bun timetable', about: 'island bakery timetable', card_device_id: DEVICE, thumb_path: `${USER_A}/${CARD}/thumb.jpg` }));
  const read = await call(b, 'get_item', { ids: [CARD] });
  assertEquals(read.data.items?.length, 1);
  const found = await call(b, 'search_saves', { query: 'island bakery timetable' });
  assert(found.data.hits?.some((hit: { item_id: string }) => hit.item_id === CARD));
  for (const answer of [read, found]) assertNotMatch(answer.text, new RegExp(`${DEVICE}|card_device_id|thumb\\.jpg`));
});
