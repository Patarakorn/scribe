// M15 checks that need the server, made the way the share card makes them when it is given a
// picture (docs/PLAN-M10-M16.md, "M15 Quick capture from outside the app"):
//
//   * the phone's capture token saves one picture: the server keeps the thumbnail, signs one
//     upload address, the picture is PUT there with no session, the card says it is there, and
//     the save is read like a photo picked in the app;
//   * the address is good for that one path and never replaces a file; it takes a file whenever
//     nothing is at the path, for two hours (Storage's rule, shown here as it is), and what it
//     takes is whatever the bucket takes, so the server and the worker look at the file themselves;
//   * the card's Areas and note settle the picture as they settle a link;
//   * everything else a token could not do, it still cannot do: PDFs, photos saved as one,
//     notes, every other action, an older picture, another person's save; and with a token
//     alone nothing can be read, from the database or from storage;
//   * the day's capture limit refuses a picture before anything is stored or signed, also when
//     the same picture is sent six times at once, and whatever time zone the request names;
//   * what the first review found (section 5): a token does not reach a save the app made, another
//     phone's save or a deleted one; a settle teaches triage one thing per save; a thumbnail must
//     be a small JPEG; a date in another year is not kept; a file that is not a JPEG is not read;
//   * since the merge with M14: the token reaches none of M14's actions or its `joins` (section 3),
//     and (local only, section 8) one pass of the daily sweeper removes a card's picture that
//     never arrived, also one that is a page, and shows again one that arrived and is hidden
//     behind nothing.
//
//   node scripts/acceptance-m15.mjs --local     the local stack, the stand-in model
//   node scripts/acceptance-m15.mjs             the hosted project, once `capture` is deployed
//
// The hosted run signs in as the test account in .acceptance-account.local (gitignored) and
// removes everything it made: saves, the device row, the files. The checks that need a second
// person or the server's own key (an older picture, the day's limit) run locally only; they are
// also in the function tests. No token and nothing that is read is printed.
// What only a phone can show (the card over another app, the Shortcut, Back Tap) is in
// docs/verify/m15.md.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { assertLocal, localStack } from './local-stack.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const local = process.argv.includes('--local');
const READY_BUDGET_MS = local ? 40_000 : 240_000;
/** The same number as packages/shared/src/usage.ts. */
const CAPTURES_PER_DAY = 100;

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

let url, key, secret, email, password, other;
if (local) {
  ({ url, publishableKey: key, secretKey: secret } = localStack());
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

// ------------------------------------------------------------------ the picture, as the card makes it
// The card turns what it is given into a JPEG no longer than 2048 pixels, a 256-pixel thumbnail
// and a 640-pixel copy for triage (targets/share/SharePicture.swift). These three are that.
const PICTURE = readFileSync(root + 'fixtures/m15/shared.jpg');
const THUMB = readFileSync(root + 'fixtures/m15/shared-thumb.jpg');
const TRIAGE = readFileSync(root + 'fixtures/m15/shared-triage.jpg');

/** A JPEG's size, from its own header. */
function jpegSize(bytes) {
  let at = 2;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) break;
    const marker = bytes[at + 1];
    const length = bytes.readUInt16BE(at + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    at += 2 + length;
  }
  throw new Error('fixtures/m15/shared.jpg is not a JPEG this script can read');
}
const SIZE = jpegSize(PICTURE);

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
const regionHeader = region ? { 'x-region': region } : {};
/** The day the server counts against: today where this person is. */
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date());

/** A REST call as `who`. Never throws: the status is part of what is checked. */
async function call(who, path, init = {}) {
  const response = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...who, 'Content-Type': 'application/json', ...init.headers } });
  const body = await response.json().catch(() => null);
  return { status: response.status, ok: response.ok, body };
}
const restAs = async (who, path, init = {}) => {
  const answer = await call(who.headers, path, init);
  if (!answer.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]} failed with ${answer.status}`);
  return answer.body;
};
const rest = (path, init = {}) => restAs(me, path, init);
/** The server's own key: local only, for what no person may write (the day's count, a save's age). */
const serverHeaders = secret ? { apikey: secret, Authorization: `Bearer ${secret}` } : null;
const quietly = { Prefer: 'return=minimal' };

/** The capture function, called with a session (the app) or with a capture token (the share card). */
async function capture(headers, body) {
  const response = await fetch(`${url}/functions/v1/capture`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...regionHeader, ...headers }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}
const asApp = (who) => who.headers;
/** What the card sends: the project's publishable key, and the token in its own header. */
const asCard = (token) => ({ apikey: key, Authorization: `Bearer ${key}`, 'x-capture-token': token });

/** The request the card sends for a picture. */
const pictureBody = (id, over = {}) => ({
  action: 'create',
  id,
  captured_at: new Date().toISOString(),
  timezone,
  type: 'photo',
  original: { name: 'IMG_0412.jpg', mime: 'image/jpeg', bytes: PICTURE.length, width: SIZE.width, height: SIZE.height },
  triage_image: TRIAGE.toString('base64'),
  thumb: THUMB.toString('base64'),
  ...over,
});

/**
 * The card's upload: the address the server signed, the bytes, and the type. `headers` are the
 * project's public key, which the card sends as it does on every request (targets/share/ShareAPI.swift);
 * left out, the address is tried with nothing but itself.
 */
const PUBLIC_KEY = { apikey: key, Authorization: `Bearer ${key}` };
async function put(uploadPath, bytes = PICTURE, type = 'image/jpeg', headers = {}) {
  const response = await fetch(`${url}${uploadPath}`, { method: 'PUT', headers: { 'Content-Type': type, ...headers }, body: bytes });
  await response.arrayBuffer().catch(() => null);
  return response;
}

/** A file in storage, read as `who`. Null when they cannot have it. */
async function download(who, bucket, path) {
  const response = await fetch(`${url}/storage/v1/object/authenticated/${bucket}/${path}`, { headers: who });
  if (!response.ok) {
    await response.arrayBuffer().catch(() => null);
    return null;
  }
  return Buffer.from(await response.arrayBuffer());
}

/** A token as the app makes it at sign-in: 32 random bytes, and only its hash goes to the server. */
function newToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: createHash('sha256').update(token).digest('hex') };
}

const ITEM = 'id,type,status,error,title,original_path,original_mime,thumb_path,context_note,import_batch_id,hidden_in_areas,item_areas(area_id,assigned_by)';
const itemOf = async (id, who = me) => (await restAs(who, `items?select=${ITEM}&id=eq.${id}`))[0] ?? null;
async function settled(id, who = me) {
  const started = Date.now();
  for (;;) {
    const row = await itemOf(id, who);
    if (row && (row.status === 'ready' || row.status === 'failed')) return row;
    if (Date.now() - started > READY_BUDGET_MS) return row ?? null;
    await sleep(local ? 500 : 3000);
  }
}
const ingestJobs = async (id) => (await rest(`job_log?select=id&item_id=eq.${id}&stage=eq.ingest`)).length;
/** When a signed upload address says it stops working, in seconds from now. Null when it does not say. */
function addressLife(uploadPath) {
  try {
    const token = new URL(`${url}${uploadPath}`).searchParams.get('token') ?? '';
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return typeof claims.exp === 'number' ? claims.exp - Date.now() / 1000 : null;
  } catch {
    return null;
  }
}
/** The day the server counts a token's capture on: today in the zone stored for the person, not the request's. */
const storedZone = async () => (await rest(`profiles?select=timezone&id=eq.${me.userId}`))[0]?.timezone ?? 'UTC';
const dayIn = (zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date());
const countOn = async (day) => {
  const usage = await fetch(`${url}/rest/v1/usage_daily?select=captures&user_id=eq.${me.userId}&day=eq.${day}`, { headers: serverHeaders });
  return (await usage.json())[0]?.captures ?? 0;
};
const setCount = async (day, captures) => {
  const set = await fetch(`${url}/rest/v1/usage_daily?on_conflict=user_id,day`, { method: 'POST', headers: { ...serverHeaders, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ user_id: me.userId, day, captures }) });
  if (!set.ok) throw new Error(`could not set the day’s count (${set.status})`);
};

const made = { items: [], strangerItems: [], devices: [], strangerDevices: [] };
let usageBefore;

try {
  console.log(`Signed in. ${local ? 'Local stack, stand-in model.' : 'Hosted project, real model.'}\n`);
  const areas = await rest('areas?select=id,name&deleted_at=is.null&order=sort&limit=3');
  if (areas.length < 2) throw new Error('the account needs at least two Areas');

  const mine = newToken();
  const device = await call(me.headers, 'devices', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ capture_token_hash: mine.hash }) });
  const deviceId = device.body?.[0]?.id ?? null;
  if (!deviceId) throw new Error(`could not register a capture token (${device.status})`);
  made.devices.push(deviceId);

  // ---------------------------------------------------------------- 1. the card saves a picture
  console.log('1. The share card saves a picture with the capture token');
  const shared = randomUUID();
  made.items.push(shared);
  const original = `${me.userId}/${shared}/original.jpg`;
  const thumb = `${me.userId}/${shared}/thumb.jpg`;
  const started = Date.now();
  const first = await capture(asCard(mine.token), pictureBody(shared));
  check(first.status === 200 && first.body.status === 'queued', `the picture is saved (${first.status}, in ${Date.now() - started} ms)`);
  const address = typeof first.body.upload_path === 'string' ? first.body.upload_path : '';
  check(address.startsWith(`/storage/v1/object/upload/sign/originals/${original}?token=`), 'the answer names one upload address, for this picture’s own path in its owner’s folder');
  check(Array.isArray(first.body.area_ids) && first.body.triage !== undefined, `the answer says where it was filed, for the card’s chips (${first.body.area_ids?.length ?? 'none'} Area${first.body.area_ids?.length === 1 ? '' : 's'})`);

  const saved = await itemOf(shared);
  check(saved?.type === 'photo' && saved.original_path === original && saved.thumb_path === thumb && saved.original_mime === 'image/jpeg', 'the save is this person’s, a photo, with the paths the app would give it');
  check((await ingestJobs(shared)) === 0, 'nothing reads it before the file is there');

  const keptThumb = await download(me.headers, 'derived', thumb);
  check(keptThumb !== null && keptThumb.equals(THUMB), 'the server kept the thumbnail the card sent, and its owner can see it');

  const early = await capture(asCard(mine.token), { action: 'uploaded', id: shared });
  check(early.status === 409 && early.body.error === 'original_missing', `“the file is there” before it is: refused (${early.status}, ${early.body.error ?? 'no reason'})`);

  const sent = address ? await put(address, PICTURE, 'image/jpeg', PUBLIC_KEY) : null;
  check(sent?.ok === true, `the picture is put at the signed address as the card does it: the public key, no token and no session (${sent?.status ?? 'no address'})`);
  const inStorage = await download(me.headers, 'originals', original);
  check(inStorage !== null && inStorage.equals(PICTURE), 'it is in storage as it was sent, where the pipeline looks for it');

  const twice = address ? await put(address, THUMB) : null;
  check(twice !== null && !twice.ok, `the address cannot be used to replace the file (${twice?.status ?? 'no address'})`);
  const after = await download(me.headers, 'originals', original);
  check(after !== null && after.equals(PICTURE), 'which is still the picture that was sent');

  const again = await capture(asCard(mine.token), pictureBody(shared));
  check(again.status === 200 && again.body.duplicate === true && again.body.uploaded === true && !('upload_path' in again.body), 'the same request sent again is the same save: the file is there, and no new address is given');

  const said = await capture(asCard(mine.token), { action: 'uploaded', id: shared });
  check(said.status === 200 && said.body.status === 'queued', `the card says the file is there, and the read is queued (${said.status})`);
  const saidAgain = await capture(asCard(mine.token), { action: 'uploaded', id: shared });
  check(saidAgain.status === 200 && (await ingestJobs(shared)) === 1, 'said twice, it is queued once');

  const wanted = areas[1].id;
  const settle = await capture(asCard(mine.token), { action: 'share_settle', id: shared, area_ids: [wanted], note: '  Flyer from the gym wall  ' });
  check(settle.status === 200 && JSON.stringify(settle.body.area_ids) === JSON.stringify([wanted]), `the card’s chip and note settle it, as they settle a link (${settle.status})`);

  const read = await settled(shared);
  check(read?.status === 'ready', `the save is read (${read?.status ?? 'missing'}${read?.error ? `: ${read.error}` : ''})`);
  check(Boolean(read?.title), 'and has a title');
  check(read?.item_areas.length === 1 && read.item_areas[0].area_id === wanted && read.item_areas[0].assigned_by === 'user', 'it is in the Area picked on the card, as the person’s own choice');
  check(read?.context_note === 'Flyer from the gym wall', 'with the note typed on the card as its context');

  // ---------------------------------------------------------------- 2. the address is for a picture, and for that file
  console.log('\n2. A second picture, shared in the same go, with its Areas and note sent along');
  const second = randomUUID();
  made.items.push(second);
  const batch = randomUUID();
  const two = await capture(asCard(mine.token), pictureBody(second, { type: 'screenshot', text: 'Second of two', area_ids: [areas[0].id], batch_id: batch }));
  check(two.status === 200 && typeof two.body.upload_path === 'string', `saved, with its own address (${two.status})`);
  const twoRow = await itemOf(second);
  check(twoRow?.type === 'screenshot' && twoRow.import_batch_id === batch && twoRow.context_note === 'Second of two' && twoRow.hidden_in_areas === false, 'a screenshot of the same batch, with its note, and a save of its own');
  check(twoRow?.item_areas.length === 1 && twoRow.item_areas[0].area_id === areas[0].id && twoRow.item_areas[0].assigned_by === 'user', 'filed where the card said');
  const twoAddress = two.body.upload_path ?? '';
  const page = await put(twoAddress, Buffer.from('<html><script>alert(1)</script></html>'), 'text/html');
  check(!page.ok, `a web page is refused at the address (${page.status})`);
  const elsewhere = await put(twoAddress.replace(second, randomUUID()));
  check(!elsewhere.ok, `the address is not good for any other path (${elsewhere.status})`);
  const noToken = await put(twoAddress.split('?')[0]);
  check(!noToken.ok, `and the path without its signature takes nothing (${noToken.status})`);
  const lostAnswer = await capture(asCard(mine.token), pictureBody(second, { type: 'screenshot' }));
  check(lostAnswer.status === 200 && lostAnswer.body.duplicate === true && typeof lostAnswer.body.upload_path === 'string' && !('uploaded' in lostAnswer.body), 'asked again before the file is there, the card gets an address again');
  const life = addressLife(twoAddress);
  check(life !== null && life > 7000 && life < 7300, `the address says how long it lasts: two hours (${life === null ? 'it does not say' : `${Math.round(life / 60)} min`})`);
  const twoSent = await put(lostAnswer.body.upload_path ?? twoAddress);
  check(twoSent.ok, `and the picture goes up, this time with nothing but the address (${twoSent.status})`);
  // What the address is good for, as Storage has it: not once, but whenever nothing is at the path.
  const replaced = await put(twoAddress, THUMB);
  check(!replaced.ok, `with a file there, the first address takes nothing either (${replaced.status})`);
  const gone = await fetch(`${url}/storage/v1/object/originals/${me.userId}/${second}/original.jpg`, { method: 'DELETE', headers: me.headers });
  await gone.arrayBuffer().catch(() => null);
  if (gone.ok) {
    const reused = await put(twoAddress);
    check(reused.ok, `with the file removed, the same address takes a file again: it is good until a file is there, for two hours, not once (${reused.status})`);
  } else {
    note(`the file could not be removed to show the address used again (${gone.status}); docs/verify/m15.md says what the address is good for`);
    check(false, 'the address used again after its file was removed could not be shown');
  }
  const twoSaid = await capture(asCard(mine.token), { action: 'uploaded', id: second });
  const twoRead = twoSaid.status === 200 ? await settled(second) : null;
  check(twoRead?.status === 'ready', `and is read (${twoRead?.status ?? twoSaid.status})`);

  // ---------------------------------------------------------------- 3. what the token still cannot do
  console.log('\n3. What a capture token still cannot do');
  const appNote = randomUUID();
  made.items.push(appNote);
  const noted = await capture(asApp(me), { action: 'create', id: appNote, captured_at: new Date().toISOString(), timezone, type: 'note', text: 'A note made in the app, for the token to fail on.' });
  if (noted.status !== 200) throw new Error(`could not make a note as the app (${noted.status})`);
  const refused = [
    ['save a PDF', pictureBody(randomUUID(), { type: 'document', original: { name: 'a.pdf', mime: 'application/pdf', bytes: 1000 }, triage_image: undefined, thumb: undefined })],
    ['save a picture without its thumbnail', pictureBody(randomUUID(), { thumb: undefined })],
    ['save a photo as a page of several saved as one', pictureBody(randomUUID(), { batch_id: randomUUID(), context: 'Trip notes' })],
    ['save a note', { action: 'create', id: randomUUID(), captured_at: new Date().toISOString(), timezone, type: 'note', text: 'From a stolen token' }],
    ['put saves together', { action: 'combine', id: randomUUID(), item_ids: [shared, second] }],
    ['take saves apart', { action: 'apart', item_ids: [shared] }],
    ['retry a save', { action: 'retry', id: shared }],
    ['rewrite a save’s note', { action: 'rewrite', id: shared, note: 'changed' }],
    ['move a save’s reminders', { action: 'moved', id: shared, was_area_ids: [] }],
    ['start a recording', { action: 'record_start', id: randomUUID(), captured_at: new Date().toISOString(), timezone, title: 'Lecture' }],
    ['add a fact to the profile', { action: 'memory', kind: 'fact', id: randomUUID(), text: 'I live in Tokyo' }],
    ['paint a cover', { action: 'cover', area_id: areas[0].id }],
    ['wake the function', { action: 'warm' }],
    // M14, which met this branch after it was written: nothing the card saves joins a save, and nothing is added by the token.
    ['save a picture that joins a save', pictureBody(randomUUID(), { joins: appNote })],
    ['save a link that joins a save', { action: 'create', id: randomUUID(), captured_at: new Date().toISOString(), timezone, type: 'article', url: `https://example.com/m15-joins/${randomUUID()}`, joins: appNote }],
    ['add its picture to a save', { action: 'combine', id: randomUUID(), item_ids: [shared], into: appNote }],
    ['add to its own picture', { action: 'combine', id: randomUUID(), item_ids: [appNote], into: shared }],
    ['attach its picture to a recording at a second', { action: 'combine', id: randomUUID(), item_ids: [shared], into: appNote, at_seconds: [3] }],
    ['take a page out of a save', { action: 'relation', op: 'undo', kind: 'combined', item_id: appNote, other_ids: [shared] }],
    ['record a voice note to add to a save', { action: 'record_start', id: randomUUID(), captured_at: new Date().toISOString(), timezone, title: 'Voice note', joins: appNote }],
    ['transcribe a recording again', { action: 'retranscribe', id: appNote }],
  ];
  for (const [label, body] of refused) {
    const answer = await capture(asCard(mine.token), body);
    check(answer.status === 403, `${label} (${answer.status})`);
  }
  const notMine = await capture(asCard(mine.token), { action: 'uploaded', id: appNote });
  check(notMine.status === 409 && notMine.body.error === 'not_a_share', `say “the file is there” for a save that is not a shared picture (${notMine.status}, ${notMine.body.error ?? 'no reason'})`);
  const settleNote = await capture(asCard(mine.token), { action: 'share_settle', id: appNote, area_ids: [areas[0].id], note: 'mine now' });
  check(settleNote.status === 409 && settleNote.body.error === 'not_a_link', `settle a save that is neither a link nor a picture (${settleNote.status})`);
  const noteAfter = await itemOf(appNote);
  check(noteAfter?.context_note === null, 'that save is as it was');
  // A page is an accepted combine. An offer to combine (`proposed`), which the real model may make
  // for two saves about one thing, is no page (seen on hosted, 31 Dec 2026).
  const pages = await rest(`item_relations?select=id&kind=eq.combined&status=eq.accepted&or=(parent_item_id.in.(${shared},${appNote}),child_item_id.in.(${shared},${appNote}))`);
  check(pages.length === 0 && (await itemOf(shared))?.hidden_in_areas === false, 'and neither the card’s picture nor the app’s note is a page of anything');

  const viaRest = await call({ apikey: key, Authorization: `Bearer ${mine.token}` }, 'items?select=id&limit=1');
  check(!viaRest.ok || (Array.isArray(viaRest.body) && viaRest.body.length === 0), `read anything from the database (${viaRest.status})`);
  for (const [label, headers] of [
    ['the token as a session', { apikey: key, Authorization: `Bearer ${mine.token}` }],
    ['the project’s public key alone', { apikey: key, Authorization: `Bearer ${key}` }],
  ]) {
    const got = await download(headers, 'originals', original);
    const gotThumb = await download(headers, 'derived', thumb);
    check(got === null && gotThumb === null, `read the picture or its thumbnail back from storage, with ${label}`);
  }
  const listed = await fetch(`${url}/storage/v1/object/list/originals`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: `${me.userId}/`, limit: 10 }) });
  const listing = await listed.json().catch(() => null);
  check(!listed.ok || (Array.isArray(listing) && listing.length === 0), `list this person’s files (${listed.status})`);
  const direct = await fetch(`${url}/storage/v1/object/originals/${me.userId}/${randomUUID()}/original.jpg`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'image/jpeg' }, body: PICTURE });
  await direct.arrayBuffer().catch(() => null);
  check(!direct.ok, `upload straight to storage without an address from the server (${direct.status})`);
  const signer = await fetch(`${url}/storage/v1/object/upload/sign/originals/${me.userId}/${randomUUID()}/original.jpg`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: '{}' });
  await signer.arrayBuffer().catch(() => null);
  check(!signer.ok, `sign an upload address for itself (${signer.status})`);

  if (serverHeaders) {
    // An hour passes. Only the server can change when a save was made.
    const aged = await fetch(`${url}/rest/v1/items?id=eq.${second}`, { method: 'PATCH', headers: { ...serverHeaders, 'Content-Type': 'application/json', ...quietly }, body: JSON.stringify({ created_at: new Date(Date.now() - 60 * 60_000).toISOString() }) });
    if (!aged.ok) throw new Error(`could not age a save (${aged.status})`);
    const lateSettle = await capture(asCard(mine.token), { action: 'share_settle', id: second, area_ids: [areas[1].id], note: 'late' });
    check(lateSettle.status === 409 && lateSettle.body.error === 'too_late', `settle a picture saved an hour ago (${lateSettle.status}, ${lateSettle.body.error ?? 'no reason'})`);
    const lateSaid = await capture(asCard(mine.token), { action: 'uploaded', id: second });
    check(lateSaid.status === 409 && lateSaid.body.error === 'too_late', `say “the file is there” for it (${lateSaid.status}, ${lateSaid.body.error ?? 'no reason'})`);
    const lateCreate = await capture(asCard(mine.token), pictureBody(second, { type: 'screenshot' }));
    check(lateCreate.status === 409 && !('upload_path' in lateCreate.body) && !('triage' in lateCreate.body), `or learn anything about it by sending its id again (${lateCreate.status})`);
    const secondAfter = await itemOf(second);
    check(secondAfter?.context_note === 'Second of two' && secondAfter.item_areas.length === 1 && secondAfter.item_areas[0].area_id === areas[0].id, 'that save is as it was');
  } else {
    note('an older picture needs the server’s key to make: checked locally and in the function tests');
  }

  console.log('\nTokens that are refused');
  const wrong = await capture(asCard(newToken().token), pictureBody(randomUUID()));
  check(wrong.status === 401, `one the server has never seen (${wrong.status})`);
  const malformed = await capture(asCard('not-a-token'), pictureBody(randomUUID()));
  check(malformed.status === 401, `one of the wrong shape (${malformed.status})`);
  const none = await capture({ apikey: key, Authorization: `Bearer ${key}` }, pictureBody(randomUUID()));
  check(none.status === 401, `no token and no session (${none.status})`);

  // ---------------------------------------------------------------- 4. somebody else
  if (stranger) {
    console.log('\n4. Somebody else');
    const theirs = newToken();
    const theirDevice = await call(stranger.headers, 'devices', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ capture_token_hash: theirs.hash }) });
    if (theirDevice.body?.[0]?.id) made.strangerDevices.push(theirDevice.body[0].id);
    // A picture of this person's that is new enough for its own token: saved, not yet uploaded.
    const fresh = randomUUID();
    made.items.push(fresh);
    const mineFresh = await capture(asCard(mine.token), pictureBody(fresh));
    if (mineFresh.status !== 200) throw new Error(`could not save a picture to test with (${mineFresh.status})`);
    const takeOver = await capture(asCard(theirs.token), pictureBody(fresh));
    check(takeOver.status === 409 && !('upload_path' in takeOver.body), `their token gets no address for this person’s picture (${takeOver.status})`);
    const theirSaid = await capture(asCard(theirs.token), { action: 'uploaded', id: fresh });
    check(theirSaid.status === 404, `cannot say its file is there (${theirSaid.status})`);
    const theirSettle = await capture(asCard(theirs.token), { action: 'share_settle', id: fresh, area_ids: [], note: 'Taken' });
    check(theirSettle.status === 404, `and cannot settle it (${theirSettle.status})`);
    check((await itemOf(fresh))?.context_note === null && (await ingestJobs(fresh)) === 0, 'which is as it was');
    check((await download(stranger.headers, 'originals', original)) === null && (await download(stranger.headers, 'derived', thumb)) === null, 'signed in, they cannot read this person’s picture or thumbnail');

    const own = randomUUID();
    made.strangerItems.push(own);
    const theirSave = await capture(asCard(theirs.token), pictureBody(own));
    check(theirSave.status === 200 && String(theirSave.body.upload_path ?? '').includes(`/originals/${stranger.userId}/${own}/`), 'a picture saved with their token goes to their own folder');
    check((await itemOf(own)) === null && (await itemOf(own, stranger)) !== null, 'and is theirs: this person cannot see it');
    // This person's Area is not theirs to file into.
    const reach = randomUUID();
    made.strangerItems.push(reach);
    const reached = await capture(asCard(theirs.token), pictureBody(reach, { area_ids: [areas[0].id] }));
    const reachedRow = reached.status === 200 ? await itemOf(reach, stranger) : null;
    check(reached.status === 200 && reachedRow !== null && reachedRow.item_areas.every((row) => row.area_id !== areas[0].id), 'their picture cannot be filed in this person’s Area');
  } else {
    note('one test account on hosted: the second-person checks run locally and in the function tests');
  }

  // ---------------------------------------------------------------- 5. what the first review found
  console.log('\n5. Only what this phone’s card saved, and only a picture');
  const cardSees = (answer) => 'upload_path' in answer.body || 'triage' in answer.body || 'area_ids' in answer.body;

  // A picture the app saved a moment ago, not yet uploaded. Its id is all a token holder has.
  const appPicture = randomUUID();
  made.items.push(appPicture);
  const appMade = await capture(asApp(me), pictureBody(appPicture, { thumb: undefined, area_ids: [areas[0].id] }));
  if (appMade.status !== 200) throw new Error(`could not save a picture as the app (${appMade.status})`);
  const overApp = await capture(asCard(mine.token), pictureBody(appPicture));
  check(overApp.status === 409 && !cardSees(overApp), `a token gets no address for a picture the app saved, and learns nothing about it (${overApp.status})`);
  check((await download(me.headers, 'derived', `${me.userId}/${appPicture}/thumb.jpg`)) === null, 'and no thumbnail of the token’s is stored for it');
  const saidApp = await capture(asCard(mine.token), { action: 'uploaded', id: appPicture });
  check(saidApp.status === 409 && saidApp.body.error === 'not_a_share', `it cannot say that picture’s file is there (${saidApp.status}, ${saidApp.body.error ?? 'no reason'})`);
  const settleApp = await capture(asCard(mine.token), { action: 'share_settle', id: appPicture, area_ids: [areas[1].id], note: 'not the owner’s words' });
  check(settleApp.status === 409 && settleApp.body.error === 'not_a_link', `or settle it (${settleApp.status}, ${settleApp.body.error ?? 'no reason'})`);
  const appAfter = await itemOf(appPicture);
  check(appAfter?.context_note === null && appAfter.item_areas.length === 1 && appAfter.item_areas[0].area_id === areas[0].id, 'the app’s picture is as it was');

  // A link the app saved.
  const appLink = randomUUID();
  made.items.push(appLink);
  const linkUrl = `https://example.com/m15-review/${appLink}`;
  const linkBody = { action: 'create', id: appLink, captured_at: new Date().toISOString(), timezone, type: 'article', url: linkUrl };
  const linkMade = await capture(asApp(me), linkBody);
  if (linkMade.status !== 200) throw new Error(`could not save a link as the app (${linkMade.status})`);
  const overLink = await capture(asCard(mine.token), linkBody);
  check(overLink.status === 409 && !cardSees(overLink), `nor is a token answered for a link the app saved (${overLink.status})`);
  const settleLink = await capture(asCard(mine.token), { action: 'share_settle', id: appLink, area_ids: [areas[1].id], note: 'x' });
  check(settleLink.status === 409 && settleLink.body.error === 'not_a_link', `and it cannot settle that link (${settleLink.status})`);

  // A link the card itself saves still works as since M5.
  const cardLink = randomUUID();
  made.items.push(cardLink);
  const cardLinkBody = { ...linkBody, id: cardLink, url: `https://example.com/m15-review/${cardLink}` };
  const cardLinkMade = await capture(asCard(mine.token), cardLinkBody);
  const cardLinkAgain = await capture(asCard(mine.token), cardLinkBody);
  const cardLinkSettle = await capture(asCard(mine.token), { action: 'share_settle', id: cardLink, area_ids: [areas[1].id], note: 'For later' });
  check(cardLinkMade.status === 200 && cardLinkAgain.status === 200 && cardLinkAgain.body.duplicate === true && cardLinkSettle.status === 200, `a link the card saves is saved, answered again and settled as before (${cardLinkMade.status}, ${cardLinkAgain.status}, ${cardLinkSettle.status})`);

  // Another phone of the same person, with a token of its own.
  const secondPhone = newToken();
  const otherDevice = await call(me.headers, 'devices', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ capture_token_hash: secondPhone.hash }) });
  if (!otherDevice.body?.[0]?.id) throw new Error(`could not register a second phone (${otherDevice.status})`);
  made.devices.push(otherDevice.body[0].id);
  const onePhone = randomUUID();
  made.items.push(onePhone);
  const onePhoneMade = await capture(asCard(mine.token), pictureBody(onePhone));
  if (onePhoneMade.status !== 200) throw new Error(`could not save a picture to test with (${onePhoneMade.status})`);
  const otherPhone = await capture(asCard(secondPhone.token), pictureBody(onePhone));
  const otherSaid = await capture(asCard(secondPhone.token), { action: 'uploaded', id: onePhone });
  const otherSettle = await capture(asCard(secondPhone.token), { action: 'share_settle', id: onePhone, area_ids: [areas[1].id], note: null });
  check(otherPhone.status === 409 && !cardSees(otherPhone) && otherSaid.status === 409 && otherSettle.status === 409, `another phone’s token does not reach what this phone’s card saved (${otherPhone.status}, ${otherSaid.status}, ${otherSettle.status})`);

  // Settled many times: one thing taught.
  for (const pick of [areas[1].id, areas[0].id, areas[1].id, areas[0].id, areas[1].id, areas[0].id, areas[1].id]) {
    await capture(asCard(mine.token), { action: 'share_settle', id: onePhone, area_ids: [pick], note: null });
  }
  await Promise.all([areas[0].id, areas[1].id, areas[0].id, areas[1].id].map((pick) => capture(asCard(mine.token), { action: 'share_settle', id: onePhone, area_ids: [pick], note: null })));
  const taught = await rest(`corrections?select=id&item_id=eq.${onePhone}`);
  check(taught.length <= 1, `settled eleven times, four of them at once, the save taught triage at most one thing (${taught.length} row${taught.length === 1 ? '' : 's'})`);

  // Deleted by its owner since.
  const removedByOwner = await call(me.headers, `items?id=eq.${onePhone}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ deleted_at: new Date().toISOString() }) });
  if (!removedByOwner.ok) throw new Error(`could not delete a save (${removedByOwner.status})`);
  const overDeleted = await capture(asCard(mine.token), pictureBody(onePhone));
  check(overDeleted.status === 409 && !cardSees(overDeleted), `a save its owner deleted is not answered for, and gets no address (${overDeleted.status})`);

  // What is taken as a thumbnail.
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
  const wide = Buffer.from(THUMB);
  const frame = wide.findIndex((byte, index) => byte === 0xff && wide[index + 1] === 0xc0);
  wide[frame + 7] = 0x10;
  for (const [label, bytes] of [
    ['a script', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
    ['three bytes', Buffer.from('abc')],
    ['a PNG', png],
    ['a JPEG with something after its end', Buffer.concat([THUMB, Buffer.from('<script>')])],
    ['a JPEG that says it is 4096 pixels wide', wide],
  ]) {
    const id = randomUUID();
    made.items.push(id);
    const answer = await capture(asCard(mine.token), pictureBody(id, { thumb: bytes.toString('base64') }));
    const kept = await download(me.headers, 'derived', `${me.userId}/${id}/thumb.jpg`);
    check(answer.status === 400 && (await itemOf(id)) === null && kept === null, `a thumbnail that is ${label} is refused, and nothing is saved or stored (${answer.status})`);
  }

  // A date in another year.
  const dated = [randomUUID(), randomUUID()];
  made.items.push(...dated);
  await capture(asCard(mine.token), pictureBody(dated[0], { captured_at: '1970-01-01T00:00:00.000Z' }));
  await capture(asCard(mine.token), pictureBody(dated[1], { captured_at: '2099-06-01T00:00:00.000Z' }));
  const dates = await rest(`items?select=captured_at&id=in.(${dated.join(',')})`);
  check(dates.length === 2 && dates.every((row) => Math.abs(Date.parse(row.captured_at) - Date.now()) < 5 * 60_000), `a token’s save dated 1970 or 2099 is dated now (${dates.map((row) => row.captured_at.slice(0, 10)).join(', ')})`);

  // A batch the app made.
  const appBatch = randomUUID();
  const inBatch = randomUUID();
  const joiner = randomUUID();
  made.items.push(inBatch, joiner);
  const batchMade = await capture(asApp(me), pictureBody(inBatch, { thumb: undefined, batch_id: appBatch }));
  if (batchMade.status !== 200) throw new Error(`could not save a picture of a batch as the app (${batchMade.status})`);
  const joined = await capture(asCard(mine.token), pictureBody(joiner, { batch_id: appBatch }));
  check(joined.status === 409 && (await itemOf(joiner)) === null, `a token cannot add a picture to a batch the app made (${joined.status})`);

  // A file that is not a JPEG. The address takes it (Storage checks the declared type against the bucket only).
  const asPdf = randomUUID();
  made.items.push(asPdf);
  const pdfSave = await capture(asCard(mine.token), pictureBody(asPdf));
  const pdfPut = await put(pdfSave.body.upload_path ?? '', Buffer.from('%PDF-1.7\n% not a picture\n'), 'application/pdf');
  const pdfSaid = await capture(asCard(mine.token), { action: 'uploaded', id: asPdf });
  check(pdfPut.ok && pdfSaid.status === 409 && pdfSaid.body.error === 'not_a_picture' && (await ingestJobs(asPdf)) === 0, `a file put at the address as a PDF is not queued to be read (${pdfPut.status}, then ${pdfSaid.status} ${pdfSaid.body.error ?? ''})`);
  const asText = randomUUID();
  made.items.push(asText);
  const textSave = await capture(asCard(mine.token), pictureBody(asText));
  const textPut = await put(textSave.body.upload_path ?? '', Buffer.alloc(200_000, 'A'), 'image/jpeg');
  const textSaid = await capture(asCard(mine.token), { action: 'uploaded', id: asText });
  const textRead = textSaid.status === 200 ? await settled(asText) : null;
  check(textPut.ok && textRead?.status === 'failed' && /isn’t a picture/.test(textRead.error ?? ''), `text put there as “image/jpeg” is failed by the worker as not a picture, before a model reads it (${textRead?.status ?? textSaid.status}${textRead?.error ? `: ${textRead.error}` : ''})`);

  // ---------------------------------------------------------------- 6. the day's limit
  if (serverHeaders) {
    console.log('\n6. The day’s capture limit');
    // A token's capture is counted on the day where the person lives: the stored zone, not the request's.
    const zone = await storedZone();
    const day = dayIn(zone);
    usageBefore = { day, captures: await countOn(day) };
    await setCount(day, CAPTURES_PER_DAY);
    const over = randomUUID();
    made.items.push(over);
    const overAnswer = await capture(asCard(mine.token), pictureBody(over));
    check(overAnswer.status === 429 && overAnswer.body.error === 'limit' && overAnswer.body.limit === 'captures' && !('upload_path' in overAnswer.body), `a picture over the limit is refused, with no address (${overAnswer.status}, ${overAnswer.body.limit ?? overAnswer.body.error ?? 'no reason'})`);
    check((await itemOf(over)) === null, 'nothing was saved for it');
    check((await download(me.headers, 'derived', `${me.userId}/${over}/thumb.jpg`)) === null, 'and its thumbnail was not kept');

    // The same picture, six times at once, twenty rounds: before the review this gave out addresses and stored thumbnails.
    let handedOut = 0;
    let notRefused = 0;
    const otherAnswers = [];
    const raced = [];
    for (let round = 0; round < 20; round += 1) {
      const id = randomUUID();
      raced.push(id);
      made.items.push(id);
      const answers = await Promise.all(Array.from({ length: 6 }, () => capture(asCard(mine.token), pictureBody(id))));
      handedOut += answers.filter((answer) => 'upload_path' in answer.body).length;
      notRefused += answers.filter((answer) => answer.status !== 429).length;
      // What a request that was not refused got instead, so a failure here says which it was.
      for (const answer of answers) if (answer.status !== 429) otherAnswers.push(`${answer.status}${answer.body.error ? ` ${answer.body.error}` : ''}`);
    }
    const leftRows = await rest(`items?select=id&id=in.(${raced.join(',')})`);
    const leftThumbs = (await Promise.all(raced.map((id) => download(me.headers, 'derived', `${me.userId}/${id}/thumb.jpg`)))).filter((file) => file !== null).length;
    check(handedOut === 0 && notRefused === 0, `at the limit, one picture sent six times at once, twenty times over: every request is refused and no address is given (${handedOut} addresses, ${notRefused} not refused${otherAnswers.length > 0 ? `: ${otherAnswers.join(', ')}` : ''})`);
    check(leftRows.length === 0 && leftThumbs === 0 && (await countOn(day)) === CAPTURES_PER_DAY, `nothing is saved, no thumbnail is stored, and the count is where it was (${leftRows.length} saves, ${leftThumbs} thumbnails)`);

    // A zone where it is another day does not move the limit, and does not move the person.
    const elsewhere = ['Pacific/Kiritimati', 'Etc/GMT+12', 'Pacific/Pago_Pago'].filter((name) => dayIn(name) !== day);
    const moved = [];
    for (const name of elsewhere) {
      const id = randomUUID();
      made.items.push(id);
      moved.push((await capture(asCard(mine.token), pictureBody(id, { timezone: name }))).status);
      const linkId = randomUUID();
      made.items.push(linkId);
      moved.push((await capture(asCard(mine.token), { ...linkBody, id: linkId, url: `https://example.com/m15-review/${linkId}`, timezone: name })).status);
    }
    check(elsewhere.length > 0 && moved.every((status) => status === 429), `a request that names a zone where it is another day is refused all the same (${elsewhere.join(', ')}: ${moved.join(', ')})`);
    check((await storedZone()) === zone, 'and the person’s time zone is as it was');

    // Under the limit: one save, counted once.
    await setCount(day, CAPTURES_PER_DAY - 20);
    const once = randomUUID();
    made.items.push(once);
    const together = await Promise.all(Array.from({ length: 6 }, () => capture(asCard(mine.token), pictureBody(once))));
    const counted = await countOn(day);
    check(together.every((answer) => answer.status === 200) && (await rest(`items?select=id&id=eq.${once}`)).length === 1 && counted === CAPTURES_PER_DAY - 19, `under the limit, one picture sent six times at once is one save, counted once (${together.map((answer) => answer.status).join(', ')}; count ${counted - (CAPTURES_PER_DAY - 20)})`);
  } else {
    note('the day’s limit needs the server’s key to set: checked locally and in the function tests');
  }

  // ---------------------------------------------------------------- 7. signing out
  console.log('\n7. After signing out (the device row is removed)');
  await rest(`devices?id=eq.${deviceId}`, { method: 'DELETE', headers: quietly });
  made.devices = made.devices.filter((id) => id !== deviceId);
  const revoked = await capture(asCard(mine.token), pictureBody(randomUUID()));
  check(revoked.status === 401, `the token no longer saves a picture (${revoked.status})`);
  const revokedSaid = await capture(asCard(mine.token), { action: 'uploaded', id: shared });
  check(revokedSaid.status === 401, `or says anything about one (${revokedSaid.status})`);

  // ---------------------------------------------------------------- 8. the daily sweeper (M15 with M14)
  if (serverHeaders) {
    console.log('\n8. The daily sweeper: a card’s picture that never arrived, and one hidden behind nothing');
    // One pass of scripts/worker-local.mjs --sweep, after rows are made to look hours old with the
    // local stack's own server key (as acceptance-m14.mjs does). The pass sweeps everything on this
    // stack; only this script's own saves are checked.
    const phone = newToken();
    const sweepDevice = await call(me.headers, 'devices', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ capture_token_hash: phone.hash }) });
    const sweepDeviceId = sweepDevice.body?.[0]?.id ?? null;
    if (!sweepDeviceId) throw new Error(`could not register a capture token (${sweepDevice.status})`);
    made.devices.push(sweepDeviceId);
    const service = { ...serverHeaders, 'Content-Type': 'application/json', ...quietly };
    const patch = async (id, body) => {
      const response = await fetch(`${url}/rest/v1/items?id=eq.${id}&user_id=eq.${me.userId}`, { method: 'PATCH', headers: service, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(`could not age a save (${response.status})`);
    };
    const hoursAgo = (hours) => new Date(Date.now() - hours * 60 * 60_000).toISOString();

    // a. Saved by the card, and the picture never came.
    const never = randomUUID();
    made.items.push(never);
    // b. The same, and a page of the app's note (the person added to it in the app, as M14 lets them).
    const neverPage = randomUUID();
    made.items.push(neverPage);
    // c. Saved by the card, put there and read, then out of its Area behind nothing (the save it was a page of is gone).
    const arrived = randomUUID();
    made.items.push(arrived);
    for (const id of [never, neverPage, arrived]) {
      const answer = await capture(asCard(phone.token), pictureBody(id));
      if (answer.status !== 200) throw new Error(`could not save a picture to sweep (${answer.status})`);
      if (id === arrived) {
        const sentHere = await put(answer.body.upload_path ?? '');
        const saidHere = await capture(asCard(phone.token), { action: 'uploaded', id });
        if (!sentHere.ok || saidHere.status !== 200) throw new Error(`could not put a picture to sweep (${sentHere.status}, ${saidHere.status})`);
      }
    }
    const arrivedRead = await settled(arrived);
    check(arrivedRead?.status === 'ready', `three pictures saved by the card; the one that was put there is read (${arrivedRead?.status ?? 'missing'})`);
    const listedAsPage = await fetch(`${url}/rest/v1/item_relations`, { method: 'POST', headers: service, body: JSON.stringify({ user_id: me.userId, parent_item_id: appNote, child_item_id: neverPage, kind: 'combined', status: 'accepted', in_guide: true }) });
    if (!listedAsPage.ok) throw new Error(`could not make a page (${listedAsPage.status})`);
    await patch(never, { created_at: hoursAgo(4) });
    await patch(neverPage, { created_at: hoursAgo(4), hidden_in_areas: true });
    await patch(arrived, { created_at: hoursAgo(2), hidden_in_areas: true });
    await fetch(`${url}/rest/v1/item_areas?item_id=eq.${arrived}`, { method: 'DELETE', headers: service });
    const appNoteAreas = (await itemOf(appNote))?.item_areas.length ?? 0;

    const ran = spawnSync(process.execPath, [root + 'scripts/worker-local.mjs', '--sweep'], { encoding: 'utf8' });
    note((ran.stdout.trim().split('\n').pop() ?? '').slice(0, 170) || 'the local sweeper printed nothing');
    check(ran.status === 0, `one pass of the sweeper runs (${ran.status})`);
    check((await itemOf(never)) === null && (await download(me.headers, 'derived', `${me.userId}/${never}/thumb.jpg`)) === null, 'a card’s picture that never arrived is removed after three hours, with its thumbnail');
    const pageRows = await fetch(`${url}/rest/v1/item_relations?select=id&child_item_id=eq.${neverPage}`, { headers: serverHeaders }).then((response) => response.json());
    check((await itemOf(neverPage)) === null && Array.isArray(pageRows) && pageRows.length === 0, 'one that is a page is removed too, never shown first, and the row that listed it goes with it');
    const noteNow = await itemOf(appNote);
    check(noteNow !== null && noteNow.hidden_in_areas === false && noteNow.item_areas.length === appNoteAreas, 'the save it was a page of is as it was');
    const arrivedNow = await itemOf(arrived);
    check(arrivedNow?.hidden_in_areas === false && arrivedNow.item_areas.length > 0 && (await download(me.headers, 'originals', `${me.userId}/${arrived}/original.jpg`)) !== null, `a card’s picture that arrived and was hidden behind nothing is shown again, in an Area, with its file (${arrivedNow?.item_areas.length ?? 'missing'})`);
    const again = spawnSync(process.execPath, [root + 'scripts/worker-local.mjs', '--sweep'], { encoding: 'utf8' });
    const arrivedAfter = await itemOf(arrived);
    check(again.status === 0 && arrivedAfter?.hidden_in_areas === false && arrivedAfter.item_areas.length === arrivedNow?.item_areas.length, 'a second pass changes nothing of it');
  } else {
    note('the sweeper runs once a day on the hosted project; it is checked locally (docs/verify/m15.md)');
  }
  console.log('');
} finally {
  // Leave both accounts as they were found.
  const quiet = (work) => work.catch(() => {});
  if (usageBefore && serverHeaders) {
    await quiet(fetch(`${url}/rest/v1/usage_daily?user_id=eq.${me.userId}&day=eq.${usageBefore.day}`, { method: 'PATCH', headers: { ...serverHeaders, 'Content-Type': 'application/json', ...quietly }, body: JSON.stringify({ captures: usageBefore.captures }) }));
  }
  const clear = async (who, items, devices) => {
    if (items.length > 0) {
      const list = items.join(',');
      const files = (suffix) => JSON.stringify({ prefixes: items.map((id) => `${who.userId}/${id}/${suffix}`) });
      await quiet(fetch(`${url}/storage/v1/object/originals`, { method: 'DELETE', headers: { ...who.headers, 'Content-Type': 'application/json' }, body: files('original.jpg') }));
      await quiet(fetch(`${url}/storage/v1/object/derived`, { method: 'DELETE', headers: { ...who.headers, 'Content-Type': 'application/json' }, body: files('thumb.jpg') }));
      await quiet(restAs(who, `reminders?source_item_id=in.(${list})`, { method: 'DELETE', headers: quietly }));
      await quiet(restAs(who, `corrections?item_id=in.(${list})`, { method: 'DELETE', headers: quietly }));
      await quiet(restAs(who, `items?id=in.(${list})`, { method: 'DELETE', headers: quietly }));
    }
    if (devices.length > 0) await quiet(restAs(who, `devices?id=in.(${devices.join(',')})`, { method: 'DELETE', headers: quietly }));
  };
  // A save still being read would be written to after it is gone: give the reader a moment first.
  if (!local) await Promise.all(made.items.map((id) => quiet(settled(id))));
  await clear(me, made.items, made.devices);
  if (stranger) await clear(stranger, made.strangerItems, made.strangerDevices);
}

if (failures.length > 0) {
  console.error(`\nFAILED: ${failures.length} check${failures.length === 1 ? '' : 's'} did not pass.`);
  process.exit(1);
}
console.log('PASSED: M15 acceptance checks.');
