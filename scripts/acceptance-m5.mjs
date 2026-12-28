// M5 "Done when" checks that need the server, made the way the app and the share card make them
// (PRD section 15):
//
//   * a pasted link becomes the right kind of save for its site and is read: a long video opens
//     as a transcript with chapters and times, a reel of places as a map, a page as an article;
//   * the share card's capture token saves a link and settles its Areas and note, and can do
//     nothing else; a wrong, malformed or revoked token is refused; nobody else's token reaches
//     this person's saves;
//   * an address that is not a public web page is refused.
//
//   node scripts/acceptance-m5.mjs --local     the local stack, the stand-in reader and model
//   node scripts/acceptance-m5.mjs             the hosted project, real links, real models
//
// The hosted run signs in as the test account in .acceptance-account.local (gitignored), reads
// real public links (a few of the link reader's credits) and removes everything it made: saves,
// the device row, thumbnails. No token and nothing it reads is printed.
// A reel is read on hosted only when SCRIBE_M5_REEL_URL names a public one; a TikTok video only
// when SCRIBE_M5_TIKTOK_URL does. What only a phone can show (the card over another app, the
// players, the map) is in the screen tests and the hand walkthrough.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { assertLocal, localStack } from './local-stack.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const local = process.argv.includes('--local');
const READY_BUDGET_MS = local ? 30_000 : 240_000;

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

// The links. Locally the stand-in reader answers by site, so the addresses only need the right shape.
const run = randomUUID().slice(0, 8);
const LINKS = local
  ? {
      video: `https://www.youtube.com/watch?v=acc${run}`,
      reel: `https://www.instagram.com/reel/Acc${run}/`,
      tiktok: `https://www.tiktok.com/@scribe/video/71${Date.now()}`,
      page: `https://example.com/notes/acceptance-${run}?utm_source=newsletter`,
      shared: `https://www.instagram.com/reel/Shr${run}/?igsh=abc123`,
    }
  : {
      // A 19-minute talk with captions, and an encyclopedia page: both long-lived and public.
      video: process.env.SCRIBE_M5_VIDEO_URL ?? 'https://www.youtube.com/watch?v=iG9CE55wbtY',
      reel: process.env.SCRIBE_M5_REEL_URL ?? null,
      tiktok: process.env.SCRIBE_M5_TIKTOK_URL ?? null,
      page: 'https://en.wikipedia.org/wiki/Spaced_repetition?utm_source=newsletter',
      shared: 'https://en.wikipedia.org/wiki/Forgetting_curve?utm_source=share',
    };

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
const regionHeader = region ? { 'x-region': region } : {};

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

/** The capture function, called with a session (the app) or with a capture token (the share card). */
async function capture(headers, body) {
  const response = await fetch(`${url}/functions/v1/capture`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...regionHeader, ...headers }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}
const asApp = (who) => who.headers;
/** What the card sends: the project's publishable key, and the token in its own header. */
const asCard = (token) => ({ apikey: key, Authorization: `Bearer ${key}`, 'x-capture-token': token });
const create = (headers, id, link, type = 'article') => capture(headers, { action: 'create', id, captured_at: new Date().toISOString(), timezone, type, url: link });

/** A token as the app makes it at sign-in: 32 random bytes, and only its hash goes to the server. */
function newToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: createHash('sha256').update(token).digest('hex') };
}

const ITEM =
  'id,type,status,error,view,view_data,title,source_url,source_platform,source_author,duration_seconds,thumb_path,context_note,places(name,geocode_status,ord,t_seconds),item_areas(area_id)';
async function settled(id, who = me) {
  const started = Date.now();
  for (;;) {
    const [row] = await restAs(who, `items?select=${ITEM}&id=eq.${id}`);
    if (row && (row.status === 'ready' || row.status === 'failed')) return row;
    if (Date.now() - started > READY_BUDGET_MS) return row ?? null;
    await sleep(local ? 250 : 2500);
  }
}
const chunksOf = (id) => rest(`item_chunks?select=ord,t_start_seconds&item_id=eq.${id}&order=ord`);
const creditsOf = async (id) => (await rest(`job_log?select=credits&item_id=eq.${id}`)).reduce((sum, row) => sum + (row.credits ?? 0), 0);
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

const made = { items: [], strangerItems: [], devices: [], strangerDevices: [] };
let spent = 0;

try {
  console.log(`Signed in. ${local ? 'Local stack, stand-in reader and model.' : 'Hosted project, real links and models.'}\n`);
  const areas = await rest('areas?select=id,name&deleted_at=is.null&order=sort&limit=3');

  // ---------------------------------------------------------------- pasted links, by site
  console.log('A pasted link becomes the right kind of save');
  const pasted = {};
  for (const [name, wanted] of [
    ['video', { type: 'video', platform: 'youtube' }],
    ['reel', { type: 'reel', platform: 'instagram' }],
    ['tiktok', { type: 'video', platform: 'tiktok' }],
    ['page', { type: 'article', platform: 'web' }],
  ]) {
    const link = LINKS[name];
    if (!link) {
      note(`no ${name === 'reel' ? 'reel (SCRIBE_M5_REEL_URL)' : 'TikTok video (SCRIBE_M5_TIKTOK_URL)'} named for this run: checked locally and on the phone`);
      continue;
    }
    const id = randomUUID();
    made.items.push(id);
    // The paste step sends "article" for every link; the function decides what it is from the site.
    const answer = await create(asApp(me), id, link);
    check(answer.status === 200 && answer.body.type === wanted.type, `${wanted.platform}: saved as ${wanted.type === 'article' ? 'an' : 'a'} ${wanted.type} (${answer.status}, ${answer.body.type ?? 'no type'})`);
    check(['queued', 'processing', 'ready'].includes(answer.body.status), `and queued for reading at once (${answer.body.status ?? 'no status'})`);
    pasted[name] = { id, wanted };
  }

  console.log('The long video, once read');
  const video = await settled(pasted.video.id);
  check(video?.status === 'ready', `it is ready (${video?.status}${video?.error ? `, ${video.error}` : ''})`);
  if (video?.status === 'ready') {
    spent += await creditsOf(video.id);
    check(video.source_platform === 'youtube' && Boolean(video.title) && Boolean(video.source_author), 'it has a title, its site and who made it');
    check(Number(video.duration_seconds) >= 300, `its length is known (${video.duration_seconds === null ? 'none' : clock(video.duration_seconds)})`);
    check(Boolean(video.thumb_path), 'its thumbnail is kept');
    check(video.view === 'transcript', `it opens as a transcript (${video.view})`);
    const data = video.view_data ?? {};
    const chapters = Array.isArray(data.chapters) ? data.chapters : [];
    check(Array.isArray(data.summary) && data.summary.length > 0 && Array.isArray(data.key_points) && data.key_points.length > 0, 'with a summary and key points');
    const starts = chapters.map((chapter) => chapter.t_start);
    check(chapters.length >= 2 && starts.every((t, index) => Number.isInteger(t) && t >= 0 && (index === 0 || t > starts[index - 1])), `and ${chapters.length} chapters in time order`);
    check(starts.every((t) => t <= Number(video.duration_seconds)), 'none of them past the end of the video');
    const chunks = await chunksOf(video.id);
    const times = chunks.map((chunk) => chunk.t_start_seconds);
    // The stand-in talk is fourteen short lines, which is one part; a real talk of this length is many.
    check(chunks.length >= (local ? 1 : 2) && times.every((t, index) => Number.isInteger(t) && (index === 0 || t >= times[index - 1])), `its ${chunks.length} transcript part${chunks.length === 1 ? ' carries its time' : 's carry their times, in order'}`);
  }

  if (pasted.reel) {
    console.log('The reel of places, once read');
    const reel = await settled(pasted.reel.id);
    check(reel?.status === 'ready', `it is ready (${reel?.status}${reel?.error ? `, ${reel.error}` : ''})`);
    if (reel?.status === 'ready') {
      spent += await creditsOf(reel.id);
      check(reel.source_platform === 'instagram' && Boolean(reel.title), 'it has a title and its site');
      if (local) {
        check(reel.view === 'map', `it opens as a map (${reel.view})`);
        check(reel.places.length === 6, `with six places (${reel.places.length})`);
        check(reel.places.every((place) => Number.isInteger(place.t_seconds)), 'each with the moment the reel names it');
        check(Boolean(reel.thumb_path) && Number(reel.duration_seconds) > 0, 'and a thumbnail and a length');
      } else {
        // What a real reel is about is not this script's to know: say what was found.
        note(`a real reel: opens as ${reel.view}, ${reel.places.length} place${reel.places.length === 1 ? '' : 's'}, ${reel.thumb_path ? 'thumbnail kept' : 'no thumbnail'}`);
        if (reel.view === 'map') check(reel.places.length >= 3, 'a map has three places or more');
      }
    }
  }

  if (pasted.tiktok) {
    console.log('The TikTok video, once read');
    const tiktok = await settled(pasted.tiktok.id);
    check(tiktok?.status === 'ready', `it is ready (${tiktok?.status}${tiktok?.error ? `, ${tiktok.error}` : ''})`);
    if (tiktok?.status === 'ready') {
      spent += await creditsOf(tiktok.id);
      check(tiktok.type === 'video' && tiktok.source_platform === 'tiktok' && Boolean(tiktok.title), 'a video with a title and its site');
    }
  }

  console.log('The web page, once read');
  const page = await settled(pasted.page.id);
  check(page?.status === 'ready', `it is ready (${page?.status}${page?.error ? `, ${page.error}` : ''})`);
  if (page?.status === 'ready') {
    spent += await creditsOf(page.id);
    check(page.type === 'article' && page.source_platform === 'web' && Boolean(page.title), 'an article with a title');
    check(!/utm_source/.test(page.source_url ?? ''), 'the address is kept without its tracking tail');
    check(!['transcript', 'map'].includes(page.view), `it does not open as a transcript or a map (${page.view})`);
  }

  // ---------------------------------------------------------------- the capture token
  console.log('The share card’s token');
  const mine = newToken();
  const device = await call(me.headers, 'devices', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ capture_token_hash: mine.hash }) });
  check(device.status === 201 && device.body?.[0]?.user_id === me.userId, `a signed-in person can register one (${device.status})`);
  const deviceId = device.body?.[0]?.id;
  if (deviceId) made.devices.push(deviceId);
  check(device.body?.[0]?.capture_token_hash === mine.hash && !JSON.stringify(device.body).includes(mine.token), 'the server holds its hash and not the token');
  const badHash = await call(me.headers, 'devices', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ capture_token_hash: mine.token }) });
  check(badHash.status === 400, `anything that is not a hash is refused there (${badHash.status})`);

  const shared = randomUUID();
  made.items.push(shared);
  const sharedAnswer = await create(asCard(mine.token), shared, LINKS.shared);
  check(sharedAnswer.status === 200 && sharedAnswer.body.id === shared, `it saves a shared link (${sharedAnswer.status})`);
  check(sharedAnswer.body.type === (local ? 'reel' : 'article'), `as the kind its site makes it (${sharedAnswer.body.type ?? 'no type'})`);
  check(Array.isArray(sharedAnswer.body.area_ids) && Array.isArray(sharedAnswer.body.triage?.areas), 'and answers with where it filed it, for the chips');
  const [savedRow] = await rest(`items?select=user_id,source_url,type&id=eq.${shared}`);
  check(savedRow?.user_id === me.userId && typeof savedRow.source_url === 'string' && !/igsh|utm_source/.test(savedRow.source_url), 'the save belongs to the token’s owner, its address without the tracking tail');
  const [used] = deviceId ? await rest(`devices?select=last_used_at&id=eq.${deviceId}`) : [];
  check(Boolean(used?.last_used_at), 'the token’s last use is noted');

  if (areas.length >= 2) {
    const wanted = [areas[1].id];
    const settle = await capture(asCard(mine.token), { action: 'share_settle', id: shared, area_ids: wanted, note: 'Acceptance: for the March trip' });
    check(settle.status === 200 && JSON.stringify(settle.body.area_ids) === JSON.stringify(wanted), `it settles that save’s Areas (${settle.status})`);
    const filed = await rest(`item_areas?select=area_id&item_id=eq.${shared}`);
    check(filed.length === 1 && filed[0].area_id === wanted[0], `the save is under “${areas[1].name}” alone`);
    const after = await settled(shared);
    check(after?.status === 'ready' && after.context_note === 'Acceptance: for the March trip', `and its note is kept (${after?.status})`);
    if (after?.status === 'ready') spent += await creditsOf(shared);
  } else {
    note('this account has fewer than two Areas, so settling is checked in the function tests only');
  }

  console.log('What the token cannot do');
  const asNote = await capture(asCard(mine.token), { action: 'create', id: randomUUID(), captured_at: new Date().toISOString(), timezone, type: 'note', text: 'A note through the card' });
  check(asNote.status === 403, `save anything but a link (${asNote.status})`);
  // A save that is not a link, made by the app. Sending its id with the token must not hand its details back.
  const privateNote = randomUUID();
  made.items.push(privateNote);
  const noted = await capture(asApp(me), { action: 'create', id: privateNote, captured_at: new Date().toISOString(), timezone, type: 'note', text: 'Acceptance: a note the card must not read' });
  const peek = await create(asCard(mine.token), privateNote, LINKS.shared);
  check(noted.status === 200 && peek.status === 409 && peek.body.triage === undefined && peek.body.status === undefined, `read a save by sending its id again (${noted.status}, ${peek.status})`);
  const longNote = await capture(asCard(mine.token), { action: 'create', id: randomUUID(), captured_at: new Date().toISOString(), timezone, type: 'article', url: LINKS.shared, text: 'x'.repeat(4001) });
  check(longNote.status === 400, `send more than a note’s worth of words with a link (${longNote.status})`);
  const older = pasted.page.id;
  for (const [label, body] of [
    ['write a save again', { action: 'rewrite', id: older, note: 'Taken' }],
    ['retry a save', { action: 'retry', id: older }],
    ['refile an Area', { action: 'refile', area_id: areas[0]?.id ?? randomUUID(), item_ids: [older] }],
  ]) {
    const answer = await capture(asCard(mine.token), body);
    check(answer.status === 403, `${label} (${answer.status})`);
  }
  const [pageAfter] = await rest(`items?select=context_note,status&id=eq.${older}`);
  check(pageAfter?.context_note === null, 'the older save is as it was');
  const viaRest = await call({ apikey: key, Authorization: `Bearer ${mine.token}` }, 'items?select=id&limit=1');
  check(!viaRest.ok || (Array.isArray(viaRest.body) && viaRest.body.length === 0), `read anything from the database (${viaRest.status})`);

  console.log('Tokens that are refused');
  const wrong = await create(asCard(newToken().token), randomUUID(), LINKS.shared);
  check(wrong.status === 401, `one the server has never seen (${wrong.status})`);
  const malformed = await create(asCard('not-a-token'), randomUUID(), LINKS.shared);
  check(malformed.status === 401, `one of the wrong shape (${malformed.status})`);
  const hashAsToken = await create(asCard(mine.hash), randomUUID(), LINKS.shared);
  check(hashAsToken.status === 401, `the stored hash itself (${hashAsToken.status})`);
  const none = await capture({ apikey: key, Authorization: `Bearer ${key}` }, { action: 'create', id: randomUUID(), captured_at: new Date().toISOString(), timezone, type: 'article', url: LINKS.shared });
  check(none.status === 401, `no token and no session (${none.status})`);

  // ---------------------------------------------------------------- somebody else
  if (stranger) {
    console.log('Somebody else');
    const theirs = newToken();
    const theirDevice = await call(stranger.headers, 'devices', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ capture_token_hash: theirs.hash }) });
    if (theirDevice.body?.[0]?.id) made.strangerDevices.push(theirDevice.body[0].id);
    const reach = await capture(asCard(theirs.token), { action: 'share_settle', id: shared, area_ids: [], note: 'Taken' });
    check(reach.status === 404, `their token cannot settle this person’s save (${reach.status})`);
    const [untouched] = await rest(`items?select=context_note,item_areas(area_id)&id=eq.${shared}`);
    check(untouched?.context_note !== 'Taken' && (areas.length < 2 || untouched.item_areas.length === 1), 'which is as it was');
    const own = randomUUID();
    made.strangerItems.push(own);
    const theirSave = await create(asCard(theirs.token), own, LINKS.page);
    const seenByMe = await rest(`items?select=id&id=eq.${own}`);
    check(theirSave.status === 200 && seenByMe.length === 0, 'a link saved with their token is theirs, and this person cannot see it');
    const seen = await call(stranger.headers, `devices?select=id${deviceId ? `&id=eq.${deviceId}` : ''}`);
    check(seen.ok && (deviceId ? seen.body.length === 0 : true), 'they cannot read this person’s device row');
    if (deviceId) {
      await call(stranger.headers, `devices?id=eq.${deviceId}`, { method: 'DELETE' });
      const [still] = await rest(`devices?select=id&id=eq.${deviceId}`);
      check(Boolean(still), 'nor remove it');
    }
    const claimed = await call(stranger.headers, 'devices', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ capture_token_hash: newToken().hash, user_id: me.userId }) });
    check(!claimed.ok, `nor register a token in this person’s name (${claimed.status})`);
  } else {
    note('one test account on hosted: the second-person checks run locally, in the function tests and in the database tests');
  }

  // ---------------------------------------------------------------- signing out
  console.log('After signing out (the device row is removed)');
  if (deviceId) {
    await rest(`devices?id=eq.${deviceId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    made.devices = made.devices.filter((id) => id !== deviceId);
    const revoked = await create(asCard(mine.token), randomUUID(), LINKS.shared);
    check(revoked.status === 401, `the token no longer saves anything (${revoked.status})`);
    const late = await capture(asCard(mine.token), { action: 'share_settle', id: shared, area_ids: [], note: null });
    check(late.status === 401, `or settles anything (${late.status})`);
  }

  // ---------------------------------------------------------------- addresses that are not public pages
  console.log('Addresses that are not public web pages');
  for (const [label, link] of [
    ['the cloud’s metadata address', 'http://169.254.169.254/latest/meta-data/'],
    ['this machine', 'http://localhost:8080/admin'],
    ['a private network address', 'http://10.0.0.1/'],
    ['a file', 'file:///etc/passwd'],
    ['an address with a password in it', 'https://user:secret@example.com/'],
  ]) {
    const id = randomUUID();
    const answer = await create(asApp(me), id, link);
    if (answer.status === 200) made.items.push(id);
    check(answer.status === 400, `${label} is refused at the door (${answer.status})`);
  }
  if (local) {
    note('the stand-in reader fetches nothing: names that lead to a private address are checked in the worker tests');
  } else {
    // A public name that leads to the metadata address: only the worker's own lookup can tell.
    const id = randomUUID();
    made.items.push(id);
    const answer = await create(asApp(me), id, 'http://169.254.169.254.nip.io/latest/meta-data/');
    const row = answer.status === 200 ? await settled(id) : null;
    check(answer.status === 200 && row?.status === 'failed', `a public name that leads to the metadata address is saved and then not read (${row?.status ?? answer.status})`);
    check(row?.error === 'Couldn’t read this link.', `with the reader’s own message (${row?.error ?? 'none'})`);
    const [text] = await rest(`items?select=raw_text,title&id=eq.${id}`);
    check(!text?.raw_text, 'and nothing from that address is kept');
  }

  if (!local) note(`link reader credits used by this run: ${spent}`);
  console.log('');
} finally {
  // Leave both accounts as they were found.
  const quiet = (work) => work.catch(() => {});
  const clear = async (who, items, devices) => {
    if (items.length > 0) {
      const list = items.join(',');
      const rows = await restAs(who, `items?select=thumb_path&id=in.(${list})`).catch(() => []);
      const thumbs = rows.map((row) => row.thumb_path).filter(Boolean);
      if (thumbs.length > 0) await quiet(fetch(`${url}/storage/v1/object/derived`, { method: 'DELETE', headers: { ...who.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: thumbs }) }));
      await quiet(restAs(who, `reminders?source_item_id=in.(${list})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }));
      await quiet(restAs(who, `corrections?item_id=in.(${list})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }));
      await quiet(restAs(who, `items?id=in.(${list})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }));
    }
    if (devices.length > 0) await quiet(restAs(who, `devices?id=in.(${devices.join(',')})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }));
  };
  // A save still being read would be written to after it is gone: give the reader a moment first.
  if (!local) await Promise.all(made.items.map((id) => quiet(settled(id))));
  await clear(me, made.items, made.devices);
  if (stranger) {
    await Promise.all(made.strangerItems.map((id) => quiet(settled(id, stranger))));
    await clear(stranger, made.strangerItems, made.strangerDevices);
  }
}

if (failures.length > 0) {
  console.error(`\nFAILED: ${failures.length} check${failures.length === 1 ? '' : 's'} did not pass.`);
  process.exit(1);
}
console.log('PASSED: M5 acceptance checks.');
