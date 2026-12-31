import { assert, assertEquals, assertFalse, assertStringIncludes } from '@std/assert';

import { handleCapture } from '../../capture/handler.ts';
import { languageRule } from '../../_shared/shared/language.ts';
import { backend, CAPTURE_TOKEN, FUN, ITEM, link, NOW, post, SCHOOL, sha256, share, USER_A, USER_B } from './backend.ts';

// M17: the share card waits for Send or Cancel. Send can make a new Area for the save; Cancel
// takes back the save the card made. The card is given the person's Areas as they are now, and
// triage writes in the language chosen in Profile.

const json = async (response: Response) => (await response.json()) as Record<string, any>;
const REEL = 'https://www.instagram.com/reel/C8onigiri/';
const OTHER = '9b2f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const PHONE = 'd0000001-0000-4000-8000-000000000000';

async function withPhone() {
  const b = backend();
  b.tables.devices.push({ id: PHONE, user_id: USER_A, capture_token_hash: await sha256(CAPTURE_TOKEN), last_used_at: null });
  return b;
}

// ------------------------------------------------------------------ the Areas as they are now

Deno.test('create: the card is given every live Area of its owner, in order, and nobody else’s', async () => {
  const b = await withPhone();
  b.tables.areas.push({ id: 'a0000007-0000-4000-8000-000000000000', user_id: USER_A, name: 'Gone', emoji: '🗑️', sort: 7, deleted_at: NOW.toISOString() });
  const body = await json(await handleCapture(share(link(REEL)), b.deps));
  assertEquals(
    body.areas.map((area: { name: string }) => area.name),
    ['School', 'Sports', 'Fun'],
  );
  assertEquals(Object.keys(body.areas[0]).sort(), ['emoji', 'id', 'name']);
  // The app has its own list: its answer stays as it was.
  const app = await json(await handleCapture(post(link('https://example.com/a', { id: OTHER })), b.deps));
  assertFalse('areas' in app);
});

// ------------------------------------------------------------------ Send with a new Area

Deno.test('share_settle: a new Area named on the card is made, by the person, and the save goes there', async () => {
  const b = await withPhone();
  await handleCapture(share(link(REEL)), b.deps);
  const response = await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids: [], new_area_name: '  Tokyo trip ', note: null }), b.deps);
  assertEquals(response.status, 200);
  const body = await json(response);
  const made = b.tables.areas.find((area) => area.name === 'Tokyo trip')!;
  assert(made, 'the Area was made');
  assertEquals([made.user_id, made.created_by, made.deleted_at ?? null], [USER_A, 'user', null]);
  assert(typeof made.emoji === 'string' && made.emoji.length > 0, 'it has an emoji');
  assertEquals(body.area_ids, [made.id]);
  assertEquals(body.new_area_id, made.id);
  assertEquals(b.tables.item_areas.filter((row) => row.item_id === ITEM).map((row) => [row.area_id, row.assigned_by]), [[made.id, 'user']]);
});

Deno.test('share_settle: a new Area with the name of one the person has is that one, and the chips picked stay too', async () => {
  const b = await withPhone();
  await handleCapture(share(link(REEL)), b.deps);
  const before = b.tables.areas.length;
  const body = await json(await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids: [SCHOOL], new_area_name: 'fun', note: null }), b.deps));
  assertEquals(b.tables.areas.length, before);
  assertEquals(body.area_ids.sort(), [FUN, SCHOOL].sort());
  assertEquals(body.new_area_id, FUN);
});

Deno.test('share_settle: a new Area’s name is held to what an Area’s name may be', async () => {
  const b = await withPhone();
  await handleCapture(share(link(REEL)), b.deps);
  for (const name of ['x'.repeat(61), '   ']) {
    const response = await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids: [], new_area_name: name, note: null }), b.deps);
    assertEquals(response.status, 400, JSON.stringify(name));
  }
  assertEquals(b.tables.areas.filter((area) => area.user_id === USER_A).length, 3);
});

Deno.test('share_settle: no new Area is made for a save the card may not settle', async () => {
  const b = await withPhone();
  await handleCapture(share(link(REEL)), b.deps);
  b.tables.items[0].created_at = new Date(NOW.getTime() - 60 * 60_000).toISOString();
  const late = await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids: [], new_area_name: 'Late', note: null }), b.deps);
  assertEquals(late.status, 409);
  // Another phone's card: a save it did not make.
  b.tables.items[0].created_at = NOW.toISOString();
  b.tables.items[0].card_device_id = 'd0000002-0000-4000-8000-000000000000';
  const other = await handleCapture(share({ action: 'share_settle', id: ITEM, area_ids: [], new_area_name: 'Other', note: null }), b.deps);
  assertEquals(other.status, 409);
  assertFalse(b.tables.areas.some((area) => area.name === 'Late' || area.name === 'Other'));
});

// ------------------------------------------------------------------ Cancel

Deno.test('share_cancel: the save the card just made is taken back, with the reminder Scribe suggested for it', async () => {
  const b = await withPhone();
  await handleCapture(share(link(REEL)), b.deps);
  b.tables.reminders.push(
    { id: 'r1', user_id: USER_A, title: 'Watch it', status: 'suggested', source_item_id: ITEM, deleted_at: null },
    { id: 'r2', user_id: USER_A, title: 'Kept', status: 'open', source_item_id: ITEM, deleted_at: null },
  );
  const response = await handleCapture(share({ action: 'share_cancel', id: ITEM }), b.deps);
  assertEquals(response.status, 200);
  assertEquals(await json(response), { id: ITEM, cancelled: true });
  assert(b.tables.items[0].deleted_at, 'the save is gone');
  assert(b.tables.reminders.find((row) => row.id === 'r1')!.deleted_at, 'its suggestion is gone');
  assertEquals(b.tables.reminders.find((row) => row.id === 'r2')!.deleted_at, null);
  // Sent twice (the answer was lost): the same answer, nothing else changes.
  const again = await handleCapture(share({ action: 'share_cancel', id: ITEM }), b.deps);
  assertEquals([again.status, (await json(again)).cancelled], [200, true]);
});

Deno.test('share_cancel: reaches only what this phone’s card made in the last few minutes', async () => {
  const b = await withPhone();
  // A save the app made.
  b.tables.items.push({ id: OTHER, user_id: USER_A, type: 'article', status: 'ready', source_url: 'https://example.com/b', card_device_id: null, deleted_at: null, created_at: NOW.toISOString() });
  assertEquals((await handleCapture(share({ action: 'share_cancel', id: OTHER }), b.deps)).status, 409);
  // Someone else's save.
  const theirs = 'ab000000-0000-4000-8000-000000000000';
  b.tables.items.push({ id: theirs, user_id: USER_B, type: 'article', status: 'ready', source_url: 'https://example.com/c', card_device_id: PHONE, deleted_at: null, created_at: NOW.toISOString() });
  assertEquals((await handleCapture(share({ action: 'share_cancel', id: theirs }), b.deps)).status, 404);
  // One of this card's own, an hour old.
  await handleCapture(share(link(REEL)), b.deps);
  b.tables.items.find((item) => item.id === ITEM)!.created_at = new Date(NOW.getTime() - 60 * 60_000).toISOString();
  assertEquals((await handleCapture(share({ action: 'share_cancel', id: ITEM }), b.deps)).status, 409);
  assert(b.tables.items.every((item) => !item.deleted_at), 'nothing was taken back');
});

Deno.test('share_cancel: the app may send it with its session, for a share kept while offline', async () => {
  const b = backend();
  await handleCapture(post(link(REEL)), b.deps);
  const response = await handleCapture(post({ action: 'share_cancel', id: ITEM }), b.deps);
  assertEquals(response.status, 200);
  assert(b.tables.items[0].deleted_at);
});

// ------------------------------------------------------------------ language

Deno.test('create: triage writes in the language chosen in Profile', async () => {
  const b = backend();
  b.tables.profiles.find((row) => row.id === USER_A)!.settings = { suggestions_on: true, language: 'th' };
  await handleCapture(post(link(REEL)), b.deps);
  assertStringIncludes(b.openaiCalls()[0].body, JSON.stringify(languageRule('th')).slice(1, -1));
});
