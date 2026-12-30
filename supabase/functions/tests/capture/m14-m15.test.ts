// M14 and M15 together: the capture token after "Add to this save" and attaching while recording.
//
// M14 gave `create` and `record_start` a `joins`, `combine` an `into` for every kind of save and
// `at_seconds`, and `relation` an `other_ids`. M15 widened the share card's capture token to one
// picture. Neither was written knowing the other, so these hold the rule they share: the token
// reaches none of M14's actions and none of its fields, and a save the card made never joins a
// save and is never added to one by the token. What the app does with a session is M14's own.
import { assertEquals } from '@std/assert';

import { handleCapture } from '../../capture/handler.ts';
import { link, NOW, post, share, USER_A } from './backend.ts';
import { DEVICE, picture, storageCalls, withPhone } from './m15-helpers.ts';

const json = async (response: Response) => (await response.json()) as Record<string, any>;
const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66b0${String(n).padStart(2, '0')}`;
/** A picture this phone's card saved a moment ago: everything else the token may do is about this one. */
const CARD = id(1);
/** A photo the app saved, which "Add to this save" adds to. */
const PHOTO = id(2);
/** A recording, which things are attached to while it runs. */
const LECTURE = id(3);
/** A note the app saved to join PHOTO. */
const NOTE = id(4);
const NEW = id(5);
const ASKED = id(6);
const REEL = 'https://www.instagram.com/reel/C8joins/';

const recent = new Date(NOW.getTime() - 60_000).toISOString();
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
  source_url: null,
  original_path: `${USER_A}/${itemId}/original.jpg`,
  original_mime: 'image/jpeg',
  card_device_id: null,
  captured_at: recent,
  created_at: recent,
  deleted_at: null,
  ...over,
});

async function world() {
  const b = await withPhone();
  b.tables.items.push(
    saved(CARD, { status: 'queued', card_device_id: DEVICE }),
    saved(PHOTO),
    saved(LECTURE, { type: 'recording', status: 'recording', original_path: null, original_mime: null }),
    saved(NOTE, { type: 'note', status: 'ready', hidden_in_areas: true, original_path: null, original_mime: null }),
  );
  return b;
}

/** Nothing of what the token was refused was written, stored, counted or queued. */
function untouched(b: Awaited<ReturnType<typeof world>>) {
  assertEquals(b.tables.items.map((row) => row.id).sort(), [CARD, PHOTO, LECTURE, NOTE].sort());
  assertEquals(b.tables.items.filter((row) => row.hidden_in_areas).map((row) => row.id), [NOTE]);
  assertEquals(b.tables.item_relations.length, 0);
  assertEquals(b.tables.job_log.length, 0);
  assertEquals(b.tables.usage_daily.length, 0);
  assertEquals(storageCalls(b).length, 0);
  assertEquals(b.sqsCalls().length, 0);
}

Deno.test('capture token: every action of M14 is refused, with every field M14 added', async () => {
  const b = await world();
  const refused = [
    // "Add to this save": the card's picture added to the app's photo, and something added to the card's picture.
    { action: 'combine', id: ASKED, item_ids: [CARD], into: PHOTO },
    { action: 'combine', id: ASKED, item_ids: [NOTE], into: CARD },
    // Attaching while recording, with the second it was attached at.
    { action: 'combine', id: ASKED, item_ids: [CARD], into: LECTURE, at_seconds: [42] },
    { action: 'combine', id: ASKED, item_ids: [CARD], into: LECTURE, at_seconds: [null] },
    // Two of its own pictures made one.
    { action: 'combine', id: ASKED, item_ids: [CARD, PHOTO], note: 'These go together' },
    // Undo of something added: a page named to take out.
    { action: 'relation', op: 'undo', kind: 'combined', item_id: PHOTO, other_ids: [NOTE] },
    // Giving a page back.
    { action: 'apart', item_ids: [NOTE] },
    { action: 'apart', item_ids: [CARD], note: 'Mine' },
    // A voice note recorded to be added to a save.
    { action: 'record_start', id: NEW, captured_at: NOW.toISOString(), timezone: 'UTC', title: 'Voice note', joins: PHOTO },
    // "Transcribe again", which M14 matches slides again after.
    { action: 'retranscribe', id: LECTURE },
  ];
  for (const body of refused) {
    const response = await handleCapture(share(body), b.deps);
    assertEquals(response.status, 403, JSON.stringify(body).slice(0, 80));
    assertEquals((await json(response)).error, 'not allowed with a capture token');
  }
  untouched(b);
});

Deno.test('capture token: a picture that names a save to join is refused before anything is saved, stored or counted', async () => {
  for (const joins of [PHOTO, LECTURE, CARD]) {
    const b = await world();
    const response = await handleCapture(share(picture({ id: NEW, joins })), b.deps);
    assertEquals(response.status, 403, joins);
    assertEquals((await json(response)).error, 'not allowed with a capture token');
    untouched(b);
  }
});

Deno.test('capture token: a link that names a save to join is refused too', async () => {
  const b = await world();
  const response = await handleCapture(share(link(REEL, { id: NEW, type: 'reel', joins: PHOTO })), b.deps);
  assertEquals(response.status, 403);
  assertEquals((await json(response)).error, 'not allowed with a capture token');
  untouched(b);
});

Deno.test('capture token: the same picture and link without `joins` are saved, shown in their Areas', async () => {
  // So the refusals above are for `joins` and nothing else.
  const b = await world();
  const shared = await handleCapture(share(picture({ id: NEW })), b.deps);
  assertEquals(shared.status, 200);
  const reel = await handleCapture(share(link(REEL, { id: ASKED, type: 'reel' })), b.deps);
  assertEquals(reel.status, 200);
  for (const itemId of [NEW, ASKED]) {
    const row = b.tables.items.find((entry) => entry.id === itemId)!;
    assertEquals([row.hidden_in_areas, row.card_device_id], [false, DEVICE], itemId);
  }
});

Deno.test('capture token: a card’s picture the app has since added to is a page, and its chips and note are not the card’s to settle', async () => {
  // Reachable since M14: the person shares a photo from the card, opens it in Scribe and uses
  // "Add to this save". The picture becomes the first page of a new save at once, and leaves its
  // Area only when that save has been written. M15 refused a settle for a page by the second
  // (hidden in its Area); the first moment counts now as well.
  const b = await world();
  const card = b.tables.items.find((row) => row.id === CARD)!;
  card.status = 'ready';
  const added = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: [NOTE], into: CARD }), b.deps);
  assertEquals([added.status, (await json(added)).combined], [200, 'combining']);
  assertEquals(b.tables.item_relations.filter((row) => row.child_item_id === CARD && row.in_guide).map((row) => row.parent_item_id), [ASKED]);
  assertEquals(card.hidden_in_areas, false);

  const areasBefore = b.tables.item_areas.filter((row) => row.item_id === CARD).length;
  const settle = await handleCapture(share({ action: 'share_settle', id: CARD, area_ids: [], note: 'From the card' }), b.deps);
  assertEquals([settle.status, (await json(settle)).error], [409, 'not_a_link']);
  assertEquals(card.context_note, null);
  assertEquals(card.rewriting, false);
  assertEquals(b.tables.item_areas.filter((row) => row.item_id === CARD).length, areasBefore);
  assertEquals(b.tables.corrections.length, 0);
});

Deno.test('capture token: the card may still say the file of such a page is there, so the save it is in can be written', async () => {
  // Saying "the file is there" only queues the read of the card's own picture, which the new save
  // waits for (M14). Refusing it would leave the page unread until Scribe sends it from its outbox.
  const b = await world();
  const added = await handleCapture(post({ action: 'combine', id: ASKED, item_ids: [NOTE], into: CARD }), b.deps);
  assertEquals(added.status, 200);
  b.files.add(`originals/${USER_A}/${CARD}/original.jpg`);
  const uploaded = await handleCapture(share({ action: 'uploaded', id: CARD }), b.deps);
  assertEquals([uploaded.status, (await json(uploaded)).status], [200, 'queued']);
  assertEquals(b.tables.job_log.filter((job) => job.stage === 'ingest' && job.item_id === CARD).length, 1);
});
