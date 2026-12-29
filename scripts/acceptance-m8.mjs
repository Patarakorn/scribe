// M8 "Done when" checks that need the server, made the way the app makes them (PRD section 15):
//
//   * the push-day reel becomes a follow-along: movements in sections, each with its sets, reps,
//     rest and the moment the reel shows it (the phone counts the sets and runs the timers);
//   * a recipe becomes one too, with ingredients to tick, and the ticks survive a rewrite;
//   * a 60-page lecture PDF becomes a deck: sixty pages, each with its picture, a small picture
//     for the strip and notes, inside the time the durable function is given;
//   * a PDF that is not slides stays an article;
//   * places are kept with their city, a place keeps where it is across a rewrite, and nobody
//     else can read the places, the deck or its pictures.
//
//   node scripts/acceptance-m8.mjs --local     the local stack, the stand-in reader and model
//   node scripts/acceptance-m8.mjs             the hosted project, real videos and models
//
// The local run needs the functions and the worker (`npm run functions:local`, `npm run worker:local`).
// The hosted run signs in as the test account in .acceptance-account.local (gitignored), reads two
// public YouTube videos (SCRIBE_M8_WORKOUT_URL and SCRIBE_M8_RECIPE_URL name others) and the
// fixture lecture, and removes everything it made. A reel is read on hosted only when
// SCRIBE_M8_REEL_URL names a public one. Nothing it reads is printed.
// What only a phone can show (ticking sets, the rest timer, the strip, "Near me") is in the screen tests.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { DECK_MAX_PAGES, pagePaths } from '../supabase/functions/_shared/shared/deck.ts';
import { assertLocal, localStack } from './local-stack.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const local = process.argv.includes('--local');
const READY_MS = local ? 60_000 : 8 * 60_000;
/** What the durable function is given for one save (workers/template.yaml, ExecutionTimeout). */
const DECK_BUDGET_MS = 900_000;
const LECTURE = 'fixtures/m8/lecture-14-island-biogeography.pdf';
const LECTURE_PAGES = 60;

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
const run = Date.now().toString(36);
let LINKS;
if (local) {
  ({ url, publishableKey: key } = localStack());
  assertLocal(url);
  const { users } = JSON.parse(readFileSync(root + 'supabase/local/test-users.json', 'utf8'));
  ({ email, password } = users.find((user) => user.key === 'owner'));
  other = users.find((user) => user.key === 'friend');
  // The stand-in reader knows these two reels by their address, and reads any other reel as the Tokyo one.
  LINKS = { workout: `https://www.instagram.com/reel/C7pushday${run}/`, recipe: `https://www.instagram.com/reel/C8salmon${run}/`, places: `https://www.instagram.com/reel/C7tokyoeats${run}/`, reel: null };
} else {
  const app = envFile('.env.local');
  const account = envFile('.acceptance-account.local');
  url = app.EXPO_PUBLIC_SUPABASE_URL;
  key = app.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  email = account.SCRIBE_TEST_EMAIL;
  password = account.SCRIBE_TEST_PASSWORD;
  if (!url || !key) throw new Error('.env.local needs EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  if (!email || !password) throw new Error('.acceptance-account.local needs SCRIBE_TEST_EMAIL and SCRIBE_TEST_PASSWORD');
  LINKS = {
    workout: process.env.SCRIBE_M8_WORKOUT_URL ?? 'https://www.youtube.com/shorts/bvwg4D9UWGI',
    recipe: process.env.SCRIBE_M8_RECIPE_URL ?? 'https://www.youtube.com/shorts/YbR_965aIGg',
    places: null,
    reel: process.env.SCRIBE_M8_REEL_URL ?? null,
  };
}
/** Hosted has no reel of places to read, so the places come from a note that names them. */
const PLACES_NOTE =
  'Places for the January trip. In Tokyo: Senso-ji temple in Asakusa, and the Tsukiji Outer Market for breakfast. In Kyoto: Fushimi Inari Shrine early in the morning, and Nishiki Market for lunch. Back home in Cambridge, Massachusetts: Sanders Theatre at 45 Quincy Street for the winter concert.';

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
async function upload(bucket, path, bytes, type) {
  const response = await fetch(`${url}/storage/v1/object/${bucket}/${path}`, { method: 'POST', headers: { ...me.headers, 'Content-Type': type, 'x-upsert': 'true' }, body: bytes });
  if (!response.ok) throw new Error(`upload to ${bucket} failed with ${response.status}`);
}
/** A stored file as `who` would fetch it: its bytes, or null when they may not read it. */
async function download(who, bucket, path) {
  const response = await fetch(`${url}/storage/v1/object/authenticated/${bucket}/${path}`, { headers: who.headers });
  return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
}
const isJpeg = (bytes) => bytes !== null && bytes.length > 1000 && bytes[0] === 0xff && bytes[1] === 0xd8;

async function until(read, done, budget) {
  const started = Date.now();
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() - started > budget) return value;
    await sleep(local ? 400 : 4000);
  }
}
const ITEM = 'id,type,status,error,view,view_data,title,dek,article,source_platform,duration_seconds,thumb_path,rewriting,captured_at,places(id,name,city,lat,lng,geocode_status,ord),actionables(id)';
const itemRow = async (id) => (await rest(`items?select=${ITEM}&id=eq.${id}`))[0] ?? null;
const settled = (id, budget = READY_MS) => until(() => itemRow(id), (row) => row?.status === 'ready' || row?.status === 'failed', budget);
const rewritten = (id) => until(() => itemRow(id), (row) => row?.rewriting === false, READY_MS);
const stagesOf = async (id) => (await rest(`job_log?select=stage,status&item_id=eq.${id}`)).map((row) => row.stage);
const stepsOf = (row) => (row?.view_data?.sections ?? []).flatMap((section) => section.steps ?? []);

// ------------------------------------------------------------------ what the phone sends
const made = { items: [] };
async function captureLink(link) {
  const id = randomUUID();
  made.items.push(id);
  const answer = await capture({ action: 'create', id, captured_at: new Date().toISOString(), timezone, type: 'article', url: link });
  return { id, ok: answer.status === 200 };
}
async function captureNote(text) {
  const id = randomUUID();
  made.items.push(id);
  const answer = await capture({ action: 'create', id, captured_at: new Date().toISOString(), timezone, type: 'note', text });
  return { id, ok: answer.status === 200 };
}
async function captureDocument(path, name) {
  const bytes = readFileSync(root + path);
  const id = randomUUID();
  made.items.push(id);
  const [answer] = await Promise.all([
    capture({ action: 'create', id, captured_at: new Date().toISOString(), timezone, type: 'document', original: { name, mime: 'application/pdf', bytes: bytes.length } }),
    upload('originals', `${me.userId}/${id}/original.pdf`, bytes, 'application/pdf'),
  ]);
  const queued = await capture({ action: 'uploaded', id });
  return { id, ok: answer.status === 200 && queued.status === 200, at: Date.now() };
}

const startedAt = Date.now();
try {
  console.log(`Signed in. ${local ? 'Local stack, stand-in reader and model.' : 'Hosted project, real videos and models.'}\n`);

  // Everything is sent first and read side by side, as a person who saves four things in a row would have it.
  const lecture = await captureDocument(LECTURE, 'Lecture 14 - Island biogeography.pdf');
  const workout = await captureLink(LINKS.workout);
  const recipe = await captureLink(LINKS.recipe);
  const trip = LINKS.places ? await captureLink(LINKS.places) : await captureNote(PLACES_NOTE);
  const guide = await captureDocument('fixtures/m7/pm-interview-guide.pdf', 'pm-interview-guide.pdf');
  const reel = LINKS.reel ? await captureLink(LINKS.reel) : null;
  check([lecture, workout, recipe, trip, guide, ...(reel ? [reel] : [])].every((sent) => sent.ok), 'capture accepted the lecture, the two videos, the places and a plain PDF');

  // ---------------------------------------------------------------- 1. the workout
  console.log('\n1. A workout becomes a follow-along');
  const push = await settled(workout.id);
  check(push?.status === 'ready', `it is ready (${push?.status}${push?.error ? `, ${push.error}` : ''})`);
  if (push?.status === 'ready') {
    const data = push.view_data ?? {};
    const steps = stepsOf(push);
    check(push.view === 'follow_along' && data.kind === 'workout', `it opens as a follow-along workout (${push.view}, ${data.kind ?? 'no kind'})`);
    check(steps.length >= 3 && steps.every((step) => typeof step.name === 'string' && step.name.length > 0), `with ${steps.length} movements, each named`);
    const counted = steps.filter((step) => Number.isInteger(step.sets) && step.sets > 0);
    check(counted.length >= Math.ceil(steps.length / 2), `sets to count on ${counted.length} of them`);
    check(counted.every((step) => typeof step.reps === 'string' && step.reps.length > 0), 'each with its reps');
    const timed = steps.map((step) => step.t_seconds).filter((t) => t !== null);
    check(timed.every((t) => t >= 0 && (push.duration_seconds === null || t <= push.duration_seconds)), `the moments it names are inside the video (${timed.length} of ${steps.length} named)`);
    check((push.article?.blocks ?? []).length > 0, 'and it still has its article, for Ask and for "Show as…"');
    if (local) {
      check(steps.length === 5 && data.sections.length === 2 && data.sections[0].title === 'Press', 'five movements in two sections, as the reel has them');
      check(steps[0].sets === 4 && steps[0].reps === '8' && steps.every((step) => step.rest_seconds === 60), 'four sets of eight first, and sixty seconds of rest between sets');
      check(data.total_minutes === 25 && steps[1].t_seconds === 12, 'about 25 minutes, and the second movement is shown at 0:12');
    } else {
      note(`a real video: ${steps.length} movements in ${data.sections?.length ?? 0} section${data.sections?.length === 1 ? '' : 's'}, rest named on ${steps.filter((step) => step.rest_seconds).length}, timers on ${steps.filter((step) => step.duration_seconds).length}`);
      check(steps.some((step) => step.rest_seconds || step.duration_seconds || step.sets), 'there is something to count or to time');
    }
  }

  // ---------------------------------------------------------------- 2. the recipe
  console.log('\n2. A recipe becomes a follow-along with ingredients');
  const dish = await settled(recipe.id);
  check(dish?.status === 'ready', `it is ready (${dish?.status}${dish?.error ? `, ${dish.error}` : ''})`);
  if (dish?.status === 'ready') {
    const data = dish.view_data ?? {};
    const steps = stepsOf(dish);
    const ingredients = data.ingredients ?? [];
    check(dish.view === 'follow_along' && data.kind === 'recipe', `it opens as a follow-along recipe (${dish.view}, ${data.kind ?? 'no kind'})`);
    check(ingredients.length >= 3 && ingredients.every((entry) => entry.done === false), `with ${ingredients.length} ingredients, none ticked yet`);
    check(steps.length >= 3, `and ${steps.length} steps`);
    if (local) {
      check(ingredients.length === 8 && steps.length === 6 && data.serves === 'Serves 2', 'eight ingredients, six steps, serves two');
      check(steps.filter((step) => step.duration_seconds).map((step) => step.duration_seconds).join(',') === '240,120,180', 'three of the steps are timed: four, two and three minutes');
    } else {
      note(`a real video: ${steps.filter((step) => step.duration_seconds).length} timed step${steps.filter((step) => step.duration_seconds).length === 1 ? '' : 's'}, ${data.serves ? 'servings named' : 'no servings named'}`);
    }
    if (ingredients.length >= 2) {
      // The phone ticks an ingredient by writing the list back; a rewrite must not untick it.
      const ticked = { ...data, ingredients: ingredients.map((entry, index) => (index === 1 ? { ...entry, done: true } : entry)) };
      await rest(`items?id=eq.${recipe.id}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ view_data: ticked }) });
      const asked = await capture({ action: 'rewrite', id: recipe.id, note: 'Cooking this for two on Friday.' });
      const again = asked.status === 200 ? await rewritten(recipe.id) : null;
      const after = again?.view_data?.ingredients ?? [];
      check(asked.status === 200 && again?.rewriting === false && again?.view === 'follow_along', 'a rewrite around a new note keeps it a follow-along');
      const kept = after.find((entry) => entry.text === ingredients[1].text);
      // The model may word an ingredient differently the second time; a tick follows the same words.
      if (kept) check(kept.done === true && after.filter((entry) => entry.done).length === 1, 'and the ticked ingredient is still ticked, and only that one');
      else note('the rewrite worded that ingredient differently, so its tick had nothing to follow');
    }
  }

  // ---------------------------------------------------------------- 3. the lecture
  console.log('\n3. A 60-page lecture PDF becomes a deck');
  const slides = await settled(lecture.id, DECK_BUDGET_MS);
  const took = Date.now() - lecture.at;
  check(slides?.status === 'ready', `it is ready (${slides?.status}${slides?.error ? `, ${slides.error}` : ''})`);
  if (slides?.status === 'ready') {
    const data = slides.view_data ?? {};
    const pages = data.pages ?? [];
    check(took < DECK_BUDGET_MS, `inside the fifteen minutes one save is given (${seconds(took)})`);
    check(slides.view === 'deck', `it opens as a deck (${slides.view})`);
    check(data.page_count === LECTURE_PAGES && pages.length === LECTURE_PAGES, `with ${pages.length} of ${LECTURE_PAGES} pages`);
    check(pages.every((page, index) => page.n === index + 1), 'in order, numbered from 1');
    const paths = pages.map((page) => pagePaths(me.userId, lecture.id, page.n));
    check(pages.every((page, index) => page.image_path === paths[index].image && page.thumb_path === paths[index].thumb), 'each with its picture and a small one for the strip, in its own folder');
    check(pages.every((page) => typeof page.notes === 'string' && page.notes.trim().length >= 20), `notes on every page (${pages.filter((page) => (page.notes ?? '').trim().length >= 20).length} of ${pages.length})`);
    check(pages.every((page) => typeof page.title === 'string' && page.title.trim().length > 0), 'and a title on every page');
    check(pages.every((page) => page.width > page.height && Math.max(page.width, page.height) === 1600), 'the pictures are landscape, 1600 px on the long side');
    check((data.key_points ?? []).length >= 3, `the Summary has ${(data.key_points ?? []).length} key points`);
    check(slides.actionables.length > 0, `and ${slides.actionables.length} actionable${slides.actionables.length === 1 ? '' : 's'}`);
    // Every picture is fetched as the phone would fetch it.
    const fetched = await Promise.all(pages.flatMap((page) => [download(me, 'derived', page.image_path), download(me, 'derived', page.thumb_path)]));
    check(fetched.every(isJpeg), `all ${fetched.length} pictures are stored and are JPEGs (${fetched.filter(isJpeg).length})`);
    check(Boolean(slides.thumb_path) && isJpeg(await download(me, 'derived', slides.thumb_path)), 'the first slide is the save’s thumbnail');
    const stages = await stagesOf(lecture.id);
    check(stages.includes('deck-render') && stages.includes('deck-notes') && !stages.includes('deck-fallback'), 'the log shows the pages drawn and the notes written, with no fallback');
    const terms = pages.filter((page) => (page.terms ?? []).length > 0);
    check(terms.every((page) => page.terms.every((term) => page.notes.toLowerCase().includes(term.toLowerCase()))), `terms are words from their own note (${terms.length} pages define one)`);
    if (local) {
      check(slides.title === 'Lecture 14: Island biogeography' && pages[7].title === 'A worked example' && pages[5].terms[0] === 'species–area relationship', 'the stand-in reads each slide’s own title, note and term');
    } else {
      check(/island|biogeograph/i.test(`${slides.title} ${slides.dek}`), 'the title or the line under it says what the lecture is about');
      const about = pages.filter((page) => /species|island|area|extinction|immigration|habitat|reserve|equilibrium/i.test(page.notes));
      check(about.length >= 50, `the notes are about their slides (${about.length} of ${pages.length} name the lecture’s subjects)`);
    }

    // A rewrite keeps the pages that were drawn.
    const asked = await capture({ action: 'rewrite', id: lecture.id, note: 'For the final on the 14th.' });
    const again = asked.status === 200 ? await rewritten(lecture.id) : null;
    const after = again?.view_data?.pages ?? [];
    check(asked.status === 200 && again?.view === 'deck' && after.length === LECTURE_PAGES && after.every((page, index) => page.image_path === pages[index].image_path && page.notes === pages[index].notes), 'a rewrite around a new note keeps the deck and its sixty pages');
  }

  console.log('\n4. A PDF that is not slides stays an article');
  const plain = await settled(guide.id);
  check(plain?.status === 'ready' && plain.view !== 'deck' && plain.view_data?.pages === undefined, `the portrait guide opens as ${plain?.view}, with no pages drawn`);
  check(!(await stagesOf(guide.id)).some((stage) => stage.startsWith('deck')), 'and no deck stage ran for it');

  // ---------------------------------------------------------------- 5. places
  console.log('\n5. Places are kept with their city');
  const journey = await settled(trip.id);
  check(journey?.status === 'ready', `the save of places is ready (${journey?.status}${journey?.error ? `, ${journey.error}` : ''})`);
  if (journey?.status === 'ready') {
    const places = [...journey.places].sort((a, b) => a.ord - b.ord);
    const cities = [...new Set(places.map((place) => place.city).filter(Boolean))];
    if (local) {
      check(places.length === 6 && places.every((place) => place.city === 'Tokyo'), `six places, each in Tokyo (${places.length}, ${cities.join(', ') || 'no city'})`);
    } else {
      check(places.length >= 4, `it names ${places.length} places`);
      check(places.filter((place) => place.city).length >= places.length - 1, `nearly all with a city (${places.filter((place) => place.city).length} of ${places.length})`);
      check(['Tokyo', 'Kyoto', 'Cambridge'].every((city) => cities.some((found) => found.toLowerCase().includes(city.toLowerCase()))), `in the three cities the note names (${cities.join(', ')})`);
    }
    // What the Places screen reads: every place with the save it came from.
    const listed = await rest(`places?select=id,name,city,lat,lng,items!inner(id,title,deleted_at)&item_id=eq.${trip.id}`);
    check(listed.length === places.length && listed.every((place) => place.items?.id === trip.id), 'each place can be read with its save, as Places lists them');

    if (places.length > 0) {
      // The phone finds where a place is and writes it back; a rewrite must not lose it.
      const [first] = places;
      await rest(`places?id=eq.${first.id}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ lat: 35.6751, lng: 139.7633, geocode_status: 'found' }) });
      const asked = await capture({ action: 'rewrite', id: trip.id, note: 'We land on January 3rd.' });
      const again = asked.status === 200 ? await rewritten(trip.id) : null;
      const same = (again?.places ?? []).find((place) => place.name.toLowerCase() === first.name.toLowerCase());
      check(asked.status === 200 && again?.rewriting === false && again.places.length > 0, `the save is written again around a new note, with its places (${again?.places?.length ?? 0})`);
      if (same) check(same.lat === 35.6751 && same.lng === 139.7633 && same.geocode_status === 'found', 'and the place that was found keeps where it is');
      // The stand-in names the same places every time; a real model may not.
      else if (local) check(false, 'the place is still there after the rewrite');
      else note('the rewrite named that place differently, so there was nothing to carry over');
    }
  }
  if (reel) {
    const read = await settled(reel.id);
    check(read?.status === 'ready', `the named reel is ready (${read?.status}${read?.error ? `, ${read.error}` : ''})`);
    note(`a real reel: opens as ${read?.view}, ${stepsOf(read).length} steps, ${read?.places?.length ?? 0} places`);
  } else if (!local) {
    note('no reel named for this run (SCRIBE_M8_REEL_URL): the reel is checked with the stand-in and on the phone');
  }

  // ---------------------------------------------------------------- 6. nobody else
  console.log('\n6. Nobody else can read it');
  if (!stranger) {
    note('checked on the local stack and in the database tests (the hosted run has one account)');
  } else {
    const ids = made.items.join(',');
    const theirs = await Promise.all([call(stranger, `items?select=id&id=in.(${ids})`), call(stranger, `places?select=id&item_id=in.(${ids})`)]);
    check(theirs.every((answer) => answer.ok && answer.body.length === 0), 'another account sees none of the saves or their places');
    const page = pagePaths(me.userId, lecture.id, 1);
    const [picture, small] = await Promise.all([download(stranger, 'derived', page.image), download(stranger, 'derived', page.thumb)]);
    check(picture === null && small === null, 'and cannot fetch a page of the deck');
    const moved = await call(stranger, `places?item_id=eq.${trip.id}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ city: 'Elsewhere' }) });
    check(moved.ok && moved.body.length === 0, 'or change a place');
  }
  console.log(`\n  took ${seconds(Date.now() - startedAt)}; the deck took ${seconds(took)} from the upload to ready`);
} finally {
  // Leave the account as it was found.
  const quiet = (work) => work.catch(() => {});
  await sleep(local ? 500 : 3000);
  if (made.items.length > 0) {
    const list = made.items.join(',');
    const remove = (bucket, prefixes) => quiet(fetch(`${url}/storage/v1/object/${bucket}`, { method: 'DELETE', headers: { ...me.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes }) }));
    await remove('originals', made.items.map((id) => `${me.userId}/${id}/original.pdf`));
    const pictures = made.items.flatMap((id) => [`${me.userId}/${id}/thumb.jpg`, ...Array.from({ length: id === made.items[0] ? DECK_MAX_PAGES : 0 }, (_, index) => Object.values(pagePaths(me.userId, id, index + 1))).flat()]);
    for (let at = 0; at < pictures.length; at += 100) await remove('derived', pictures.slice(at, at + 100));
    await quiet(rest(`reminders?source_item_id=in.(${list})`, { method: 'DELETE', headers: quietly }));
    await quiet(rest(`items?id=in.(${list})`, { method: 'DELETE', headers: quietly }));
  }
}

if (failures.length > 0) {
  console.error(`\nFAILED: ${failures.length} check${failures.length === 1 ? '' : 's'} did not pass.`);
  process.exit(1);
}
console.log('PASSED: M8 acceptance checks.');
