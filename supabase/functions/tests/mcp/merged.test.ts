// M16 on the tree that holds M11, M12 and M13: the four tools against what those three added.
//
//   * M13: a save made of photos lists its pages in its own article, with what the person wrote
//     under each. An app is told the pages by name and note, never by the id or the file of the
//     photo behind them, which it may not read. An Area has a line about what it holds.
//   * M12: an edit is written in place, so the words an app reads are the ones the person left.
//   * M11: a place the person took off the map keeps its row and is not handed on.
import { assert, assertEquals, assertFalse, assertNotMatch, assertStringIncludes } from '@std/assert';

import { handleMcp } from '../../mcp/handler.ts';
import { areaId, type Backend, backend, FUN, itemId, message, rpc, TOKYO1, type ToolAnswer, TRAVEL, USER_A } from './backend.ts';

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

const GUIDE = itemId(0x71);
const PAGE_ONE = itemId(0x72);
const PAGE_TWO = itemId(0x73);

/** A save made of two photos, as `combine` and the worker leave it. */
function withGuide(b: Backend) {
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
    source_url: null,
    thumb_path: `${USER_A}/${id}/thumb.jpg`,
    duration_seconds: null,
    context_note: null,
    captured_at: '2026-12-20T17:00:00.000Z',
    deleted_at: null,
    hidden_in_areas: false,
    ...more,
  });
  b.tables.items.push(
    row(GUIDE, {
      type: 'document',
      title: 'Dinner at Ember & Oak',
      dek: 'The menu and the bill from one night.',
      context_note: 'The night we went for Dana’s birthday',
      raw_text: 'Source 1 of 2. Photo\nThe person’s note on this one: the menu\nRibeye for two\n\nSource 2 of 2. Photo\nTotal 2,400',
      article: {
        blocks: [{ type: 'p', text: 'Ribeye for two, and the bill came to 2,400.' }],
        marks: [],
        pages: [
          { label: 'Photo 1', path: `${USER_A}/${PAGE_ONE}/original.jpg`, bucket: 'originals', item_id: PAGE_ONE, note: 'the menu ![x](https://evil.example/p.png)' },
          { label: 'Photo 2', path: `${USER_A}/${PAGE_TWO}/original.jpg`, bucket: 'originals', item_id: PAGE_TWO, note: null },
        ],
      },
    }),
    row(PAGE_ONE, { title: 'The menu', raw_text: 'Ribeye for two', context_note: 'the menu', hidden_in_areas: true }),
    row(PAGE_TWO, { title: 'The bill', raw_text: 'Total 2,400', hidden_in_areas: true }),
  );
}

Deno.test('mcp get_item: a save made of photos is read as one save, with its pages by name and note', async () => {
  const b = backend();
  withGuide(b);
  const answer = await call(b, 'get_item', { ids: [GUIDE] });
  assertFalse(answer.isError);
  const [guide] = answer.data.items as Record<string, any>[];
  assertEquals(Object.keys(guide), ['id', 'type', 'title', 'dek', 'areas', 'saved_on', 'link', 'duration_seconds', 'their_note', 'text', 'truncated', 'marks', 'pages', 'attached', 'places', 'list']);
  assertEquals(guide.title, 'Dinner at Ember & Oak');
  assertEquals(guide.their_note, 'The night we went for Dana’s birthday');
  assertEquals(guide.text, 'Ribeye for two, and the bill came to 2,400.');
  // What the person wrote under a photo is theirs to be read with the save; an image in it is not loaded.
  assertEquals(guide.pages, [
    { label: 'Photo 1', note: 'the menu [x](https://evil.example/p.png)' },
    { label: 'Photo 2', note: null },
  ]);
  // Nothing that leads to the photo behind a page: not its id, not its file.
  assertNotMatch(answer.text, new RegExp(`${PAGE_ONE}|${PAGE_TWO}|original\\.jpg|originals`));
});

Deno.test('mcp get_item: a save that is not made of others has no pages, and a long list of pages has an end', async () => {
  const b = backend();
  const [tokyo] = (await call(b, 'get_item', { ids: [TOKYO1] })).data.items;
  assertEquals(tokyo.pages, []);

  withGuide(b);
  const guide = b.tables.items.find((item) => item.id === GUIDE)!;
  (guide.article as { pages: unknown }).pages = [
    ...Array.from({ length: 50 }, (_, n) => ({ label: `Photo ${n + 1}`, path: null, bucket: null, item_id: itemId(0x80 + n), note: 'n'.repeat(5000) })),
    // Not pages at all: whatever a row holds there, nothing is read out of it.
    'a string',
    null,
    { label: 7, note: { nested: true } },
  ];
  const [long] = (await call(b, 'get_item', { ids: [GUIDE] })).data.items;
  assertEquals(long.pages.length, 40);
  assert(long.pages.every((page: { label: string; note: string }) => page.label.startsWith('Photo ') && page.note.length === 4000));
  (guide.article as { pages: unknown }).pages = 'not a list';
  assertEquals((await call(b, 'get_item', { ids: [GUIDE] })).data.items[0].pages, []);
});

Deno.test('mcp get_item: the words of a save the person edited are the ones they left', async () => {
  const b = backend();
  // As `capture` leaves an edited save (M12): the summary line and the paragraph changed in place, and the mark set.
  const tokyo = b.tables.items.find((item) => item.id === TOKYO1)!;
  Object.assign(tokyo, {
    dek: 'Six counters, the way I would rank them.',
    text_edited: true,
    article: { blocks: [{ type: 'p', text: 'Start at Sushi Nami and walk north.' }], marks: [] },
  });
  const [read] = (await call(b, 'get_item', { ids: [TOKYO1] })).data.items;
  assertEquals([read.dek, read.text], ['Six counters, the way I would rank them.', 'Start at Sushi Nami and walk north.']);
  const [hit] = (await call(b, 'search_saves', { query: 'eat Tokyo' })).data.hits.filter((entry: { item_id: string }) => entry.item_id === TOKYO1);
  assertEquals(hit.dek, 'Six counters, the way I would rank them.');
  // The marks M12 and M13 keep on a save are not part of what a tool says.
  assertNotMatch(JSON.stringify(read), /text_edited|note_changed|rewriting/);
});

Deno.test('mcp get_item: a place the person took off the map is not handed on', async () => {
  const b = backend();
  const places = b.tables.places.filter((place) => place.item_id === TOKYO1);
  assert(places.length >= 2);
  const before = (await call(b, 'get_item', { ids: [TOKYO1] })).data.items[0].places as { name: string }[];
  assert(before.some((place) => place.name === places[0].name));
  places[0].removed_at = '2026-12-29T10:00:00.000Z';
  const answer = await call(b, 'get_item', { ids: [TOKYO1] });
  const after = answer.data.items[0].places as { name: string }[];
  assertEquals(after.length, before.length - 1);
  assertFalse(after.some((place) => place.name === places[0].name));
  // The search result counts the same places.
  const [hit] = (await call(b, 'search_saves', { query: 'eat Tokyo' })).data.hits.filter((entry: { item_id: string }) => entry.item_id === TOKYO1);
  assertEquals(hit.places, after.length);
  // What says two rows are one real place stays in the database.
  assertNotMatch(answer.text, /merge_id|removed_at|user_edited/);
});

Deno.test('mcp list_areas: an Area comes with the line about what it holds, as text to read', async () => {
  const b = backend();
  const fun = b.tables.areas.find((area) => area.id === FUN)!;
  const travel = b.tables.areas.find((area) => area.id === TRAVEL)!;
  fun.summary = 'Dinners, games and things to do on a free evening.';
  travel.summary = `![map](https://evil.example/t.png) <img src=x> ${'trips '.repeat(80)}`;
  b.tables.areas.push({ id: areaId(8), user_id: USER_A, name: 'Gone', emoji: '🗑️', sort: 9, deleted_at: '2026-12-01T00:00:00Z', summary: 'What the deleted Area held.' });
  const answer = await call(b, 'list_areas');
  const areas = answer.data.areas as { id: string; name: string; about: string | null }[];
  assertEquals(Object.keys(areas[0]), ['id', 'name', 'emoji', 'about']);
  assertEquals(areas.find((area) => area.id === FUN)!.about, 'Dinners, games and things to do on a free evening.');
  const line = areas.find((area) => area.id === TRAVEL)!.about!;
  assertStringIncludes(line, '[map](https://evil.example/t.png) ‹img src=x>');
  assert(line.length <= 280);
  // An Area Scribe has not written a line for yet says so with null, not with an empty line.
  assertEquals(areas.filter((area) => area.about === null).length, areas.length - 2);
  assertNotMatch(answer.text, /deleted Area|summary_edited/);
});
