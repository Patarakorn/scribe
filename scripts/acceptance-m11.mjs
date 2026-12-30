// M11 "one pin per real place" checks that need the server, made the way the app makes them:
//
//   * the same restaurant saved twice is one real place: the second save's place carries the
//     first's merge_id and, once the phone has located the first, its coordinates;
//   * a save that only mentions a place in passing (a screenshot of Scribe showing its name)
//     stores no place;
//   * a place the person renamed, and one they removed from the map, both survive a rewrite, and
//     Undo brings a removed place back;
//   * the one-off clean-up (scripts/merge-places.mjs) says what it would merge without writing,
//     merges when told to, and finds nothing the second time (local only);
//   * nobody else can read, rename, move or remove the place;
//   * two saves of the restaurant sent at the same moment, neither waiting for the other, are
//     one real place all the same.
//
//   node scripts/acceptance-m11.mjs --local     the local stack and the stand-in model
//   node scripts/acceptance-m11.mjs             the hosted project and the real models
//
// The local run needs the functions and the worker (`scripts/cloud-stack.sh run -- …` in a cloud
// session; `npm run functions:local` and `npm run worker:local` on the Mac).
// The hosted run signs in as the test account in .acceptance-account.local (gitignored) and reads
// the three pictures in fixtures/m11: two of one restaurant, written two ways, and a screenshot of
// Scribe that shows its name. When SCRIBE_M11_REEL_URL names a public reel about a place, that
// reel is read as well and must store a place. Whether two saves are the same place, and whether
// a place is only mentioned, is the model's decision: run it three times in a row. Everything it
// makes is removed. Nothing it reads is printed.
// What only a phone can show (the emoji pins, the card, swipe to remove, Move pin) is in the screen tests.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { assertLocal, localStack } from './local-stack.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const local = process.argv.includes('--local');
const READY_MS = local ? 60_000 : 4 * 60_000;
/** The pictures, with the size the stand-in knows each by (packages/shared/src/fake-ai.ts). */
const PICTURES = {
  first: { file: 'steak-1', width: 1200, height: 1500 },
  second: { file: 'steak-2', width: 1200, height: 1700 },
  ofScribe: { file: 'scribe-screenshot', width: 1200, height: 2600 },
};
/** The restaurant on the pictures, however it is written. */
const STEAK = /ember\s*(?:&|and)\s*oak/i;
/** Where the phone "finds" it. */
const FOUND = { lat: 13.7301, lng: 100.5812, geocode_status: 'found' };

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
const REEL = local ? null : (process.env.SCRIBE_M11_REEL_URL ?? null);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const failures = [];
const check = (ok, label) => {
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${label}`);
  if (!ok) failures.push(label);
};
const note = (label) => console.log(`  note ${label}`);
const seconds = (ms) => `${Math.round(ms / 1000)} s`;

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
const changed = { Prefer: 'return=representation' };
/** A call the phone would send again: a dropped connection or a busy server is not the answer. */
async function capture(body, tries = 4) {
  let answer = { status: 0, body: {} };
  for (let attempt = 0; attempt < tries; attempt++) {
    answer = await fetch(`${url}/functions/v1/capture`, { method: 'POST', headers: { ...me.headers, 'Content-Type': 'application/json', ...(region ? { 'x-region': region } : {}) }, body: JSON.stringify(body) })
      .then(async (response) => ({ status: response.status, body: await response.json().catch(() => ({})) }))
      .catch(() => ({ status: 0, body: {} }));
    if (answer.status !== 0 && answer.status < 500 && answer.status !== 429) return answer;
    await sleep(1500 * (attempt + 1));
  }
  return answer;
}
async function upload(bucket, path, bytes) {
  const response = await fetch(`${url}/storage/v1/object/${bucket}/${path}`, { method: 'POST', headers: { ...me.headers, 'Content-Type': 'image/jpeg', 'x-upsert': 'true' }, body: bytes });
  if (!response.ok) throw new Error(`upload to ${bucket} failed with ${response.status}`);
}

async function until(read, done, budget) {
  const started = Date.now();
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() - started > budget) return value;
    await sleep(local ? 400 : 4000);
  }
}
const PLACE = 'id,item_id,name,neighborhood,city,lat,lng,geocode_status,ord,merge_id,user_edited,removed_at';
const ITEM = `id,type,status,error,title,rewriting,places(${PLACE})`;
const itemRow = async (id) => (await rest(`items?select=${ITEM}&id=eq.${id}`))[0] ?? null;
const settled = (id) => until(() => itemRow(id), (row) => row?.status === 'ready' || row?.status === 'failed', READY_MS);
const rewritten = (id) => until(() => itemRow(id), (row) => row?.rewriting === false, READY_MS);
const placesOf = (row) => [...(row?.places ?? [])].sort((a, b) => a.ord - b.ord);
const realPlace = (mergeId, more = '') => rest(`places?select=${PLACE}&merge_id=eq.${mergeId}${more}`);

// ------------------------------------------------------------------ what the phone sends
const made = { items: [] };
/** A picture as the app sends it: the JPEG, a 256 px thumbnail and a small picture for triage, made ahead in fixtures/m11. */
async function capturePicture(picture) {
  const file = (suffix) => readFileSync(`${root}fixtures/m11/${picture.file}${suffix}.jpg`);
  const original = file('');
  const id = randomUUID();
  made.items.push(id);
  const [answer] = await Promise.all([
    capture({
      action: 'create',
      id,
      captured_at: new Date().toISOString(),
      timezone,
      type: 'screenshot',
      original: { name: `${picture.file}.jpg`, mime: 'image/jpeg', bytes: original.length, width: picture.width, height: picture.height },
      triage_image: file('.triage').toString('base64'),
    }),
    upload('originals', `${me.userId}/${id}/original.jpg`, original),
    upload('derived', `${me.userId}/${id}/thumb.jpg`, file('.thumb')),
  ]);
  const queued = await capture({ action: 'uploaded', id });
  return { id, ok: answer.status === 200 && queued.status === 200 };
}
async function captureLink(link) {
  const id = randomUUID();
  made.items.push(id);
  const answer = await capture({ action: 'create', id, captured_at: new Date().toISOString(), timezone, type: 'article', url: link });
  return { id, ok: answer.status === 200 };
}
/** The clean-up script, as it is run by hand. Its output names places, so only what is checked is kept. */
function cleanUp(...args) {
  try {
    return { code: 0, out: execFileSync('node', [`${root}scripts/merge-places.mjs`, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (error) {
    return { code: error.status ?? 1, out: `${error.stdout ?? ''}${error.stderr ?? ''}` };
  }
}

const startedAt = Date.now();
try {
  console.log(`Signed in. ${local ? 'Local stack, stand-in model.' : 'Hosted project, real models.'}\n`);

  // ---------------------------------------------------------------- 1. the same restaurant twice
  console.log('1. The same restaurant saved twice is one place');
  const reelSent = REEL ? await captureLink(REEL) : null;
  const firstSent = await capturePicture(PICTURES.first);
  check(firstSent.ok && (reelSent?.ok ?? true), `capture accepted the first save, a picture of the restaurant${REEL ? ', and the reel' : ''}`);
  const first = await settled(firstSent.id);
  check(first?.status === 'ready', `it is ready (${first?.status}${first?.error ? `, ${first.error}` : ''})`);
  const firstPlaces = placesOf(first);
  const lead = firstPlaces.find((place) => STEAK.test(place.name));
  check(Boolean(lead), `it stores the restaurant as a place (${firstPlaces.length} place${firstPlaces.length === 1 ? '' : 's'})`);
  if (local) check(firstPlaces.length === 1 && lead?.geocode_status === 'pending' && lead?.user_edited === false && lead?.removed_at === null, 'one place, waiting to be located, not edited and not removed');

  let mergeId = null;
  let secondId = null;
  if (lead) {
    mergeId = lead.merge_id;
    check(typeof mergeId === 'string' && mergeId.length === 36, 'the place has a merge_id');
    // The phone finds where the place is and writes it back, as the save's map does.
    await rest(`places?id=eq.${lead.id}`, { method: 'PATCH', headers: quietly, body: JSON.stringify(FOUND) });

    const secondSent = await capturePicture(PICTURES.second);
    secondId = secondSent.id;
    const second = await settled(secondSent.id);
    check(secondSent.ok && second?.status === 'ready', `a second save of the same restaurant is ready (${second?.status}${second?.error ? `, ${second.error}` : ''})`);
    const twin = placesOf(second).find((place) => STEAK.test(place.name));
    check(Boolean(twin), 'it stores the restaurant too');
    check(twin?.merge_id === mergeId, 'and its place carries the first save’s merge_id: one real place');
    check(twin?.lat === FOUND.lat && twin?.lng === FOUND.lng && twin?.geocode_status === 'found', 'at the coordinates the first was located at, so it is not looked for again');
    if (local) check(placesOf(second).length === 1, 'the second save stores that one place and no other');
    const rows = await realPlace(mergeId);
    check(rows.length === 2 && new Set(rows.map((row) => row.item_id)).size === 2, `the real place has two rows, one for each save (${rows.length})`);
    const near = await call(me, 'rpc/nearby_places', { method: 'POST', body: JSON.stringify({ lat: FOUND.lat, lng: FOUND.lng, radius_m: 500, match_count: 10 }) });
    const mine = (near.body ?? []).filter?.((row) => made.items.includes(row.item_id)) ?? [];
    check(near.ok && mine.length === 1 && mine[0].item_id === secondSent.id, `Ask’s "near me" answers with it once, under the newer save (${mine.length})`);
  }

  // ---------------------------------------------------------------- 2. a passing mention
  console.log('\n2. A passing mention makes no place');
  const shotSent = await capturePicture(PICTURES.ofScribe);
  const shot = await settled(shotSent.id);
  check(shotSent.ok && shot?.status === 'ready', `a screenshot of Scribe showing the restaurant’s name is ready (${shot?.status}${shot?.error ? `, ${shot.error}` : ''})`);
  check(placesOf(shot).length === 0, `it stores no place (${placesOf(shot).length})`);
  if (mergeId) check((await realPlace(mergeId)).length === 2, 'and the real place still has its two rows');

  if (reelSent) {
    const reel = await settled(reelSent.id);
    check(reel?.status === 'ready' && placesOf(reel).length > 0, `the reel about a place stores a place (${reel?.status}, ${placesOf(reel).length})`);
  } else if (!local) {
    note('no reel was read: SCRIBE_M11_REEL_URL names a public reel about one place to read as well');
  }

  // ---------------------------------------------------------------- 3. the clean-up
  console.log('\n3. The clean-up merges rows that are the same place');
  if (!local) {
    note('run by hand on the hosted project, dry run first (docs/verify/m11.md): this account’s places are already merged');
  } else if (mergeId && secondId) {
    const refused = cleanUp('--hosted');
    check(refused.code === 2 && /needs --user/.test(refused.out), 'it refuses the hosted project without a named person, before anything is read');
    // The second save's row is made a place of its own again, as rows written before M11 are.
    const apart = randomUUID();
    await rest(`places?item_id=eq.${secondId}&merge_id=eq.${mergeId}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ merge_id: apart, lat: null, lng: null, geocode_status: 'pending' }) });
    check((await realPlace(mergeId)).length === 1, 'two rows of the same restaurant, each a place of its own');
    const dry = cleanUp('--user', me.userId);
    check(dry.code === 0 && /Dry run on the local stack: 1 place would be merged/.test(dry.out) && /Nothing was written/.test(dry.out), 'the dry run says one place would be merged');
    const lines = dry.out.split('\n');
    const shown = (word) => lines.filter((line) => new RegExp(`^    ${word} .* · in (".*"|an untitled save)`).test(line) && STEAK.test(line)).length;
    check(lines.some((line) => /: 2 rows become one place, found at 13\.7301, 100\.5812$/.test(line)) && shown('stays') === 1 && shown('joins') === 1, 'and shows both rows under the place they would become, each with its neighbourhood, city, pin and save');
    check((await realPlace(mergeId)).length === 1 && (await realPlace(apart)).length === 1, 'and writes nothing');
    const wrote = cleanUp('--user', me.userId, '--write');
    const rows = await realPlace(mergeId);
    check(wrote.code === 0 && /Merged 1 place on the local stack/.test(wrote.out), 'with --write it merges');
    check(rows.length === 2 && rows.every((row) => row.lat === FOUND.lat && row.lng === FOUND.lng && row.geocode_status === 'found'), 'the two rows are one place again, at the located row’s coordinates');
    const again = cleanUp('--user', me.userId, '--write');
    check(again.code === 0 && /Nothing to merge on the local stack/.test(again.out), 'and a second run finds nothing to merge');
  }

  // ---------------------------------------------------------------- 4. edits survive a rewrite
  console.log('\n4. A renamed place and a removed place survive a rewrite');
  if (mergeId && secondId) {
    // "Rename", as the app writes it: to every row of the real place.
    const NAME = 'Ember and Oak, the steak place';
    const renamed = await call(me, `places?merge_id=eq.${mergeId}&removed_at=is.null`, { method: 'PATCH', headers: changed, body: JSON.stringify({ name: NAME, user_edited: true }) });
    check(renamed.ok && renamed.body.length === 2, 'the person renames the place, in both saves at once');
    const asked = await capture({ action: 'rewrite', id: firstSent.id, note: 'For the anniversary dinner.' });
    const again = await rewritten(firstSent.id);
    const kept = placesOf(again);
    check(asked.status === 200 && again?.rewriting === false, 'the first save is written again around a new note');
    check(kept.length === firstPlaces.length && kept.some((place) => place.name === NAME && place.merge_id === mergeId && place.user_edited === true && place.lat === FOUND.lat), 'and its place keeps the name the person gave it, its merge_id and where it is');

    // "Move pin".
    const moved = await call(me, `places?merge_id=eq.${mergeId}&removed_at=is.null`, { method: 'PATCH', headers: changed, body: JSON.stringify({ lat: 13.7242, lng: 100.5791, geocode_status: 'found', user_edited: true }) });
    check(moved.ok && moved.body.length === 2 && moved.body.every((row) => row.lat === 13.7242), 'the person moves its pin, in both saves at once');

    // "Remove from map", then a rewrite of the other save.
    const at = new Date().toISOString();
    const removed = await call(me, `places?merge_id=eq.${mergeId}&removed_at=is.null`, { method: 'PATCH', headers: changed, body: JSON.stringify({ removed_at: at }) });
    check(removed.ok && removed.body.length === 2, 'the person removes it from the map');
    check((await realPlace(mergeId, '&removed_at=is.null')).length === 0, 'the maps, which read only places that are not removed, no longer have it');
    const askedTwo = await capture({ action: 'rewrite', id: secondId, note: 'Went with Sam.' });
    const againTwo = await rewritten(secondId);
    const after = placesOf(againTwo);
    check(askedTwo.status === 200 && againTwo?.rewriting === false, 'the second save is written again');
    check(after.length === 1 && after[0].removed_at !== null && after[0].name === NAME && after[0].merge_id === mergeId, 'and the rewrite does not bring the removed place back, or store it again');
    const gone = await call(me, 'rpc/nearby_places', { method: 'POST', body: JSON.stringify({ lat: 13.7242, lng: 100.5791, radius_m: 500, match_count: 10 }) });
    check(gone.ok && gone.body.every((row) => !made.items.includes(row.item_id)), 'Ask’s "near me" no longer answers with it');

    // Undo puts back exactly what the removal took.
    const back = await call(me, `places?merge_id=eq.${mergeId}&removed_at=eq.${encodeURIComponent(at)}`, { method: 'PATCH', headers: changed, body: JSON.stringify({ removed_at: null }) });
    check(back.ok && back.body.length === 2 && (await realPlace(mergeId, '&removed_at=is.null')).length === 2, 'Undo brings it back, in both saves');
  }

  // ---------------------------------------------------------------- 5. nobody else
  console.log('\n5. Nobody else can read or edit it');
  if (!stranger) {
    note('checked on the local stack and in the database tests (the hosted run has one account)');
  } else if (mergeId) {
    const seen = await call(stranger, `places?select=id&merge_id=eq.${mergeId}`);
    check(seen.ok && seen.body.length === 0, 'another account cannot read the place');
    const edits = await Promise.all(
      [{ name: 'Theirs now', user_edited: true }, { lat: 1, lng: 1, geocode_status: 'found', user_edited: true }, { removed_at: new Date().toISOString() }, { merge_id: randomUUID() }].map((patch) =>
        call(stranger, `places?merge_id=eq.${mergeId}`, { method: 'PATCH', headers: changed, body: JSON.stringify(patch) }),
      ),
    );
    check(edits.every((answer) => answer.ok && answer.body.length === 0), 'or rename it, move it, remove it or split it');
    const forged = await call(stranger, 'places', { method: 'POST', headers: quietly, body: JSON.stringify({ item_id: firstSent.id, user_id: me.userId, ord: 9, name: 'Planted', merge_id: mergeId }) });
    check(!forged.ok, `or add a row to it (${forged.status})`);
    const rows = await realPlace(mergeId, '&removed_at=is.null');
    check(rows.length === 2 && rows.every((row) => row.name !== 'Theirs now' && row.lat === 13.7242), 'the place is as its owner left it');
  }

  // ---------------------------------------------------------------- 6. two saves at the same moment
  console.log('\n6. Two saves of the restaurant at the same moment are one place');
  // The saves above go first: with them there, the model would be shown the place and could say so itself.
  if (made.items.length > 0) await rest(`items?id=in.(${made.items.join(',')})`, { method: 'DELETE', headers: quietly });
  const left = await rest(`places?select=id&item_id=in.(${made.items.join(',')})`);
  check(left.length === 0, 'the saves above are gone, and their places with them');
  // Sent together and never waited for one after the other: each is read while the other is.
  const [oneSent, twoSent] = await Promise.all([capturePicture(PICTURES.first), capturePicture(PICTURES.second)]);
  const [one, two] = await Promise.all([settled(oneSent.id), settled(twoSent.id)]);
  check(oneSent.ok && twoSent.ok && one?.status === 'ready' && two?.status === 'ready', `both are ready (${one?.status}, ${two?.status})`);
  const [onePlace, twoPlace] = [one, two].map((row) => placesOf(row).find((place) => STEAK.test(place.name)));
  check(Boolean(onePlace && twoPlace), 'each stores the restaurant');
  if (onePlace && twoPlace) {
    // What Scribe goes by when the model could not be shown the other save: the name and the neighbourhood, tidied.
    const tidy = (text) => (text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean).join(' ');
    const whereOf = (place) => tidy((place.neighborhood ?? '').split(',')[0]) || tidy(place.city);
    const alike = tidy(onePlace.name) === tidy(twoPlace.name) && whereOf(onePlace) !== '' && whereOf(onePlace) === whereOf(twoPlace);
    const joined = onePlace.merge_id === twoPlace.merge_id;
    if (local || alike || joined) {
      check(joined, 'and the two are one real place, though neither save was there for the other’s model to see');
      check((await realPlace(onePlace.merge_id, '&removed_at=is.null')).length === 2, 'with one row for each save');
    } else {
      note('the model wrote the restaurant’s name or neighbourhood differently on the two pictures, so they are two places: without the other save to show the model, only the same name in the same neighbourhood is joined (docs/DEVIATIONS.md, M11, known limits)');
    }
  }
  console.log(`\n  took ${seconds(Date.now() - startedAt)}`);
} finally {
  // Leave the account as it was found.
  const quiet = (work) => work.catch(() => {});
  await sleep(local ? 500 : 3000);
  if (made.items.length > 0) {
    const list = made.items.join(',');
    const remove = (bucket, prefixes) => quiet(fetch(`${url}/storage/v1/object/${bucket}`, { method: 'DELETE', headers: { ...me.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes }) }));
    await remove('originals', made.items.map((id) => `${me.userId}/${id}/original.jpg`));
    await remove('derived', made.items.map((id) => `${me.userId}/${id}/thumb.jpg`));
    await quiet(rest(`reminders?source_item_id=in.(${list})`, { method: 'DELETE', headers: quietly }));
    await quiet(rest(`items?id=in.(${list})`, { method: 'DELETE', headers: quietly }));
  }
}

if (failures.length > 0) {
  console.error(`\nFAILED: ${failures.length} check${failures.length === 1 ? '' : 's'} did not pass.`);
  process.exit(1);
}
console.log('PASSED: M11 acceptance checks.');
