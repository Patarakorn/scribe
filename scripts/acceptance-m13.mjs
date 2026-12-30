// M13 "Capture with context, and better filing", checked against a server the way the app uses it:
//
//   * a note sent with a screenshot is read when the screenshot is filed: "friction log for my app
//     Scribe" puts a picture of a restaurant in App Notes, with no reminder to book a table;
//   * a note changed on a save that has been read writes the save again, moves a save Scribe had
//     filed, drops a suggestion that no longer fits, and never moves a save the person filed;
//   * two photos saved with a shared context become one save with a page for each photo and each
//     photo's own note beside it; without a shared context they stay two saves; a photo or a save
//     can be added to a save that exists (the shape M14 uses);
//   * the photos of such a save are never filed by themselves and make no Area, also when Scribe
//     was unsure where they go; a save is in one such save at most; photos that cannot be combined
//     are given back as saves of their own, each with the shared context (`apart`);
//   * a note typed before a save has been read takes part in the first read: the save Scribe
//     filed moves, and the suggestion is decided again;
//   * reminders follow the save: an added one takes the save's new Areas, a suggested one is made
//     again or dropped when the person moves the save, before or after it has been read;
//   * an Area keeps a line about what it holds, never over one the person wrote, and that line
//     reaches the step that files a save; nobody else can read or write it;
//   * no Area is named after how something was saved.
//
//   node scripts/acceptance-m13.mjs --local     the local stack and the stand-in model
//   node scripts/acceptance-m13.mjs             the hosted project and the real models
//
// The hosted run signs in as the test account in .acceptance-account.local (gitignored), sends the
// two screenshots in fixtures/m13 (scripts/make-fixtures-m13.py), uses the real models (about five
// minutes) and removes everything it made, the Areas it had to make included. Nothing it reads is
// printed. What a model decides is checked three times: run it three times in a row.
//
// The stand-in model tells pictures apart by their size, so the local run sends the grocery list
// and the trivia poster in fixtures/m1: by itself the grocery list is filed in Fun with a reminder
// to buy groceries, which is what the note has to overrule.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { AREA_SUMMARY_MAX } from '../supabase/functions/_shared/shared/area-summary.ts';
import { assertLocal, localStack } from './local-stack.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const local = process.argv.includes('--local');
const READY_MS = local ? 60_000 : 6 * 60_000;
const SUMMARY_MS = local ? 20_000 : 90_000;

function envFile(name) {
  const path = root + name;
  if (!existsSync(path)) return {};
  return Object.fromEntries(
    readFileSync(path, 'utf8')
      .split('\n')
      .map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/))
      .filter(Boolean)
      .map((match) => [match[1], match[2].replace(/^['"]|['"]$/g, '')]),
  );
}

let url, key, email, password, other;
if (local) {
  ({ url, publishableKey: key } = localStack());
  assertLocal(url);
  const { users } = JSON.parse(readFileSync(root + 'supabase/local/test-users.json', 'utf8'));
  ({ email, password } = users.find((user) => user.key === 'owner'));
  other = users.find((user) => user.key === 'friend');
} else {
  const app = envFile('.env.local');
  const account = envFile('.acceptance-account.local');
  url = app.EXPO_PUBLIC_SUPABASE_URL;
  key = app.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  email = account.SCRIBE_TEST_EMAIL;
  password = account.SCRIBE_TEST_PASSWORD;
  if (!url || !key) throw new Error('.env.local needs EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  if (!email || !password) throw new Error('.acceptance-account.local needs SCRIBE_TEST_EMAIL and SCRIBE_TEST_PASSWORD');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const failures = [];
const check = (ok, label) => {
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${label}`);
  if (!ok) failures.push(label);
};
const note = (label) => console.log(`  note ${label}`);

// ------------------------------------------------------------------ sessions
async function signIn(who) {
  const response = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: who.email, password: who.password }),
  });
  if (!response.ok) throw new Error(`sign-in failed with ${response.status}`);
  const session = await response.json();
  return { userId: session.user.id, headers: { apikey: key, Authorization: `Bearer ${session.access_token}` } };
}
const me = await signIn({ email, password });
const stranger = other ? await signIn(other) : null;
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const region = local ? null : (process.env.SCRIBE_FN_REGION ?? 'us-east-2');

async function call(who, path, init = {}) {
  const response = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...who.headers, 'Content-Type': 'application/json', ...init.headers } });
  const body = await response.json().catch(() => null);
  return { status: response.status, ok: response.ok, body };
}
const rest = async (path, init = {}) => {
  const answer = await call(me, path, init);
  if (!answer.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]} failed with ${answer.status}`);
  return answer.body;
};
const quietly = { Prefer: 'return=minimal' };
const back = { Prefer: 'return=representation' };
/** A call the phone would send again: a dropped connection or a busy server is not the answer. */
async function capture(body, who = me, tries = 4) {
  let answer = { status: 0, body: {} };
  for (let attempt = 0; attempt < tries; attempt++) {
    answer = await fetch(`${url}/functions/v1/capture`, { method: 'POST', headers: { ...who.headers, 'Content-Type': 'application/json', ...(region ? { 'x-region': region } : {}) }, body: JSON.stringify(body) })
      .then(async (response) => ({ status: response.status, body: await response.json().catch(() => ({})) }))
      .catch(() => ({ status: 0, body: {} }));
    if (answer.status !== 0 && answer.status < 500 && answer.status !== 429) return answer;
    await sleep(1500 * (attempt + 1));
  }
  return answer;
}
async function upload(bucket, path, bytes, type) {
  const response = await fetch(`${url}/storage/v1/object/${bucket}/${path}`, { method: 'POST', headers: { ...me.headers, 'Content-Type': type, 'x-upsert': 'true' }, body: bytes });
  if (!response.ok) throw new Error(`upload to ${bucket} failed with ${response.status}`);
}

async function until(read, done, budget) {
  const started = Date.now();
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() - started > budget) return value;
    await sleep(local ? 300 : 4000);
  }
}
const ITEM = 'id,type,status,error,view,title,dek,article,context_note,note_changed,rewriting,hidden_in_areas,import_batch_id,deleted_at';
const itemRow = async (id) => (await rest(`items?select=${ITEM}&id=eq.${id}`))[0] ?? null;
const settled = (id) => until(() => itemRow(id), (row) => row?.status === 'ready' || row?.status === 'failed', READY_MS);
const rewritten = (id) => until(() => itemRow(id), (row) => row?.rewriting === false && row?.status === 'ready', READY_MS);
const areasOf = async (id) => (await rest(`item_areas?select=area_id,assigned_by&item_id=eq.${id}`)).map((row) => row.area_id).sort();
const remindersOf = (id) => rest(`reminders?select=id,title,status,created_via&source_item_id=eq.${id}&deleted_at=is.null`);
const suggestedFor = async (id) => (await remindersOf(id)).filter((row) => row.status === 'suggested');
const same = (a, b) => a.length === b.length && [...a].sort().every((value, index) => value === [...b].sort()[index]);
/** A reminder about going to the restaurant in the pictures: what the note has to rule out. */
const RESTAURANT = /\b(book|booking|reserv\w*|table|dinner|steak\w*|restaurant|el toro)\b/i;
const aboutRestaurant = (rows) => rows.filter((row) => RESTAURANT.test(row.title ?? ''));

// ------------------------------------------------------------------ what the phone sends
const made = { items: [], areas: [], reminders: [] };
const work = mkdtempSync(`${tmpdir()}/scribe-m13-`);

/** The pictures. `width` and `height` are read from the PNG itself. */
const picture = (path) => {
  const bytes = readFileSync(root + path);
  return { path: root + path, name: path.split('/').pop(), width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
};
const FIRST = picture(local ? 'fixtures/m1/groceries.png' : 'fixtures/m13/friction-1-same-place-four-times.png');
const SECOND = picture(local ? 'fixtures/m1/batch-1-trivia.png' : 'fixtures/m13/friction-2-numbered-pins.png');

/** A JPEG no longer than `edge` on its long side: `sips` on a Mac, Pillow anywhere else. */
function jpeg(source, target, quality, edge) {
  if (process.platform === 'darwin') {
    execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality), ...(edge ? ['-Z', String(edge)] : []), source, '--out', target], { stdio: 'ignore' });
  } else {
    const script = 'import sys\nfrom PIL import Image\nimage = Image.open(sys.argv[1]).convert("RGB")\nedge = int(sys.argv[4])\nif edge: image.thumbnail((edge, edge))\nimage.save(sys.argv[2], "JPEG", quality=int(sys.argv[3]))';
    execFileSync('python3', ['-c', script, source, target, String(quality), String(edge ?? 0)], { stdio: 'ignore' });
  }
  return readFileSync(target);
}
const prepared = new Map();
/** A screenshot as the app sends it: a JPEG original, a 256 px thumbnail and a small picture for triage. */
function files(shot) {
  if (!prepared.has(shot.path)) {
    const out = (suffix) => `${work}/${shot.name}-${suffix}.jpg`;
    prepared.set(shot.path, { original: jpeg(shot.path, out('original'), 80), thumb: jpeg(shot.path, out('thumb'), 80, 256), triage: jpeg(shot.path, out('triage'), 60, 640).toString('base64') });
  }
  return prepared.get(shot.path);
}

/**
 * Saves a screenshot. `note` is what the person wrote about it, `context` what photos saved
 * together share (with `batch`). With `hold`, the file is uploaded but the server is not yet
 * told, so the save stays unread until `confirm` is called: the time the review card is up.
 */
async function saveShot(shot, { note: text, context, batch, hold = false } = {}) {
  const file = files(shot);
  const id = randomUUID();
  made.items.push(id);
  const [answer] = await Promise.all([
    capture({
      action: 'create',
      id,
      captured_at: new Date().toISOString(),
      timezone,
      type: 'screenshot',
      original: { name: shot.name.replace(/\.png$/, '.jpg'), mime: 'image/jpeg', bytes: file.original.length, width: shot.width, height: shot.height },
      triage_image: file.triage,
      ...(text ? { text } : {}),
      ...(batch ? { batch_id: batch } : {}),
      ...(context ? { context } : {}),
    }),
    upload('originals', `${me.userId}/${id}/original.jpg`, file.original, 'image/jpeg'),
    upload('derived', `${me.userId}/${id}/thumb.jpg`, file.thumb, 'image/jpeg'),
  ]);
  const confirm = async () => (await capture({ action: 'uploaded', id })).status === 200;
  const queued = hold ? true : await confirm();
  return { id, ok: answer.status === 200 && queued, answer: answer.body, status: answer.status, confirm };
}

/** The person files a save under exactly these Areas, as the app does. Returns the `moved` answer when it was a move. */
async function fileByHand(id, areaIds) {
  const was = await areasOf(id);
  await rest(`item_areas?item_id=eq.${id}&area_id=not.in.(${areaIds.join(',')})`, { method: 'DELETE', headers: quietly });
  await rest('item_areas?on_conflict=item_id,area_id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(areaIds.map((area_id) => ({ item_id: id, area_id, assigned_by: 'user' }))) });
  if (was.length === 0 || same(was, areaIds)) return null;
  return capture({ action: 'moved', id, was_area_ids: was });
}

const NOTE = 'friction log for my app Scribe';
const FIRST_NOTE = 'The same place is listed four times.';
const SECOND_NOTE = 'The pins are numbered, not named.';

// ------------------------------------------------------------------ the Areas the checks need
const areaRows = () => rest('areas?select=id,name,emoji,summary,summary_edited&deleted_at=is.null&order=sort.asc');
const before = await areaRows();
const byName = (rows, name) => rows.find((row) => row.name.toLowerCase() === name.toLowerCase());
/** Made with its cover marked done, so no cover is painted for an Area that lives a few minutes. */
async function makeArea(name, emoji, extra = {}) {
  const [row] = await rest('areas', { method: 'POST', headers: back, body: JSON.stringify({ name, emoji, created_by: 'user', sort: 900 + made.areas.length, cover_status: 'ready', ...extra }) });
  made.areas.push(row.id);
  return row;
}

const startedAt = Date.now();
/** App Notes as it was found, to put back: a hosted account may have one of its own. */
const appBefore = byName(before, 'App Notes') ?? null;
try {
  const app = appBefore ?? (await makeArea('App Notes', '📱'));
  // Somewhere a picture of a restaurant would go by itself, so the note has something to overrule.
  if (!local && !before.some((row) => /food|restaurant|eat|places/i.test(row.name))) await makeArea('Restaurants', '🍽️');
  // And two Areas besides App Notes, to move a save between.
  if (!local && (await areaRows()).filter((row) => row.id !== app.id).length < 2) await makeArea('Reading', '📚');
  const areas = await areaRows();
  const fun = byName(areas, 'Fun');
  const school = byName(areas, 'School');
  const sports = byName(areas, 'Sports');
  const travel = byName(areas, 'Travel');
  if (local && !(fun && school && sports && travel)) throw new Error('the local owner account needs its Fun, School, Sports and Travel Areas (npm run seed:local)');
  /** Two Areas that are not App Notes, to move things between. */
  const [elsewhere, further] = local ? [school, sports] : areas.filter((row) => row.id !== app.id).slice(0, 2);

  // ---------------------------------------------------------------- 1. the note travels with the capture
  console.log(`\n1. A note sent with a screenshot (${local ? 'local, stand-in model' : 'hosted, real models'})`);
  const plain = await saveShot(FIRST);
  check(plain.ok, `the screenshot alone is accepted (${plain.status})`);
  if (local) {
    check(same(plain.answer.area_ids ?? [], [fun.id]), 'by itself it is filed in Fun');
    check(plain.answer.reminder?.title === 'Buy groceries', 'and a reminder to buy groceries is suggested');
  } else {
    note(`by itself it was filed in ${(plain.answer.area_ids ?? []).map((id) => areas.find((row) => row.id === id)?.name).join(', ') || 'no Area yet'}${plain.answer.reminder ? ', with a suggested reminder' : ''}`);
  }
  const noted = await saveShot(FIRST, { note: NOTE });
  check(noted.ok, `the same screenshot with the note "${NOTE}" is accepted (${noted.status})`);
  check(same(noted.answer.area_ids ?? [], [app.id]), 'it is filed in App Notes, and nowhere else');
  check(local ? noted.answer.reminder === null : !noted.answer.reminder || !RESTAURANT.test(noted.answer.reminder.title), local ? 'no reminder is suggested' : 'no reminder about the restaurant is suggested');
  const notedRow = await settled(noted.id);
  check(notedRow?.status === 'ready', `it is read (${notedRow?.status}${notedRow?.error ? `: ${notedRow.error}` : ''})`);
  check(notedRow?.context_note === NOTE, 'the note is kept as the save’s context');
  check(same(await areasOf(noted.id), [app.id]), 'once read, it is still in App Notes only');
  const notedReminders = await suggestedFor(noted.id);
  check(local ? notedReminders.length === 0 : aboutRestaurant(notedReminders).length === 0, local ? 'and still has no suggested reminder' : 'and still has no reminder about the restaurant');
  if (local) check(notedRow?.article?.blocks?.[0]?.text === `With your note in mind: ${NOTE}`, 'the write-up was made with the note in hand');

  // ---------------------------------------------------------------- 2. a note changed on a save that was read
  console.log('\n2. A note changed on a save that has been read');
  const plainRow = await settled(plain.id);
  check(plainRow?.status === 'ready', `the screenshot without a note is read (${plainRow?.status})`);
  const plainLinks = await rest(`item_areas?select=area_id,assigned_by&item_id=eq.${plain.id}`);
  if (local) check((await suggestedFor(plain.id)).length === 1, 'it has its suggested reminder');
  const asked = await capture({ action: 'rewrite', id: plain.id, note: NOTE });
  check(asked.status === 200 && asked.body.status === 'rewriting', `changing its note asks for it to be written again (${asked.status} ${asked.body.status ?? asked.body.error ?? ''})`);
  const again = await rewritten(plain.id);
  check(again?.rewriting === false && again?.context_note === NOTE, 'it is written again, with the note kept');
  check(again?.note_changed === false, 'and the mark that its note changed is taken off once it was filed by it');
  if (plainLinks.length > 0 && plainLinks.every((link) => link.assigned_by === 'ai')) check(same(await areasOf(plain.id), [app.id]), 'Scribe had filed it, so it moves to App Notes');
  else note('it had not been filed by Scribe, so where it is was left alone');
  const leftOver = await suggestedFor(plain.id);
  check(local ? leftOver.length === 0 : aboutRestaurant(leftOver).length === 0, local ? 'the suggestion that no longer fits is gone, and none is made in its place' : 'no reminder about the restaurant is left suggested');
  if (local) check(again?.article?.blocks?.[0]?.text === `With your note in mind: ${NOTE}`, 'the write-up shows the note');

  const kept = await saveShot(SECOND);
  await settled(kept.id);
  await fileByHand(kept.id, [elsewhere.id]);
  const keptAsk = await capture({ action: 'rewrite', id: kept.id, note: NOTE });
  const keptRow = await rewritten(kept.id);
  check(keptAsk.status === 200 && keptRow?.context_note === NOTE && same(await areasOf(kept.id), [elsewhere.id]), `a save the person filed in ${elsewhere.name} takes the note and stays there`);

  console.log('\n   Another note while the save is being written again');
  // The server takes one rewrite at a time. A note that arrives while one runs is not stored, and
  // the answer must say so: it was answered `rewriting` before, and the phone took that for saved.
  const firstChange = await capture({ action: 'rewrite', id: kept.id, note: 'First change' });
  const secondChange = await capture({ action: 'rewrite', id: kept.id, note: 'Second change' });
  const afterBoth = await rewritten(kept.id);
  check(firstChange.status === 200 && firstChange.body.status === 'rewriting', `the first change is taken (${firstChange.status} ${firstChange.body.status ?? firstChange.body.error ?? ''})`);
  if (secondChange.status === 409) check(secondChange.body.error === 'busy' && afterBoth?.context_note === 'First change', 'the second is refused as busy, and the first note is the one stored');
  else check(secondChange.status === 200 && afterBoth?.context_note === 'Second change', `the first rewrite had already landed, so the second was taken and is the one stored (${secondChange.status})`);
  check(same(await areasOf(kept.id), [elsewhere.id]), 'and the save is still where the person filed it');

  console.log('\n   A note typed before the save has been read');
  const late = await saveShot(FIRST, { hold: true });
  const lateLinks = await rest(`item_areas?select=area_id,assigned_by&item_id=eq.${late.id}`);
  if (local) check(same(lateLinks.map((link) => link.area_id), [fun.id]) && late.answer.reminder?.title === 'Buy groceries', 'saved without a note, it is filed in Fun with a suggestion to buy groceries');
  const typed = await capture({ action: 'rewrite', id: late.id, note: NOTE });
  check(typed.status === 200 && typed.body.status === 'saved', `the note typed on its card is kept for the read (${typed.status} ${typed.body.status ?? typed.body.error ?? ''})`);
  check((await itemRow(late.id))?.note_changed === true, 'and marked as newer than where the save was filed');
  await late.confirm();
  // The pipeline writes `ready` one step before it files by the note and takes the mark off (some
  // tens of milliseconds). What is checked is where the save ends up, so wait for the mark, not
  // only for `ready`: a read taken in that gap failed this check about one run in four.
  const lateRow = await until(() => itemRow(late.id), (row) => (row?.status === 'ready' && row.note_changed === false) || row?.status === 'failed', READY_MS);
  check(lateRow?.status === 'ready' && lateRow.context_note === NOTE && lateRow.note_changed === false, `it is read with the note (${lateRow?.status})`);
  if (lateLinks.length > 0 && lateLinks.every((link) => link.assigned_by === 'ai')) check(same(await areasOf(late.id), [app.id]), 'Scribe had filed it, so the first read moves it to App Notes');
  else note('it had not been filed by Scribe, so where it is was left alone');
  const lateLeft = await suggestedFor(late.id);
  check(local ? lateLeft.length === 0 : aboutRestaurant(lateLeft).length === 0, local ? 'and the suggestion made without the note is gone' : 'and no reminder about the restaurant is left suggested');

  // ---------------------------------------------------------------- 3. photos saved together
  console.log('\n3. Two photos saved with a shared context');
  const areasBeforePhotos = (await areaRows()).map((row) => row.id);
  const batch = randomUUID();
  const one = await saveShot(FIRST, { note: FIRST_NOTE, context: NOTE, batch });
  const two = await saveShot(SECOND, { note: SECOND_NOTE, context: NOTE, batch });
  check(one.ok && two.ok, `both photos are accepted (${one.status}, ${two.status})`);
  check(same(one.answer.area_ids ?? [], [app.id]) && same(two.answer.area_ids ?? [], [app.id]), 'each is filed by the shared context, in App Notes');
  check(one.answer.reminder === null && two.answer.reminder === null, 'neither photo is suggested a reminder of its own');
  const hiddenNow = await rest(`items?select=id,hidden_in_areas&id=in.(${one.id},${two.id})`);
  check(hiddenNow.length === 2 && hiddenNow.every((row) => row.hidden_in_areas === true), 'neither shows in its Area by itself');

  const guideId = randomUUID();
  made.items.push(guideId);
  const combined = await capture({ action: 'combine', id: guideId, item_ids: [one.id, two.id], note: NOTE });
  check(combined.status === 200 && combined.body.combined === 'combining' && combined.body.guide_id === guideId, `asking for them as one save is accepted (${combined.status} ${combined.body.combined ?? combined.body.error ?? ''})`);
  check(same(combined.body.area_ids ?? [], [app.id]), 'the one save is in App Notes from the start');
  const twice = await capture({ action: 'combine', id: guideId, item_ids: [one.id, two.id], note: NOTE });
  check(twice.status === 200 && twice.body.guide_id === guideId && twice.body.duplicate === true, 'asked twice, it is still one save');
  const guide = await settled(guideId);
  check(guide?.status === 'ready', `the one save is written (${guide?.status}${guide?.error ? `: ${guide.error}` : ''})`);
  const pages = guide?.article?.pages ?? [];
  check(pages.length === 2 && pages[0].item_id === one.id && pages[1].item_id === two.id, `it has a page for each photo, in the order they were picked (${pages.length} pages)`);
  check(pages[0]?.note === FIRST_NOTE && pages[1]?.note === SECOND_NOTE, 'each photo’s own note is beside it');
  check(guide?.context_note === NOTE && guide?.hidden_in_areas === false, 'the shared context is its note, and it shows in its Area');
  check(same(await areasOf(guideId), [app.id]), 'it is in App Notes');
  const sources = await rest(`items?select=id,status,hidden_in_areas&id=in.(${one.id},${two.id})`);
  check(sources.length === 2 && sources.every((row) => row.status === 'ready' && row.hidden_in_areas === true), 'the two photos are kept, read, and stay out of the Area');
  const links = await rest(`item_relations?select=child_item_id,kind,status&parent_item_id=eq.${guideId}`);
  check(links.length === 2 && links.every((row) => row.kind === 'combined' && row.status === 'accepted'), 'the save lists both photos as its sources');
  const guideAreas = await areasOf(guideId);
  const pageAreas = [...(await areasOf(one.id)), ...(await areasOf(two.id))];
  check(pageAreas.every((id) => guideAreas.includes(id)), 'the photos have no Area of their own: they are filed nowhere the save is not');
  const pageReminders = [...(await suggestedFor(one.id)), ...(await suggestedFor(two.id))];
  const guideReminders = await suggestedFor(guideId);
  check(pageReminders.length === 0, 'no reminder is suggested for a photo that is a page');
  check(local ? guideReminders.length <= 1 : aboutRestaurant(guideReminders).length === 0, local ? 'and at most one for the save they became' : 'and none about the restaurant for the save they became');

  console.log('\n   Scribe was unsure where the photos go');
  // A photo nobody filed is filed by the read, or gets a new Area, some seconds after it is
  // ready. A page must not be: its links are taken away before it is read, as when triage is unsure.
  const unsure = randomUUID();
  const pageOne = await saveShot(FIRST, { note: FIRST_NOTE, context: NOTE, batch: unsure, hold: true });
  const pageTwo = await saveShot(SECOND, { context: NOTE, batch: unsure, hold: true });
  await rest(`item_areas?item_id=in.(${pageOne.id},${pageTwo.id})`, { method: 'DELETE', headers: quietly });
  await Promise.all([pageOne.confirm(), pageTwo.confirm()]);
  const unsureGuide = randomUUID();
  made.items.push(unsureGuide);
  const unsureAsk = await capture({ action: 'combine', id: unsureGuide, item_ids: [pageOne.id, pageTwo.id], note: NOTE });
  check(unsureAsk.status === 200 && unsureAsk.body.combined === 'combining', `they are asked for as one save (${unsureAsk.status} ${unsureAsk.body.combined ?? unsureAsk.body.error ?? ''})`);
  const unsureRow = await settled(unsureGuide);
  await Promise.all([settled(pageOne.id), settled(pageTwo.id)]);
  // Longer than the pipeline waits before it files a save nobody placed (15 seconds from its creation).
  await sleep(local ? 17_000 : 30_000);
  const unsureAreas = await areasOf(unsureGuide);
  const unsurePages = [...(await areasOf(pageOne.id)), ...(await areasOf(pageTwo.id))];
  check(unsureRow?.status === 'ready' && unsureAreas.length > 0, `the one save is written and filed (${unsureRow?.status}, ${unsureAreas.length} Area${unsureAreas.length === 1 ? '' : 's'})`);
  check(unsurePages.every((id) => unsureAreas.includes(id)), `its photos were not filed by themselves (${unsurePages.length} link${unsurePages.length === 1 ? '' : 's'} of their own)`);
  const areasNow = await areaRows();
  const newAreas = areasNow.filter((row) => !areasBeforePhotos.includes(row.id));
  if (local) check(newAreas.length === 0, `and no new Area was made for them (${newAreas.map((row) => row.name).join(', ') || 'none'})`);
  else check(newAreas.every((row) => !unsurePages.includes(row.id)), 'and no Area made meanwhile holds one of them');

  console.log('\n   A save is in one such save at most, and photos that cannot be combined are given back');
  const asSource = await capture({ action: 'combine', id: randomUUID(), item_ids: [guideId, pageOne.id], note: NOTE });
  check(asSource.status === 409 && asSource.body.error === 'guide_as_source', `a save made of photos is refused as a photo of another (${asSource.status} ${asSource.body.error ?? ''})`);
  const takenId = randomUUID();
  made.items.push(takenId);
  const taken = await capture({ action: 'combine', id: takenId, item_ids: [one.id, pageOne.id], note: NOTE });
  const inGuides = await rest(`item_relations?select=parent_item_id&kind=eq.combined&status=eq.accepted&in_guide=is.true&child_item_id=in.(${one.id},${pageOne.id})`);
  check(taken.status !== 200 || taken.body.combined !== 'combining', `photos that are already pages are not combined again (${taken.status} ${taken.body.combined ?? taken.body.error ?? ''})`);
  check(inGuides.length === 2 && same(inGuides.map((row) => row.parent_item_id), [guideId, unsureGuide]), 'each is still a page of its own save, and of no other');

  const givenBack = randomUUID();
  const left = await saveShot(FIRST, { note: FIRST_NOTE, context: NOTE, batch: givenBack });
  const right = await saveShot(SECOND, { context: NOTE, batch: givenBack });
  const hiddenFirst = await rest(`items?select=id&hidden_in_areas=is.true&id=in.(${left.id},${right.id})`);
  const released = await capture({ action: 'apart', item_ids: [left.id, right.id], note: NOTE });
  check(hiddenFirst.length === 2 && released.status === 200 && same(released.body.released ?? [], [left.id, right.id]), `told they will not be combined, the server gives both photos back (${released.status})`);
  const releasedAgain = await capture({ action: 'apart', item_ids: [left.id, right.id], note: NOTE });
  check(releasedAgain.status === 200 && (releasedAgain.body.released ?? []).length === 0, 'asked twice, there is nothing more to give back');
  const [leftRow, rightRow] = await Promise.all([rewritten(left.id), rewritten(right.id)]);
  check(leftRow?.hidden_in_areas === false && rightRow?.hidden_in_areas === false, 'each shows in its Area as a save of its own');
  check(leftRow?.context_note === `${NOTE}\n\n${FIRST_NOTE}` && rightRow?.context_note === NOTE, 'each has the shared context as its note, above what was written about it');
  check((await areasOf(left.id)).length > 0 && (await areasOf(right.id)).length > 0, 'and each is filed');
  const stillPages = await capture({ action: 'apart', item_ids: [one.id, two.id], note: 'not this' });
  const pagesAfter = await rest(`items?select=id,hidden_in_areas,context_note&id=in.(${one.id},${two.id})`);
  check(stillPages.status === 200 && (stillPages.body.released ?? []).length === 0 && pagesAfter.every((row) => row.hidden_in_areas === true && !String(row.context_note ?? '').includes('not this')), 'photos that are pages of a save are not taken out of it this way');
  if (stranger) {
    const theirApart = await capture({ action: 'apart', item_ids: [one.id], note: 'mine now' }, stranger);
    check((theirApart.body.released ?? []).length === 0, `another account cannot give them back either (${theirApart.status})`);
  }

  console.log('\n   Two photos saved without a shared context');
  const loose = randomUUID();
  const apart = [await saveShot(FIRST, { batch: loose }), await saveShot(SECOND, { batch: loose })];
  const apartRows = await Promise.all(apart.map((entry) => settled(entry.id)));
  check(apartRows.every((row) => row?.status === 'ready' && row.hidden_in_areas === false && row.import_batch_id === loose), 'they are two saves, each showing in its Area, as before');
  const apartLinks = await rest(`item_relations?select=id&kind=eq.combined&status=eq.accepted&child_item_id=in.(${apart.map((entry) => entry.id).join(',')})`);
  check(apartLinks.length === 0, 'and nothing combines them');

  if (local) {
    console.log('\n   Only one of the photos arrives');
    const lone = await saveShot(FIRST, { note: FIRST_NOTE, context: NOTE, batch: randomUUID() });
    const single = await capture({ action: 'combine', id: randomUUID(), item_ids: [lone.id, randomUUID()], note: NOTE });
    check(single.status === 200 && single.body.combined === 'single' && single.body.guide_id === null && single.body.id === lone.id, `the one that arrived is a save of its own (${single.status} ${single.body.combined ?? single.body.error ?? ''})`);
    const loneRow = await settled(lone.id);
    check(loneRow?.hidden_in_areas === false && String(loneRow?.context_note ?? '').includes(NOTE), 'it shows in its Area and keeps the shared context');

    console.log('\n   Adding to a save that exists (the shape M14 uses)');
    const extra = await saveShot(SECOND);
    await settled(extra.id);
    const secondGuide = randomUUID();
    made.items.push(secondGuide);
    const onto = await capture({ action: 'combine', id: secondGuide, item_ids: [extra.id], into: apart[0].id });
    check(onto.status === 200 && onto.body.combined === 'combining' && onto.body.guide_id === secondGuide, `a photo added to an ordinary save makes one save of the two (${onto.status} ${onto.body.combined ?? onto.body.error ?? ''})`);
    const ontoRow = await settled(secondGuide);
    const ontoPages = ontoRow?.article?.pages ?? [];
    check(ontoRow?.status === 'ready' && ontoPages.length === 2 && ontoPages[0].item_id === apart[0].id && ontoPages[1].item_id === extra.id, 'the save it was added to is the first page, the new photo the second');

    const more = await saveShot(FIRST, { note: 'One more for the log.' });
    await settled(more.id);
    const added = await capture({ action: 'combine', id: randomUUID(), item_ids: [more.id], into: guideId });
    check(added.status === 200 && added.body.combined === 'added' && added.body.guide_id === guideId, `a photo added to a save made of photos joins it (${added.status} ${added.body.combined ?? added.body.error ?? ''})`);
    const grown = await until(() => itemRow(guideId), (row) => row?.rewriting === false && (row?.article?.pages ?? []).length === 3, READY_MS);
    const grownPages = grown?.article?.pages ?? [];
    check(grownPages.length === 3 && grownPages[2].item_id === more.id && grownPages[0].note === FIRST_NOTE, 'it is written again with a third page, and the first two keep their notes');
    check((await itemRow(more.id))?.hidden_in_areas === true, 'the added photo leaves the Area for the save it joined');
  }

  if (stranger) {
    const theirs = await capture({ action: 'combine', id: randomUUID(), item_ids: [one.id, two.id], note: 'mine now' }, stranger);
    check(theirs.status === 404, `another account cannot combine these photos (${theirs.status})`);
    const theirMove = await capture({ action: 'moved', id: guideId, was_area_ids: [app.id] }, stranger);
    check(theirMove.status === 404, `or say it moved the save (${theirMove.status})`);
  }

  if (local) {
    // M11 with M13: a real place is one place, however many of the pictures that became one save
    // name it. The stand-in model reads the same restaurant in both of M11's pictures.
    console.log('\n   Photos of one restaurant saved together are one place');
    const steakOne = { path: `${root}fixtures/m11/steak-1.jpg`, name: 'steak-1.jpg', width: 1200, height: 1500 };
    const steakTwo = { path: `${root}fixtures/m11/steak-2.jpg`, name: 'steak-2.jpg', width: 1200, height: 1700 };
    const dinner = randomUUID();
    const DINNER = 'Where to eat in Bangkok';
    const [ember, emberAgain] = [await saveShot(steakOne, { context: DINNER, batch: dinner }), await saveShot(steakTwo, { context: DINNER, batch: dinner })];
    const dinnerGuide = randomUUID();
    made.items.push(dinnerGuide);
    const dinnerAsk = await capture({ action: 'combine', id: dinnerGuide, item_ids: [ember.id, emberAgain.id], note: DINNER });
    const dinnerRow = await settled(dinnerGuide);
    check(ember.ok && emberAgain.ok && dinnerAsk.status === 200 && dinnerRow?.status === 'ready', `the two pictures become one save (${dinnerAsk.status}, ${dinnerRow?.status})`);
    const placeRows = await rest(`places?select=item_id,name,merge_id&removed_at=is.null&item_id=in.(${ember.id},${emberAgain.id},${dinnerGuide})`);
    const ofGuide = placeRows.filter((row) => row.item_id === dinnerGuide);
    check(ofGuide.length === 1 && /ember/i.test(ofGuide[0].name), `the save has the restaurant once (${ofGuide.map((row) => row.name).join(', ') || 'no place'})`);
    check(placeRows.length === 3 && new Set(placeRows.map((row) => row.merge_id)).size === 1, `its place and the places of its two pictures are one real place (${placeRows.length} rows, ${new Set(placeRows.map((row) => row.merge_id)).size} place${new Set(placeRows.map((row) => row.merge_id)).size === 1 ? '' : 's'})`);
    const hiddenPages = await rest(`items?select=id&hidden_in_areas=is.true&id=in.(${ember.id},${emberAgain.id})`);
    check(hiddenPages.length === 2, 'the pictures are out of the Areas, so a map draws the pin of the one save only');
  }

  // ---------------------------------------------------------------- 4. reminders follow the save
  console.log('\n4. Reminders follow the save');
  // An added reminder that took the save's Areas, as the app gives it them when it is added.
  const reminderId = randomUUID();
  made.reminders.push(reminderId);
  const home = (await areasOf(apart[0].id))[0] ?? null;
  if (!home) {
    note('the save for this check was filed nowhere, so there was nothing to follow');
  } else {
    await rest('reminders', { method: 'POST', headers: quietly, body: JSON.stringify({ id: reminderId, title: 'Acceptance: look at this again', status: 'open', created_via: 'manual', source_item_id: apart[1].id }) });
    const from = (await areasOf(apart[1].id))[0] ?? home;
    await fileByHand(apart[1].id, [from]);
    await rest('reminder_areas', { method: 'POST', headers: quietly, body: JSON.stringify({ reminder_id: reminderId, area_id: from }) });
    const to = [elsewhere, further].find((row) => row.id !== from);
    const moved = await fileByHand(apart[1].id, [to.id]);
    check(moved?.status === 200 && moved.body.followed === 1, `the person moves the save to ${to.name}: its added reminder follows (${moved?.status} followed ${moved?.body.followed})`);
    const reminderAreas = async () => (await rest(`reminder_areas?select=area_id&reminder_id=eq.${reminderId}`)).map((row) => row.area_id);
    check(same(await reminderAreas(), [to.id]), `the reminder is in ${to.name} now, and only there`);
    // The person files the reminder somewhere of its own: it no longer follows.
    const own = [app, elsewhere, further].find((row) => row.id !== to.id && row.id !== from);
    await rest(`reminder_areas?reminder_id=eq.${reminderId}`, { method: 'DELETE', headers: quietly });
    await rest('reminder_areas', { method: 'POST', headers: quietly, body: JSON.stringify({ reminder_id: reminderId, area_id: own.id }) });
    const movedAgain = await fileByHand(apart[1].id, [from]);
    check(movedAgain?.status === 200 && movedAgain.body.followed === 0 && same(await reminderAreas(), [own.id]), 'a reminder the person filed elsewhere stays where they put it');
  }

  if (local) {
    const read = await saveShot(FIRST);
    await settled(read.id);
    const [suggestion] = await suggestedFor(read.id);
    check(suggestion?.title === 'Buy groceries', 'a save that has been read has its suggestion');
    const both = await fileByHand(read.id, [fun.id, school.id]);
    const remade = await suggestedFor(read.id);
    check(both?.body.suggestion === 'replaced' && remade.length === 1 && remade[0].id === suggestion?.id && remade[0].title === 'Buy groceries', `moved to Fun and School, where it still fits, the suggestion is made again under the id the card holds (${both?.body.suggestion})`);
    const away = await fileByHand(read.id, [school.id]);
    check(away?.body.suggestion === 'dropped' && (await suggestedFor(read.id)).length === 0, `moved to School alone, where it does not fit, the suggestion goes (${away?.body.suggestion})`);

    console.log('\n   Moved on its card, before it has been read');
    const early = await saveShot(FIRST, { hold: true });
    const firstId = early.answer.reminder?.id;
    check(typeof firstId === 'string', 'the card shows a suggestion as soon as the screenshot is saved');
    const soon = await fileByHand(early.id, [school.id]);
    check(soon?.status === 200 && soon.body.suggestion === 'kept', `moved to School while unread, the suggestion waits for the read (${soon?.body.suggestion})`);
    await early.confirm();
    await settled(early.id);
    check((await suggestedFor(early.id)).length === 0, 'the read is told where the save is, and the suggestion that does not fit goes');
    const stays = await saveShot(FIRST, { hold: true });
    const staysId = stays.answer.reminder?.id;
    await fileByHand(stays.id, [fun.id, school.id]);
    await stays.confirm();
    await settled(stays.id);
    const after = await suggestedFor(stays.id);
    check(after.length === 1 && after[0].id === staysId, 'moved where it still fits, the suggestion is kept under the id the card holds');
  }

  // ---------------------------------------------------------------- 5. what an Area holds
  console.log('\n5. What an Area holds');
  const summaryOf = async (id) => (await rest(`areas?select=summary,summary_edited&id=eq.${id}`))[0];
  const learned = await until(() => summaryOf(app.id), (row) => (typeof row?.summary === 'string' && row.summary.trim().length > 0) || row?.summary_edited === true, SUMMARY_MS);
  if (appBefore?.summary_edited) note('App Notes already had a line the person wrote, so Scribe wrote none');
  else {
    check(typeof learned?.summary === 'string' && learned.summary.trim().length > 0 && learned.summary.length <= AREA_SUMMARY_MAX, `after saves finished in it, App Notes has a line about what it holds (${learned?.summary?.length ?? 0} characters)`);
    if (local) check(learned?.summary?.startsWith('Holds: '), 'written from the saves that landed there');
    check(learned?.summary_edited === false, 'and it is marked as Scribe’s own');
  }
  const MINE = 'Friction logs and ideas for my app Scribe.';
  await rest(`areas?id=eq.${app.id}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ summary: MINE, summary_edited: true }) });
  const next = await saveShot(SECOND, { note: NOTE });
  await settled(next.id);
  await sleep(local ? 2500 : 20_000);
  const held = await summaryOf(app.id);
  check(same(await areasOf(next.id), [app.id]) && held?.summary === MINE && held.summary_edited === true, 'a line the person wrote is not written over when the next save lands');
  const tooLong = await call(me, `areas?id=eq.${app.id}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ summary: 'x'.repeat(AREA_SUMMARY_MAX + 1) }) });
  check(tooLong.status === 400, `a line longer than ${AREA_SUMMARY_MAX} characters is refused (${tooLong.status})`);
  if (local) {
    // An Area the stand-in knows nothing about, except through its line.
    const thesis = await makeArea('Thesis', '📜', { summary: 'Chapters, citations and committee feedback for my dissertation.', summary_edited: true });
    const led = await saveShot(SECOND, { note: 'committee feedback on the citations chapter' });
    check(same(led.answer.area_ids ?? [], [thesis.id]), 'the line reaches the step that files a save: a note that matches it lands in that Area');
  }
  if (stranger) {
    const peek = await call(stranger, `areas?select=id,summary&id=eq.${app.id}`);
    const poke = await call(stranger, `areas?id=eq.${app.id}`, { method: 'PATCH', headers: back, body: JSON.stringify({ summary: 'theirs', summary_edited: true }) });
    check(peek.ok && peek.body.length === 0 && (poke.body ?? []).length === 0 && (await summaryOf(app.id))?.summary === MINE, 'another account can neither read nor write it');
  }

  // ---------------------------------------------------------------- 6. no Area named after the medium
  if (local) {
    console.log('\n6. No Area named after how something was saved');
    const pileId = randomUUID();
    made.items.push(pileId);
    // The stand-in answers this note with a new Area called "App Screenshots", as the real model once did.
    const pile = await capture({ action: 'create', id: pileId, captured_at: new Date().toISOString(), timezone, type: 'note', text: 'Going through my screenshot pile this weekend' });
    check(pile.status === 200 && pile.body.triage && pile.body.triage.new_area === null, `the proposal is dropped when the save is filed (${pile.status})`);
    const pileRow = await settled(pileId);
    const named = (await areaRows()).filter((row) => /screenshots?$/i.test(row.name));
    check(pileRow?.status === 'ready' && named.length === 0, 'and once it is read, no such Area exists');
  }
  console.log(`\n  took ${Math.round((Date.now() - startedAt) / 1000)} s`);
} finally {
  // Leave the account as it was found.
  const quiet = (work_) => work_.catch(() => {});
  await sleep(local ? 500 : 3000);
  if (made.reminders.length > 0) await quiet(rest(`reminders?id=in.(${made.reminders.join(',')})`, { method: 'DELETE', headers: quietly }));
  if (made.items.length > 0) {
    const list = made.items.join(',');
    await quiet(fetch(`${url}/storage/v1/object/originals`, { method: 'DELETE', headers: { ...me.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: made.items.map((id) => `${me.userId}/${id}/original.jpg`) }) }));
    await quiet(fetch(`${url}/storage/v1/object/derived`, { method: 'DELETE', headers: { ...me.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: made.items.map((id) => `${me.userId}/${id}/thumb.jpg`) }) }));
    await quiet(rest(`reminders?source_item_id=in.(${list})`, { method: 'DELETE', headers: quietly }));
    await quiet(rest(`items?id=in.(${list})`, { method: 'DELETE', headers: quietly }));
  }
  // The Areas made here, and any the worker made for a save of this run that fitted nowhere.
  const extra = await areaRows()
    .then((rows) => rows.filter((row) => !before.some((known) => known.id === row.id)).map((row) => row.id))
    .catch(() => made.areas);
  if (extra.length > 0) await quiet(rest(`areas?id=in.(${extra.join(',')})`, { method: 'DELETE', headers: quietly }));
  if (appBefore) await quiet(rest(`areas?id=eq.${appBefore.id}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ summary: appBefore.summary, summary_edited: appBefore.summary_edited }) }));
  rmSync(work, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error(`\nFAILED: ${failures.length} check${failures.length === 1 ? '' : 's'} did not pass.`);
  process.exit(1);
}
console.log('PASSED: M13 acceptance checks.');
