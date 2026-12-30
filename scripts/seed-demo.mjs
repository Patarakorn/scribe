// Fills the `demo` account on the LOCAL Supabase stack with the design's library: six Areas with
// covers and 35 saves, including the full content behind the design's article, list, thread and
// event boards, the Tokyo reel as a map and the harness talk as a transcript (M5). Screen tests and
// side-by-side checks against the design start from it.
// For goals and relations (M7): the PM guide is a real combination of three saves that stay in Files,
// the harness talk has its AI chat linked, the evals talk carries the offer to link that chat, and
// every goal has the saves and reminders the design gives it.
// For Ask (M3) it also writes what search reads (passages with the stand-in embedding), where the
// Tokyo places are, the design's five past conversations, and its goals and facts.
// For the heavy views (M8): the push-day reel and the salmon recipe are follow-alongs, Lecture 14 is
// a deck of the fixture's sixty slides (drawn by the worker's own PDF reader), and the design's
// places in Tokyo, Kyoto and Cambridge are on the map, each with its city.
//
//   node scripts/seed-local-users.mjs && node scripts/seed-demo.mjs
//   node scripts/seed-demo.mjs --account demo2     the same library for another account in test-users.json
//
// Each account gets its own ids (they are the tables' keys), so two copies never collide: the screen
// tests give each simulator its own copy, and `walk` is a copy for testing by hand.
//
// Pictures come from fixtures/design (the design file's own images, kept out of the repo). Where
// that folder is missing, the stand-in pictures in fixtures/m1 and fixtures/m2 are used instead.
// Run it again at any time: the account's library is replaced, not added to.
import { existsSync, readFileSync } from 'node:fs';

import { pagePaths } from '../supabase/functions/_shared/shared/deck.ts';
import { fakeEmbedding } from '../supabase/functions/_shared/shared/fake-ai.ts';
import { FAKE_LECTURE } from '../supabase/functions/_shared/shared/fake-deck.ts';
import { FAKE_PUSH_DAY, FAKE_SALMON } from '../supabase/functions/_shared/shared/fake-links.ts';
import { linkRawText, parseLink } from '../supabase/functions/_shared/shared/links.ts';
import { pageLabel } from '../supabase/functions/_shared/shared/relate.ts';
import { AUDIO_KEEP_DAYS, audioPath, BUCKET_AUDIO, recordingRawText, SEGMENT_MIME, SEGMENT_SECONDS } from '../supabase/functions/_shared/shared/recording.ts';
import { DECK_FIXTURE, deckPages } from './deck-pages.mjs';
import { demoUuid, saveDemoIds } from './demo-ids.mjs';
import { assertLocal, localStack } from './local-stack.mjs';

const root = new URL('..', import.meta.url);
const { users } = JSON.parse(readFileSync(new URL('supabase/local/test-users.json', root), 'utf8'));
const named = process.argv.indexOf('--account');
const account = named >= 0 ? process.argv[named + 1] : 'demo';
const demo = users.find((user) => user.key === account);
if (!demo) throw new Error(`supabase/local/test-users.json has no "${account}" account.`);
const { url, secretKey } = localStack();
assertLocal(url);
const headers = { apikey: secretKey, Authorization: `Bearer ${secretKey}` };
const json = { ...headers, 'Content-Type': 'application/json', Prefer: 'return=minimal' };

// ---------------------------------------------------------------- helpers

/** The same id on every run, so screen tests can name a save. Every key asked for is written down for them. */
const ids = {};
const uuid = (key) => (ids[key] ??= demoUuid(account, key));

async function rest(method, path, body) {
  const response = await fetch(`${url}/rest/v1/${path}`, { method, headers: json, body: body ? JSON.stringify(body) : undefined });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
}

async function upload(bucket, path, bytes, type) {
  const response = await fetch(`${url}/storage/v1/object/${bucket}/${path}`, { method: 'POST', headers: { ...headers, 'Content-Type': type, 'x-upsert': 'true' }, body: bytes });
  if (!response.ok) throw new Error(`upload ${bucket}/${path}: ${response.status} ${await response.text()}`);
}

const file = (path) => readFileSync(new URL(path, root));
const design = (name) => (existsSync(new URL(`fixtures/design/${name}.jpg`, root)) ? file(`fixtures/design/${name}.jpg`) : null);
const picture = (name) => design(name) ?? file('fixtures/m1/photo.jpg');
const PDF = file('fixtures/m1/lecture-14.pdf');
/** One spoken minute, used for every minute of a demo recording whose audio is kept. */
const MINUTE = file('fixtures/m6/minute.m4a');

const MONTHS = { Oct: 10, Nov: 11, Dec: 12 };
const pad = (value) => String(value).padStart(2, '0');
/** "Dec 12" as midday on this machine, which is also the simulator's clock, so the date reads as written. */
const at = (day) => {
  if (day === 'Today') return new Date().toISOString();
  const [month, date] = day.split(' ');
  return new Date(2026, MONTHS[month] - 1, Number(date), 12).toISOString();
};
const local = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const inDays = (count) => {
  const date = new Date();
  date.setDate(date.getDate() + count);
  return local(date);
};
/** The next day of the week that is not today (0 is Sunday). */
const coming = (weekday) => inDays(((weekday - new Date().getDay() + 7) % 7) || 7);
const seconds = (clock) => clock.split(':').reduce((total, part) => total * 60 + Number(part), 0);
/** The day a recording's audio is deleted: seven days after it was made (PRD 8.4). */
const keptUntil = (captured) => new Date(new Date(captured).getTime() + AUDIO_KEEP_DAYS * 86_400_000).toISOString();

const p = (text) => ({ type: 'p', text });
const h = (text) => ({ type: 'h', text });
const q = (text, attribution) => ({ type: 'q', text, attribution });
const ts = (time, title, text) => ({ type: 'ts', at: time, title, text });
const ex = (name, sets, cue, time) => ({ type: 'ex', name, sets, cue, at: time });
let placeNumber = 0;
const place = (name, neighborhood, text) => ({ type: 'place', number: ++placeNumber, name, neighborhood, text });
const marks = (...pairs) => pairs.map(([time, label]) => ({ time: seconds(time), label }));
const todo = (text, detail = null, link = null, reminder_title = null) => ({ text, detail, url: link, reminder_title });

// ---------------------------------------------------------------- the library

const AREAS = [
  { key: 'school', name: 'School', emoji: '🎓', style: 'sketch', focus: '50% 35%' },
  { key: 'sports', name: 'Sports', emoji: '🏀', style: 'painting', focus: '45% 55%' },
  { key: 'fun', name: 'Fun', emoji: '🎈', style: 'painting', focus: '50% 60%' },
  { key: 'travel', name: 'Travel', emoji: '✈️', style: 'print', focus: '55% 30%' },
  { key: 'career', name: 'Career', emoji: '💼', style: 'print', focus: '50% 30%' },
  { key: 'building', name: 'Building', emoji: '🛠️', style: 'print', focus: '45% 40%' },
];
const STAND_IN_COVERS = { school: 'sketch-0', sports: 'painting-0', fun: 'painting-1', travel: 'print-0', career: 'print-1', building: 'print-2' };

const TYPE_WORDS = { reel: 'a reel', video: 'a video', screenshot: 'a screenshot', photo: 'a photo', document: 'a document', chat: 'an AI chat', recording: 'a recording', note: 'a note', article: 'an article' };

/** sv(key, area, type, day, title, dek, { img, source, name, link, minutes, ... }) */
const SAVES = [];
const sv = (key, area, type, day, title, dek, more = {}) => SAVES.push({ key, area, type, day, title, dek, ...more });

// Travel
sv('tokyo1', 'travel', 'reel', 'Dec 12', 'Six counters worth the wait in Tokyo', 'One reel, six stops, and a route that stays on two train lines.', {
  img: 'sushi',
  source: 'From a reel by @tokyo.eats, saved Dec 12',
  link: 'instagram.com/reel/C7tokyoeats',
  view: 'map',
  platform: 'instagram',
  author: '@tokyo.eats',
  secs: 42,
  blocks: [
    p('The reel moves fast: forty seconds, six restaurants, captions on half of them. Slowed down, it is a tidy itinerary. Everything sits on the Yamanote or Ginza line, and nothing needs a reservation more than a week out.'),
    h('Start standing up'),
    place('Sushi Nami', 'Yurakucho, under the tracks', 'A ten-seat standing bar. Order the three-piece tuna set first; the reel lingers on it for a reason. Cash only, and the line is shortest before 11:30.'),
    place('Tsukemen Roku', 'Shinjuku, west exit', 'Thick noodles and a dipping broth closer to gravy. Ask for the hot stone at the end to reheat what is left.'),
    q('Go before 11:30 or after two. In between, everyone has the same idea.', 'Said in the reel at 0:21'),
    { type: 'img', picture: 'ramen', caption: 'Frame at 0:14. The dipping broth at Tsukemen Roku.' },
    h('Then follow the smoke'),
    place('Yakitori Sumi', 'Ebisu', 'Open until two in the morning. Counter seats face the grill, and the tsukune sells out by ten.'),
    place('Curry Hatch', 'Shimokitazawa', 'A six-stool curry window. The reel calls the half-and-half plate the order.'),
    place('Kissa Lune', 'Jimbocho', 'Thick toast, siphon coffee, no laptops. A slow morning before the bookshops open.'),
    place('Onigiri Tomo', 'Asakusa', 'Made to order and eaten at the counter. Salmon and salted plum, per the caption.'),
  ],
  marks: marks(['0:08', 'Sushi Nami'], ['0:14', 'Tsukemen Roku'], ['0:21', 'The timing tip'], ['0:27', 'Yakitori Sumi']),
  todos: [
    todo('Sushi Nami before 11:30', 'Yurakucho · cash only'),
    todo('Tsukemen Roku, west exit', 'Shinjuku · ask for the hot stone'),
    todo('Book a counter seat at Yakitori Sumi', 'Ebisu · open until 2 AM'),
    todo('Curry Hatch, half-and-half plate', 'Shimokitazawa'),
    todo('Kissa Lune before the bookshops', 'Jimbocho'),
    todo('Onigiri Tomo in Asakusa', 'Asakusa · before ten'),
  ],
  remind: { title: 'Plan the Tokyo food route', due_date: coming(2), due_time: '19:00' },
  // name, neighborhood, note, address, lat, lng, the moment in the reel, and how sure the pin is.
  // Six are on the map (one of them only to its neighborhood) and one was never named.
  city: 'Tokyo',
  places: [
    ['Sushi Nami', 'Yurakucho, under the tracks', 'Ten-seat standing bar. Tuna set first, cash only.', null, 35.6751, 139.7633, '0:08'],
    ['Tsukemen Roku', 'Shinjuku, west exit', 'Thick noodles. Ask for the hot stone at the end.', null, 35.6909, 139.6983, '0:14'],
    ['Yakitori Sumi', 'Ebisu', 'Open until two. The tsukune sells out by ten.', null, 35.6467, 139.7101, '0:27'],
    ['Curry Hatch', 'Shimokitazawa', 'Six stools. Order the half-and-half plate.', null, 35.6617, 139.6681, '0:31', 'approximate'],
    ['Kissa Lune', 'Jimbocho', 'Thick toast, siphon coffee, no laptops.', null, 35.6959, 139.7577, '0:35'],
    ['Onigiri Tomo', 'Asakusa', 'Made to order. Salmon and salted plum.', null, 35.7148, 139.7967, '0:42'],
    ['A standing soba stall', 'Named only as “by the station”', 'Shown at 0:38 with no name on screen.', null, null, null, '0:38', 'not_found'],
  ],
});
sv('tokyo2', 'travel', 'reel', 'Dec 8', 'Tsukemen, explained in ninety seconds', 'How to order it, dip it and finish the broth.', {
  img: 'ramen',
  source: 'From a reel by @noodle.hours, saved Dec 8',
  link: 'instagram.com/reel/C6tsukemen',
  note: 'For the January trip. We land at Haneda on the 3rd.',
  blocks: [
    p('Tsukemen is ramen taken apart: cold, thick noodles on one side and a concentrated broth on the other. The reel covers the three things first-timers get wrong.'),
    ts('0:18', 'Dip, do not pour', 'A third of the noodles at a time, so the broth stays hot.'),
    ts('0:52', 'Ask for soup-wari', 'At the end, the kitchen thins what is left into something you can drink.'),
  ],
  marks: marks(['0:18', 'How to dip'], ['0:52', 'Soup-wari']),
});
sv('tokyo3', 'travel', 'reel', 'Nov 30', 'Where Ebisu eats after midnight', 'Three yakitori counters that stay open late.', {
  img: 'yakitori',
  source: 'From a reel by @tokyo.eats, saved Nov 30',
  link: 'instagram.com/reel/C5ebisu',
  city: 'Tokyo',
  places: [
    ['Torikichi', 'Ebisu, east side', 'Twelve seats around the grill. Last order at 1:30.', null, 35.6492, 139.7155, '0:12'],
    ['Hinotori', 'Ebisu, south exit', 'Chicken skin skewers and a short sake list.', null, 35.6432, 139.7068, '0:24'],
    // The same counter as in "Six counters worth the wait in Tokyo": one real place from two saves (M11).
    ['Yakitori Sumi', 'Ebisu', 'The third counter. Open until two, and the tsukune goes early.', null, 35.6467, 139.7101, '0:36'],
  ],
});
sv('tokyo4', 'travel', 'reel', 'Oct 27', 'Old-school coffee shops for slow mornings', 'Thick toast, siphon coffee, no laptops.', {
  img: 'kissa',
  source: 'From a reel by @kissa.diary, saved Oct 27',
  link: 'instagram.com/reel/C4kissa',
  city: 'Tokyo',
  places: [
    ['Coffee Ron', 'Tsukiji', 'Egg sandwich and a dark roast, open from seven.', null, 35.665, 139.771, '0:16'],
    ['Kissa Hato', 'Ueno', 'Velvet booths and a pudding people line up for.', null, 35.7105, 139.7745, '0:33'],
  ],
});
sv('rail', 'travel', 'document', 'Dec 6', 'Rail passes: what each one covers', 'A fare table, turned into a decision.', { img: 'pdf', source: 'From a PDF in Files, saved Dec 6', name: 'rail-passes.pdf', pdf: true });
sv('ryokan', 'travel', 'chat', 'Dec 1', 'A Kyoto ryokan shortlist', 'Four options from an AI chat, with prices.', {
  img: 'chat',
  city: 'Kyoto',
  places: [
    ['Ryokan Sawa', 'Kyoto, Gion', 'Eight rooms. Dinner is included.', null, 35.0037, 135.7751],
    ['Kamo Inn', 'Kyoto, by the river', 'The cheapest of the four, shared bath.', null, 35.0116, 135.7714],
    ['Higashiyama House', 'Kyoto, Higashiyama', 'A machiya with a private garden.', null, 34.9983, 135.7806],
    ['Arashi Lodge', 'Kyoto, Arashiyama', 'Far from the center, close to the bamboo.', null, 35.0094, 135.6668],
  ],
});

// Fun
sv('concert', 'fun', 'screenshot', 'Dec 19', 'Winter concert at Sanders Theatre', 'Saturday, Jan 16 at 8 PM. Doors at 7:30.', {
  img: 'flyer',
  standIn: 'fixtures/m2/flyer.jpg',
  source: 'From a photo of a flyer, saved Dec 19',
  view: 'event',
  blocks: [
    p('You photographed this flyer outside the dining hall. Scribe read the date, the venue and the small print at the bottom.'),
    h('The details'),
    p('Saturday, January 16 at 8 PM in Sanders Theatre. Doors open at 7:30. Student tickets are ten dollars with an ID; general admission is twenty-five.'),
    h('The program'),
    p('Sibelius, Symphony No. 2, and the Tchaikovsky Violin Concerto.'),
  ],
  todos: [todo('Buy a student ticket'), todo('Bring your student ID')],
  remind: { title: 'Winter concert tomorrow, 8 PM', due_date: '2027-01-15', due_time: '18:00' },
  event: {
    title: 'Winter concert',
    organizer: 'University Symphony',
    starts_at: '2027-01-16T20:00:00',
    ends_at: null,
    timezone: 'America/New_York',
    venue: 'Sanders Theatre',
    address: '45 Quincy St, Cambridge',
    lat: 42.3759,
    lng: -71.1149,
    url: null,
    details: [
      { label: 'Price', value: 'Students $10 · General $25' },
      { label: 'Doors open', value: '7:30 PM' },
      { label: 'What to bring', value: 'Your student ID' },
      { label: 'Program', value: 'Sibelius, Tchaikovsky' },
    ],
  },
  city: 'Cambridge',
  places: [['Sanders Theatre', 'Cambridge', 'Winter concert, Jan 16 at 8 PM.', '45 Quincy St, Cambridge', 42.3759, -71.1149]],
});
sv('grocery', 'fun', 'screenshot', 'Dec 18', 'Hot pot night: the shopping list', 'Eight things, sorted the way the store is laid out.', {
  img: 'grocery',
  standIn: 'fixtures/m1/groceries.png',
  source: 'From a screenshot of a note, saved Dec 18',
  name: 'Screenshot Dec 18.png',
  view: 'list',
  blocks: [
    p('You wrote this list in a hurry and screenshotted it instead of sharing it. Scribe kept the eight items and regrouped them so you walk the store once: produce, then the butcher, then the dry aisle.'),
    h('Produce'),
    p('Napa cabbage, enoki mushrooms and scallions. One head of cabbage feeds four. You are hosting six, so take two.'),
    h('Butcher and tofu'),
    p('A pound of thin-sliced ribeye and a block of firm tofu. Ask for the shabu-shabu cut if the pre-sliced tray is gone.'),
    q('Two broths, one pot. The spicy side always runs out first.', 'From “Hot pot broth, two ways,” saved Dec 16'),
    h('Dry aisle'),
    p('Udon, sesame dipping sauce and chili crisp. The broth reel you saved on Dec 16 uses the same chili crisp, so one jar covers both.'),
  ],
  todos: [
    todo('Thin-sliced ribeye, 1 lb', 'Shabu-shabu cut if the tray is gone', null, 'Buy thin-sliced ribeye'),
    todo('Napa cabbage', 'Two heads for six people', null, 'Buy napa cabbage'),
    todo('Enoki mushrooms', null, null, 'Buy enoki mushrooms'),
    todo('Firm tofu', null, null, 'Buy firm tofu'),
    todo('Udon noodles', null, null, 'Buy udon noodles'),
    todo('Scallions', null, null, 'Buy scallions'),
    todo('Sesame dipping sauce', null, null, 'Buy sesame dipping sauce'),
    todo('Chili crisp', 'Same jar as the broth reel', 'https://instagram.com/reel/C8broth', 'Buy chili crisp'),
  ],
  remind: { title: 'Buy hot pot groceries', due_date: inDays(0), due_time: '18:00' },
});
sv('broth', 'fun', 'reel', 'Dec 16', 'Hot pot broth, two ways', 'A mild base and a spicy one, from the same stock.', { img: 'ramen', source: 'From a reel by @simmer.club, saved Dec 16', link: 'instagram.com/reel/C8broth' });
sv('sunset', 'fun', 'photo', 'Dec 14', 'Sunset from the footbridge', 'A photo, kept as it is.', {
  img: 'sunset',
  source: 'From your camera, saved Dec 14',
  name: 'IMG_2317.heic',
  view: 'media_only',
  city: 'Cambridge',
  places: [['Weeks Footbridge', 'Cambridge, on the Charles', 'Where you took the sunset photo.', null, 42.3688, -71.1164]],
});
sv('films', 'fun', 'screenshot', 'Dec 13', 'Films Ana recommended', 'Seven titles from a text thread, in the order she ranked them.', {
  source: 'From a screenshot of a message thread, saved Dec 13',
  view: 'list',
  blocks: [
    p('Ana sent these in one long message after you asked what to watch over the break. Scribe pulled the seven titles out of the thread and kept the order she ranked them in.'),
    q('Start with the first two. If you hate them we can’t be friends.', 'Ana, in the thread'),
  ],
  todos: [
    todo('Perfect Days', '2023 · “Quiet. Watch it before Tokyo.”', 'https://www.justwatch.com/us/movie/perfect-days'),
    todo('Past Lives', '2023 · “You will text me after.”', 'https://www.justwatch.com/us/movie/past-lives'),
    todo('Tampopo', '1985 · “The ramen one.”'),
    todo('Shoplifters', '2018 · “Bring tissues.”', 'https://www.justwatch.com/us/movie/shoplifters'),
    todo('Columbus', '2017 · “For the architecture.”'),
    todo('Paterson', '2016 · “A week in a bus driver’s life.”'),
    todo('After Yang', '2021 · “Gentle sci-fi.”', 'https://www.justwatch.com/us/movie/after-yang'),
  ],
  remind: { title: 'Pick a film from Ana’s list', due_date: coming(5), due_time: '20:00' },
});
sv('salmon', 'fun', 'reel', 'Dec 10', FAKE_SALMON.title, FAKE_SALMON.dek, {
  img: 'salmon',
  source: 'From a reel by @weeknight.pan, saved Dec 10',
  link: 'instagram.com/reel/C8salmon',
  view: 'follow_along',
  platform: 'instagram',
  author: '@weeknight.pan',
  secs: FAKE_SALMON.duration,
  blocks: [...FAKE_SALMON.blocks.map(([type, text]) => ({ type, text })), q(...FAKE_SALMON.quote)],
  marks: FAKE_SALMON.steps.filter(([, , , timed]) => timed > 0).map(([clock, name]) => ({ time: seconds(clock), label: name })),
  // The recipe as the pipeline keeps it (PRD 7.3): ingredients to tick, then one step a screen.
  follow: {
    kind: 'recipe',
    total_minutes: FAKE_SALMON.minutes,
    serves: FAKE_SALMON.serves,
    ingredients: FAKE_SALMON.ingredients.map((text) => ({ text, done: false })),
    sections: FAKE_SALMON.sections.map(([title, at]) => ({
      title,
      steps: at.map((index) => {
        const [clock, name, detail, timed] = FAKE_SALMON.steps[index];
        return { name, detail, sets: null, reps: null, rest_seconds: null, duration_seconds: timed || null, t_seconds: seconds(clock) };
      }),
    })),
  },
  todos: FAKE_SALMON.shopping.map((text) => todo(text)),
});
sv('games', 'fun', 'chat', 'Dec 5', 'Board games that work for six', 'A shortlist from an AI chat.', { img: 'chat' });
sv('trivia', 'fun', 'recording', 'Nov 22', 'Trivia night, round by round', 'A 48-minute recording, summarized.', { img: 'wave', minutes: 48 });

// Sports
sv('workout', 'sports', 'reel', 'Dec 9', 'A 25-minute push day with two dumbbells', 'Five movements, with sets, reps and cues.', {
  img: 'workout',
  source: 'From a reel by @pushday.notes, saved Dec 9',
  link: 'instagram.com/reel/C7pushday',
  view: 'follow_along',
  platform: 'instagram',
  author: '@pushday.notes',
  secs: FAKE_PUSH_DAY.duration,
  // The routine as the pipeline keeps it (PRD 7.3): one movement a screen, with its sets and its rest.
  follow: {
    kind: 'workout',
    total_minutes: FAKE_PUSH_DAY.minutes,
    serves: null,
    ingredients: [],
    sections: FAKE_PUSH_DAY.sections.map(([title, at]) => ({
      title,
      steps: at.map((index) => {
        const [clock, name, sets, reps, detail] = FAKE_PUSH_DAY.moves[index];
        return { name, detail, sets, reps, rest_seconds: FAKE_PUSH_DAY.rest, duration_seconds: null, t_seconds: seconds(clock) };
      }),
    })),
  },
  blocks: [
    p('The reel shows each movement for about four seconds. Here it is as a routine you can follow without scrubbing back. Rest sixty seconds between sets; the whole thing runs about twenty-five minutes.'),
    h('The routine'),
    ex('Incline dumbbell press', '4 × 8', 'Elbows at 45 degrees. Pause for a second at the bottom.', '0:05'),
    ex('Seated overhead press', '3 × 10', 'Ribs down. Stop just short of lockout.', '0:12'),
    ex('Lateral raise', '3 × 15', 'Lead with the elbows, pinkies slightly up.', '0:19'),
    ex('Push-up', '3 × max', 'Leave two reps in the tank on the first set.', '0:26'),
    ex('Overhead triceps extension', '3 × 12', 'Keep the elbows pointed at the ceiling.', '0:33'),
    q('If the last two reps look like the first two, go heavier next week.', 'Voiceover at 0:38'),
  ],
  marks: marks(['0:05', 'Incline press'], ['0:12', 'Overhead press'], ['0:19', 'Lateral raise'], ['0:26', 'Push-up'], ['0:33', 'Triceps']),
  todos: [todo('Incline dumbbell press, 4 × 8'), todo('Seated overhead press, 3 × 10'), todo('Lateral raise, 3 × 15'), todo('Push-up, 3 × max'), todo('Overhead triceps extension, 3 × 12')],
  remind: { title: 'Push day with two dumbbells', due_date: inDays(1), due_time: '07:00' },
});
sv('hoop', 'sports', 'video', 'Dec 4', 'Fix a flat jump shot in three cues', 'Feet, elbow, follow-through.', { img: 'hoop', source: 'From a YouTube video, saved Dec 4', link: 'youtube.com/watch?v=jumpsh0t' });
sv('halftime', 'sports', 'recording', 'Nov 18', 'Coach’s halftime notes', 'What to change on defense, in his words.', {
  img: 'wave',
  minutes: 12,
  view: 'transcript',
  // Older than seven days: the audio is gone and the transcript stays.
  audio: 'gone',
  transcript: {
    summary: ['Coach spends most of halftime on the weak side of the defense.', 'He asks for three changes in the second half.'],
    key_points: ['Front the post on the weak side.', 'Switch every screen above the arc.', 'Push the ball after every rebound.'],
    chapters: [
      ['0:00', 'What went wrong', 'Eighteen points in the paint.'],
      ['4:10', 'Three changes', 'Post, screens, pace.'],
      ['9:30', 'Who starts the half', 'Same five.'],
    ],
    lines: [
      ['0:00', 'Sit down, get some water. We gave up eighteen in the paint and most of it came from one side.'],
      ['1:20', 'Every time the ball swings, the weak side is a step late.'],
      ['4:10', 'So three things. One, front the post on the weak side. Do not let him catch it.'],
      ['5:35', 'Two, anything above the arc, we switch. No more fighting over the top.'],
      ['7:00', 'Three, when we get a rebound, we run. They are tired. Make them guard ninety feet.'],
      ['9:30', 'Same five to start the half. Let’s go.'],
    ],
  },
});
sv('mobility', 'sports', 'chat', 'Nov 11', 'A four-week mobility plan', 'Ten minutes a day, built in an AI chat.', { img: 'chat' });

// School
sv('lecrec', 'school', 'recording', 'Today', 'Lecture 15: Reserve design', 'Two hours and ten minutes, with chapters and the notes you typed.', {
  img: 'wave',
  source: 'Recorded in Scribe today',
  minutes: 130,
  view: 'transcript',
  // The audio is kept for seven days, so it plays; every minute of it is the same sample clip.
  audio: 'kept',
  notes: [
    ['41:02', 'Large or small will be on the exam. Compare with slide 31.'],
    ['1:53:10', 'Final is Dec 28, closed book. Bring a calculator for the species–area problem.'],
  ],
  transcript: {
    summary: [
      'The lecture applies island biogeography to nature reserves: a reserve is an island in a sea of farmland.',
      'The middle hour covers the debate over one large reserve against several small ones, and when each wins.',
      'It ends with edge effects, corridors, a forest fragment case study and the details of the final exam.',
    ],
    key_points: ['One large reserve protects interior species; several small ones spread risk.', 'The answer depends on how nested the species lists are.', 'Small fragments are mostly edge.', 'The final is Dec 28, closed book.'],
    chapters: [
      ['0:00', 'Recap of Lecture 14', 'The two curves and the equilibrium.'],
      ['12:40', 'Reserves as islands', 'What carries over and what does not.'],
      ['38:15', 'One large or several small', 'The debate, and how nestedness settles it.'],
      ['1:04:30', 'Edges and corridors', 'Why shape matters as much as size.'],
      ['1:31:00', 'Case study: forest fragments', 'Forty years of counts from one experiment.'],
      ['1:52:20', 'The final', 'Date, format and what to review.'],
    ],
    lines: [
      ['0:00', 'All right, let’s get started. Last time we ended on the equilibrium diagram, so I’ll put it back up.'],
      ['0:45', 'Immigration falls as the island fills. Extinction rises. Where they cross is the number of species the island holds.'],
      ['12:40', 'Now, why does any of this matter if you don’t work on islands? Because a reserve is an island.'],
      ['13:20', 'Draw a line around a forest, clear everything outside it, and you have made an island in a sea of farmland.'],
      ['38:15', 'Which brings us to the question people argued about for twenty years. One large reserve, or several small ones of the same total area?'],
      ['39:30', 'The species–area curve says one large. A single big patch keeps the species that need the interior.'],
      ['41:40', 'But several small reserves spread the risk. One fire or one disease cannot take all of them.'],
      ['44:10', 'The answer depends on nestedness. If the small patches all hold the same common species, they add nothing.'],
      ['1:04:30', 'Let’s talk about edges. The outer hundred meters of a fragment is hotter, drier and windier than the middle.'],
      ['1:06:15', 'So a long thin reserve can be all edge. Shape matters as much as size.'],
      ['1:12:50', 'Corridors are the popular fix. Connect two patches with a strip of habitat and immigration goes up.'],
      ['1:31:00', 'Here is the best evidence we have. Forest fragments of one, ten and a hundred hectares, counted for forty years.'],
      ['1:33:40', 'The one-hectare fragments lost half their understory birds within fifteen years.'],
      ['1:52:20', 'Before you go, the final. It is on December 28, closed book, two hours.'],
      ['1:54:00', 'There will be one calculation with the species–area equation and one diagram to draw from memory.'],
      ['2:08:30', 'That’s all for today. Good luck with the reading.'],
    ],
  },
});
// The fixture's sixty slides (the design's forty-two and eighteen more in the same voice), so the
// seeded deck is the same one a captured PDF becomes.
sv('bio', 'school', 'document', 'Dec 19', FAKE_LECTURE.title, FAKE_LECTURE.dek, {
  img: 'deck',
  source: 'From lecture slides in Files, saved Dec 19',
  name: 'Lecture 14 - Island biogeography.pdf',
  view: 'deck',
  deck: true,
  kicker: FAKE_LECTURE.kicker,
  blocks: FAKE_LECTURE.blocks.map(([type, text, attribution]) => (type === 'q' ? q(text, attribution) : { type, text })),
  todos: FAKE_LECTURE.actionables.map((text) => todo(text)),
});
sv('slides', 'school', 'document', 'Dec 17', 'Lecture 14: dynamic programming, the short version', 'Forty slides, reduced to the four ideas that matter.', { img: 'slides', source: 'From lecture slides in Files, saved Dec 17', name: 'Lecture 14 slides.pdf', pdf: true });
sv('section', 'school', 'recording', 'Dec 15', 'Section recap: greedy or DP?', 'A 48-minute recording, as notes.', { img: 'wave', minutes: 48 });
sv('margin', 'school', 'screenshot', 'Dec 11', 'Your margin notes on problem set 9', 'A photo of a handwritten page, typed up.', { img: 'hand', name: 'IMG_2291.jpg' });
sv('reading', 'school', 'document', 'Dec 7', 'Thursday’s reading, in ten minutes', 'The argument, the evidence and the weak spot.', { name: 'thursday-reading.pdf' });
sv('finals', 'school', 'chat', 'Dec 2', 'A study plan for finals week', 'Built in an AI chat around your exam dates.');

// Career
sv('pm', 'career', 'document', 'Dec 3', 'Your PM interview guide, in one place', 'A doc, class notes and one handwritten page, merged.', {
  img: 'pmdoc',
  source: 'From 3 sources, saved Nov 20 to Dec 3',
  // Written from these three, oldest first. Each is a page under "Original" (PRD 10.4).
  guide: ['pmdoc', 'pmnotes', 'pmpage'],
  blocks: [
    p('You have been collecting interview advice in three places since November. They overlap more than they disagree. This is the combined version, organized by the three kinds of question you will actually be asked.'),
    h('Product sense'),
    p('Start with who the user is and what they are trying to get done before you name a single feature. Your class notes put it as four boxes: users, problems, solutions, metrics. Fill them in that order, and say out loud when you move to the next one.'),
    q('Clarify, then narrow. Nobody fails a product question for asking who it is for.', 'From your class notes, week 9'),
    h('Execution'),
    p('Pick one north-star metric and two guardrails. When a number drops, split it before you explain it: by platform, by cohort, by step in the funnel. Your handwritten page has that order circled in red.'),
    { type: 'img', picture: 'hand', caption: 'Your handwritten page from Nov 20. The circled line is the metric tree.' },
    h('Behavioral'),
    p('Prepare five stories and reuse them. Each one needs a decision you made, what it cost and what you would change. Keep them under two minutes.'),
  ],
  todos: [todo('Draft five behavioral stories'), todo('Practice one product-sense question out loud'), todo('Build a metric tree for an app you use'), todo('Book a mock interview')],
  remind: { title: 'Work through the PM guide', due_date: inDays(1), due_time: '10:00' },
});
// What the guide was made from. They are kept, and listed in Files, but not in the Area.
sv('pmdoc', 'career', 'document', 'Nov 20', 'PM Interview Guide', 'A shared doc of frameworks and sample answers.', { img: 'pmdoc', name: 'PM Interview Guide.docx', hidden: true });
sv('pmnotes', 'career', 'document', 'Nov 27', 'Class notes, week 9', 'Product sense in four boxes: users, problems, solutions, metrics.', { img: 'pdf', name: 'class-notes-week-9.pdf', pdf: true, hidden: true });
sv('pmpage', 'career', 'photo', 'Dec 3', 'Handwritten page', 'The metric tree, with the order to split it in circled in red.', { img: 'hand', name: 'IMG_2188.jpg', hidden: true });
sv('stories', 'career', 'chat', 'Nov 24', 'Five stories for behavioral rounds', 'Drafted in an AI chat, tightened here.');
sv('mock', 'career', 'screenshot', 'Nov 20', 'Mock interview feedback, by hand', 'One page of notes, typed and sorted.', { img: 'hand', name: 'IMG_2104.jpg' });
sv('coffee', 'career', 'recording', 'Nov 14', 'Coffee chat: what the job is really like', 'A 30-minute conversation, summarized.', { img: 'wave', minutes: 30 });
sv('resume', 'career', 'document', 'Nov 9', 'Resume, December version', 'One page. What changed since October.', { name: 'Resume December.pdf' });

// Building
sv('harness', 'building', 'video', 'Dec 15', 'What an agent harness actually does', 'A 14-minute talk, as timestamped notes.', {
  img: 'harness',
  source: 'From a YouTube video, saved Dec 15, with an AI chat from Dec 16',
  link: 'youtube.com/watch?v=h4rness',
  secs: 848,
  view: 'transcript',
  platform: 'youtube',
  author: 'Agent Lab',
  transcript: {
    summary: [
      'The talk argues that most of an agent’s behavior comes from the loop around the model, not the model itself.',
      'It walks through four parts of that loop: tools, permissions, context management and evals.',
      'It closes on the claim that you cannot tune a harness by feel, only against a fixed set of tasks.',
    ],
    key_points: ['The harness decides what the model sees, calls and remembers.', 'Permissions are described in the prompt and enforced in code.', 'Run the same eval tasks on every change.'],
    chapters: [
      ['0:42', 'The loop', 'Propose, run, read the result, repeat.'],
      ['2:14', 'Tools and permissions', 'Which calls run freely and which wait for a person.'],
      ['5:30', 'Context management', 'Summarize or file away old steps.'],
      ['9:05', 'Evals', 'A fixed task set, run on every change.'],
      ['12:20', 'Questions', 'Three from the audience.'],
    ],
    lines: [
      ['0:00', 'Thanks for coming. I want to talk about the part of an agent that nobody demos.'],
      ['0:18', 'When people say the agent did something clever, they usually mean the model. I think that’s about a third of the story.'],
      ['0:42', 'Here is the loop. The model proposes an action. The harness runs it. The result goes back in. That’s it.'],
      ['1:10', 'Everything else you have heard of, memory, planning, sub-agents, is a variation on that loop.'],
      ['2:14', 'So, tools. A tool is described to the model as text. A name, what it does, what it takes.'],
      ['2:40', 'The harness decides which calls run without asking and which wait for a person. That list is your permission model.'],
      ['3:02', 'The model is the engine. The harness is the rest of the car.'],
      ['3:30', 'If you only tell the model the rules, you have a suggestion. If the harness enforces them, you have a rule.'],
      ['5:30', 'Context management. Long tasks overflow the window, so something has to go.'],
      ['6:05', 'A good harness summarizes older steps, drops tool output it no longer needs and files the rest where the model can look it up.'],
      ['9:05', 'Evals. You cannot tune any of this by feel.'],
      ['9:40', 'Keep a fixed set of tasks. Twenty is enough to start. Run them again on every change to the harness.'],
      ['11:15', 'A change that fixes one task will quietly break three others. You only see it if you run all of them.'],
      ['12:20', 'Let’s take a few questions.'],
    ],
  },
  blocks: [
    p('The talk argues that most of an agent’s behavior comes from the loop around the model: what it is allowed to see, call and remember. These notes follow the video’s order. Tap a timestamp to jump there.'),
    ts('0:42', 'The loop', 'The model proposes an action, the harness runs it, the result goes back in. Everything else is a variation on this.'),
    ts('2:14', 'Tools and permissions', 'Tools are described to the model as text. The harness decides which calls run without asking and which wait for a person.'),
    q('The model is the engine. The harness is the rest of the car.', 'At 3:02'),
    ts('5:30', 'Context management', 'Long tasks overflow the window. The harness summarizes, drops or files away older steps so the model keeps the thread.'),
    ts('9:05', 'Evals', 'You cannot tune a harness by feel. Keep a fixed set of tasks and run them again on every change.'),
    h('From your AI chat'),
    p('The next day you asked whether permissions belong in the prompt or in the harness. The answer you settled on: describe them in the prompt, enforce them in the harness.'),
  ],
  marks: marks(['0:42', 'The loop'], ['2:14', 'Tools'], ['5:30', 'Context'], ['9:05', 'Evals']),
  todos: [todo('Sketch the loop for your own agent'), todo('List the tools that need approval'), todo('Write ten eval tasks')],
  remind: { title: 'Harness follow-ups', due_date: inDays(1), due_time: '20:00' },
});
sv('hchat', 'building', 'chat', 'Dec 16', 'Permissions: prompt or harness?', 'The AI chat you had after the talk.', {
  img: 'chat',
  view: 'thread',
  blocks: [
    p('The day after the talk you asked where an agent’s permissions should live. The chat went back and forth three times and ended with a short policy you can paste into a project.'),
    h('What you settled on'),
    p('Describe the rules in the prompt so the model plans around them. Enforce them in the harness so a wrong plan still cannot do damage.'),
  ],
  todos: [todo('Paste the three-tier policy into the side project'), todo('Try the dry run before the next demo')],
  thread: {
    assistant_name: 'Claude',
    takeaways: [
      'Describe permissions in the prompt, enforce them in the harness.',
      'Three tiers: read freely, log writes, ask before anything leaves the machine.',
      'An approval should last for the task, not the whole session.',
      'Try the policy with a dry run before turning it on.',
    ],
    turns: [
      { role: 'user', text: 'I watched a talk on agent harnesses yesterday. Should tool permissions live in the system prompt or in the harness code?' },
      {
        role: 'assistant',
        text: 'Both, and they do different jobs. The prompt is where you describe the rules, so the model can plan around them and tell the user what it is about to do. The harness is where you enforce them, so a mistaken or manipulated plan still cannot run a call it should not. If you only write the rules in the prompt you have a suggestion, not a control. If you only enforce them in code, the model keeps walking into walls it cannot see and wastes turns finding out what is allowed.',
      },
      { role: 'user', text: 'What would a simple version look like for a side project?' },
      {
        role: 'assistant',
        text: 'Start with three tiers and put every tool in exactly one of them.\n\n```\nallow:  read_file, list_dir, search\nlog:    write_file, run_tests\nask:    git_push, http_post, delete\n```\n\nCalls in the first tier run silently. The second tier runs but is written to a log you can review. The third stops and waits for you. Keep an approval for the length of the task, so you are not asked about the same push five times.',
      },
      { role: 'user', text: 'How do I test it without breaking anything?' },
      {
        role: 'assistant',
        text: 'Run the agent once with the policy loaded but nothing allowed to execute, and read what it would have done.\n\n```\nagent run --policy policy.yaml --dry-run\n```\n\nIf the log shows a call in the wrong tier, move it and run again.',
      },
    ],
  },
});
// The talk Scribe offers to link the same chat to ("Suggestion · link"). Dated so it is not the newest save.
sv('evals', 'building', 'video', 'Dec 19', 'Evals that catch regressions', 'A conference talk on small, fixed test sets.', {
  img: 'evals',
  source: 'From a YouTube video, saved Dec 19',
  link: 'youtube.com/watch?v=ev4ls',
  secs: 1112,
  platform: 'youtube',
  author: 'Agent Lab',
  blocks: [
    p('Scribe watched the talk and pulled the three ideas the speaker keeps returning to. Tap a timestamp to jump to it.'),
    ts('1:20', 'Start with twenty tasks', 'Small enough to read every result by hand.'),
    ts('6:45', 'Grade outcomes, not steps', 'Check the final state of the repo, not the path the agent took to get there.'),
    ts('11:10', 'Run it on every change', 'A harness tweak can fix one task and break three.'),
  ],
  marks: marks(['1:20', 'Twenty tasks'], ['6:45', 'Grading'], ['11:10', 'Every change']),
  todos: [todo('Write twenty eval tasks'), todo('Grade final state, not steps')],
});
sv('deck', 'building', 'document', 'Dec 9', 'Five slides from a pitch deck that worked', 'What each slide does, and why it sits where it does.', { img: 'slides', name: 'pitch-deck.pdf' });
sv('pricing', 'building', 'document', 'Dec 2', 'Pricing page notes', 'Three tiers, and the one line that sells each.', { name: 'pricing-notes.pdf' });
sv('interview', 'building', 'recording', 'Nov 28', 'User interview 7', 'Where the onboarding lost her.', { img: 'wave', minutes: 41 });

// ---------------------------------------------------------------- what Ask reads

/**
 * One line on what a save is about, in the words a person would ask with. The pipeline writes a
 * line like this for every save from M5 on. Here it lets the stand-in search, which ranks by
 * shared words, find the saves behind the design's questions.
 */
const ABOUT = {
  tokyo1: 'Where to eat in Tokyo: eat in Tokyo on two train lines.',
  tokyo2: 'How to eat tsukemen in Tokyo: a noodle shop lesson for the January trip.',
  tokyo3: 'Where to eat late at night in Tokyo: grilled skewers, small rooms, last trains.',
  tokyo4: 'Where to eat breakfast in Tokyo: kissaten with egg sandwiches, jazz records and seats near the bookshops.',
  rail: 'Is a rail pass worth it? What each rail pass costs for Tokyo and beyond, by the number of days.',
  grocery: 'The grocery list: what to buy for hot pot night.',
  harness: 'A YouTube video about the agent harness.',
  hchat: 'An AI chat about the agent harness talk.',
  workout: 'A push day workout to follow.',
  stories: 'For a PM interview.',
  mock: 'From a mock PM interview.',
};

const FACTS = [
  ['japan', '🗾', 'Planning a trip to Japan in January'],
  ['neighborhood', '📍', 'Wants places grouped by neighborhood'],
  ['interviewing', '💼', 'Interviewing for product roles'],
  ['lifts', '🏋️', 'Lifts in the evening, push/pull/legs'],
  ['hosting', '🍲', 'Hosting lists go under Fun'],
];
// Each goal with the saves and reminders the design lists under it ("Goal view"). The guide's three
// sources helped the same goal before they were combined.
const GOALS = [
  ['role', '🎯', 'Land a product role by spring', ['pm', 'pmdoc', 'pmnotes', 'pmpage', 'stories', 'mock', 'coffee', 'resume'], ['r2', 'r9']],
  ['tokyo', '🍜', 'Eat well in Tokyo without the lines', ['tokyo1', 'tokyo2', 'tokyo3', 'tokyo4', 'rail', 'ryokan'], ['r6', 'r7']],
  ['push', '💪', 'Push day twice a week', ['workout', 'mobility', 'hoop'], ['r3']],
  ['ship', '🚀', 'Ship the agent side project', ['harness', 'hchat', 'deck', 'pricing', 'interview'], ['r4']],
];
const goalOfReminder = (key) => GOALS.find(([, , , , reminders]) => reminders.includes(key))?.[0];
// Offers and what was done with them: the same chat is linked to one talk and offered for another.
const LINKS = [
  ['harness', 'hchat', 'accepted', 'You asked about tool permissions the day after'],
  ['evals', 'hchat', 'proposed', 'It is about the same talk series'],
];

const TYPE_LABELS = { reel: 'Reel', video: 'Video', screenshot: 'Screenshot', photo: 'Photo', document: 'Document', chat: 'Chat', recording: 'Recording', note: 'Note', article: 'Article' };
const PASSAGE_CHARS = 1600;
const vector = (text) => {
  const values = fakeEmbedding(text, 1536);
  return values.some((value) => value !== 0) ? `[${values.join(',')}]` : null;
};

/** The passages search reads: what the save is about first, then its text, with a moment in the video where there is one. */
function passages(save, blocks) {
  const out = [{ content: [`${save.title}.`, save.dek, ABOUT[save.key]].filter(Boolean).join(' '), t_start_seconds: null }];
  let open = '';
  const flush = () => {
    if (open.trim()) out.push({ content: open.trim(), t_start_seconds: null });
    open = '';
  };
  const lines = save.thread ? save.thread.turns.map((turn) => turn.text) : blocks.map((block) => [block.name, block.neighborhood, block.title, block.sets, block.cue, block.text, block.caption].filter(Boolean).join('. '));
  for (const [index, line] of lines.entries()) {
    const block = save.thread ? null : blocks[index];
    if (block?.type === 'ts') {
      flush();
      out.push({ content: line, t_start_seconds: seconds(block.at) });
      continue;
    }
    for (let start = 0; start < line.length; start += PASSAGE_CHARS) {
      const piece = line.slice(start, start + PASSAGE_CHARS);
      if (open.length + piece.length > PASSAGE_CHARS) flush();
      open += `${piece}\n\n`;
    }
  }
  flush();
  return out;
}

// ---------------------------------------------------------------- writing it

const listed = await (await fetch(`${url}/auth/v1/admin/users?per_page=200`, { headers })).json();
const userId = (listed.users ?? []).find((user) => user.email === demo.email)?.id;
if (!userId) throw new Error(`${demo.email} does not exist yet. Run scripts/seed-local-users.mjs first.`);

for (const table of ['conversations', 'items', 'reminders', 'areas', 'goals', 'memory_facts']) await rest('DELETE', `${table}?user_id=eq.${userId}`);
// Dates below are this machine's midday, so the account lives in this machine's time zone.
// The switches on Profile go back to how a new account has them (flow 48 turns them off and on).
await rest('PATCH', `profiles?id=eq.${userId}`, { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', settings: { alerts_on: true, suggestions_on: true, increased_contrast: false } });

const areaId = (key) => uuid(`area:${key}`);
const itemId = (key) => uuid(`item:${key}`);

const areaRows = [];
for (const [sort, area] of AREAS.entries()) {
  const id = areaId(area.key);
  const cover = `${userId}/${id}/${uuid(`cover:${area.key}`)}.jpg`;
  await upload('covers', cover, design(area.key) ?? file(`fixtures/m2/covers/${STAND_IN_COVERS[area.key]}.jpg`), 'image/jpeg');
  areaRows.push({ id, user_id: userId, name: area.name, emoji: area.emoji, sort, created_by: 'user', cover_style: area.style, cover_path: cover, cover_status: 'ready', cover_focus: area.focus });
}
await rest('POST', 'areas', areaRows);

const items = [];
const links = [];
const actionables = [];
const reminders = [];
const places = [];
const chunks = [];
const segments = [];
const notes = [];

for (const save of SAVES) {
  const id = itemId(save.key);
  const folder = `${userId}/${id}`;
  const image = save.type === 'screenshot' || save.type === 'photo';
  const dated = save.day === 'Today' ? 'today' : save.day;
  let original_path = null;
  let original_mime = null;
  let thumb_path = null;
  let hero = null;

  if (save.img) {
    const bytes = design(save.img) ?? (save.standIn ? file(save.standIn) : picture(save.img));
    const type = !design(save.img) && save.standIn?.endsWith('.png') ? 'image/png' : 'image/jpeg';
    thumb_path = `${folder}/thumb.jpg`;
    await upload('derived', thumb_path, bytes, type);
    // The picture that leads the article. For a screenshot or photo it is the saved file itself.
    hero = `${folder}/${image ? 'original' : 'lead'}.jpg`;
    await upload('originals', hero, bytes, type);
    if (image) [original_path, original_mime] = [hero, 'image/jpeg'];
  }
  if (save.pdf || save.deck) {
    [original_path, original_mime] = [`${folder}/original.pdf`, 'application/pdf'];
    await upload('originals', original_path, save.deck ? file(DECK_FIXTURE) : PDF, 'application/pdf');
  }
  // A deck's pages: the picture and the small one for the strip, where the worker puts them, and
  // the note the stand-in model writes for each slide. The first slide is the save's thumbnail.
  let deck = null;
  if (save.deck) {
    const drawn = await deckPages();
    const pages = [];
    await Promise.all(
      drawn.map(async (page) => {
        const paths = pagePaths(userId, id, page.n);
        await upload('derived', paths.image, page.image, 'image/jpeg');
        await upload('derived', paths.thumb, page.thumb, 'image/jpeg');
      }),
    );
    for (const page of drawn) {
      const [title, notes, , term] = FAKE_LECTURE.slides[page.n - 1];
      const paths = pagePaths(userId, id, page.n);
      pages.push({ n: page.n, image_path: paths.image, thumb_path: paths.thumb, title, notes, terms: term ? [term] : [], width: page.width, height: page.height });
    }
    deck = { page_count: pages.length, key_points: FAKE_LECTURE.points, pages };
    if (!design(save.img)) await upload('derived', thumb_path, drawn[0].image, 'image/jpeg');
  }

  const blocks = [];
  for (const block of save.blocks ?? [p(save.dek)]) {
    if (block.type !== 'img') {
      blocks.push(block);
      continue;
    }
    const path = `${folder}/inline-${blocks.length}.jpg`;
    await upload('derived', path, picture(block.picture), 'image/jpeg');
    blocks.push({ type: 'img', path, caption: block.caption });
  }

  const source_line = save.source ?? `From ${TYPE_WORDS[save.type]}, saved ${dated}`;
  const view = save.view ?? 'article';
  const chatLink = save.type === 'chat' ? `https://claude.ai/share/${save.key}` : null;
  items.push({
    id,
    user_id: userId,
    type: save.type,
    status: 'ready',
    view,
    view_data:
      save.thread ??
      save.event ??
      save.follow ??
      deck ??
      (save.transcript
        ? { summary: save.transcript.summary, key_points: save.transcript.key_points, chapters: save.transcript.chapters.map(([clock, title, summary]) => ({ t_start: seconds(clock), title, summary })) }
        : null),
    article:
      view === 'media_only'
        ? null
        : { kicker: save.kicker ?? null, headline: save.title, dek: save.dek, source_line, hero: hero ? { path: hero, caption: null, focus: null } : null, blocks, marks: save.marks ?? [], pages: [] },
    title: save.title,
    dek: save.dek,
    source_url: save.link ? `https://${save.link}` : chatLink,
    source_line,
    original_path,
    original_name: save.name ?? save.link ?? null,
    original_mime,
    thumb_path,
    raw_text: save.transcript && save.type === 'recording'
      ? recordingRawText(save.transcript.lines.map(([clock, text]) => ({ t: seconds(clock), text })))
      : save.transcript
      ? // The way the pipeline keeps a video: what it is, then what is said, line by line with times.
        linkRawText({ title: save.title, author: save.author ?? null, description: null, text: null, segments: save.transcript.lines.map(([clock, text]) => ({ t: seconds(clock), text })), basis: 'transcript' })
      : save.thread
      ? save.thread.turns.map((turn) => `${turn.role === 'user' ? 'You' : save.thread.assistant_name}: ${turn.text}`).join('\n\n')
      : view === 'media_only'
        ? null
        : [save.title, save.dek, ...blocks.map((block) => [block.name, block.title, block.text].filter(Boolean).join('. '))].filter(Boolean).join('\n\n'),
    context_note: save.note ?? null,
    duration_seconds: save.secs ?? (save.minutes ? save.minutes * 60 : null),
    // As the capture function writes it: every link carries the site it is from.
    source_platform: save.platform ?? parseLink(save.link ? `https://${save.link}` : (chatLink ?? ''))?.platform ?? null,
    source_author: save.author ?? null,
    captured_at: at(save.day),
    hidden_in_areas: save.hidden === true,
    // Audio is kept until its owner says otherwise (M10): only audio that is gone has a day.
    audio_delete_after: save.audio === 'gone' ? keptUntil(at(save.day)) : null,
    audio_deleted_at: save.audio === 'gone' ? keptUntil(at(save.day)) : null,
  });
  if (save.audio) {
    // A recording is kept minute by minute, as the recorder cuts it. All the minutes share one file here.
    const length = save.minutes * 60;
    const stored = save.audio === 'kept' ? audioPath(userId, id, 0) : null;
    if (stored) await upload(BUCKET_AUDIO, stored, MINUTE, SEGMENT_MIME);
    for (let ord = 0; ord * SEGMENT_SECONDS < length; ord++) {
      const [from, to] = [ord * SEGMENT_SECONDS, Math.min(length, (ord + 1) * SEGMENT_SECONDS)];
      const said = save.transcript.lines.filter(([clock]) => seconds(clock) >= from && seconds(clock) < to).map(([, text]) => text);
      segments.push({ item_id: id, user_id: userId, ord, t_start_seconds: from, t_end_seconds: to, audio_path: stored, status: 'done', text: said.join(' ') });
    }
    for (const [ord, [clock, text]] of (save.notes ?? []).entries()) notes.push({ id: uuid(`note:${save.key}:${ord}`), item_id: id, user_id: userId, t_seconds: seconds(clock), text });
  }
  links.push({ item_id: id, area_id: areaId(save.area), user_id: userId, assigned_by: 'ai' });
  if (view !== 'media_only') {
    for (const [ord, passage] of passages(save, blocks).entries()) chunks.push({ item_id: id, user_id: userId, ord, ...passage, embedding: vector(passage.content) });
  }
  for (const [ord, entry] of (save.todos ?? []).entries()) actionables.push({ id: uuid(`todo:${save.key}:${ord}`), item_id: id, user_id: userId, ord, ...entry });
  if (save.remind) reminders.push({ id: uuid(`reminder:${save.key}`), user_id: userId, source_item_id: id, status: 'suggested', created_via: 'suggestion', ...save.remind });
  for (const [ord, [name, neighborhood, note, address = null, lat = null, lng = null, clock = null, status = null]] of (save.places ?? []).entries()) {
    // The same name in the same city is the same real place, in whichever save it is (M11): the rows share a merge_id.
    const merge_id = demoUuid(account, `place:${(save.city ?? save.key).toLowerCase()}:${name.toLowerCase()}`);
    places.push({ item_id: id, user_id: userId, ord, name, neighborhood, address, note, city: save.city ?? null, lat, lng, t_seconds: clock ? seconds(clock) : null, geocode_status: status ?? (lat === null ? 'pending' : 'found'), merge_id });
  }
}

// A guide's pages are its sources, oldest first, each shown by its picture and named as the pipeline names it.
const relations = [];
const relate = (parent, child, kind, status, reason = null) =>
  relations.push({ id: uuid(`relation:${parent}:${child}`), user_id: userId, parent_item_id: itemId(parent), child_item_id: itemId(child), kind, status, reason });
for (const save of SAVES.filter((entry) => entry.guide)) {
  const sources = save.guide.map((key) => items.find((item) => item.id === itemId(key))).sort((a, b) => a.captured_at.localeCompare(b.captured_at));
  items.find((item) => item.id === itemId(save.key)).article.pages = sources.map((source) => {
    const own = (source.type === 'screenshot' || source.type === 'photo') && source.original_path;
    return { label: pageLabel(source), path: own ? source.original_path : source.thumb_path, bucket: own ? 'originals' : source.thumb_path ? 'derived' : null, item_id: source.id };
  });
  // The offer was on the newest source and named the others; accepting it made the guide, which lists all of them.
  const [anchor, ...others] = [...save.guide].reverse();
  for (const other of others) relate(anchor, other, 'combined', 'accepted', 'Same topic as your other PM interview saves');
  for (const source of save.guide) relate(save.key, source, 'combined', 'accepted');
}
for (const [talk, chat, status, reason] of LINKS) relate(talk, chat, 'linked', status, reason);

await rest('POST', 'items', items);
await rest('POST', 'item_areas', links);
await rest('POST', 'item_relations', relations);
await rest('POST', 'goals', GOALS.map(([key, emoji, text], sort) => ({ id: uuid(`goal:${key}`), user_id: userId, emoji, text, sort })));
await rest('POST', 'item_goals', GOALS.flatMap(([key, , , saves]) => saves.map((save) => ({ item_id: itemId(save), goal_id: uuid(`goal:${key}`), user_id: userId }))));
await rest('POST', 'memory_facts', FACTS.map(([key, emoji, text], index) => ({ id: uuid(`fact:${key}`), user_id: userId, emoji, text, created_at: new Date(Date.now() - (FACTS.length - index) * 60_000).toISOString() })));
await rest('POST', 'actionables', actionables);
// A suggestion from a save that helps a goal takes that goal as it is written (the database does this).
await rest('POST', 'reminders', reminders);
await rest('POST', 'places', places);
await rest('POST', 'item_chunks', chunks);
await rest('POST', 'recording_segments', segments);
await rest('POST', 'recording_notes', notes);

// ---------------------------------------------------------------- past conversations
// The five in the design's drawer, stored the way the chat function stores an answer.

const saved = (key) => SAVES.find((save) => save.key === key);
const areaOf = (key) => AREAS.find((area) => area.key === saved(key).area);
const thumbOf = (key) => items.find((item) => item.id === itemId(key)).thumb_path;
const shortDay = (key) => (saved(key).day === 'Today' ? 'today' : saved(key).day);
const stepPart = (icon, label, detail) => ({ icon, label, detail });
const text = (value) => ({ type: 'text', text: value });
const cards = {
  save: (key) => ({ kind: 'save', item_id: itemId(key), title: saved(key).title, meta: `${areaOf(key).emoji} ${areaOf(key).name} · ${TYPE_LABELS[saved(key).type]}`, type: saved(key).type, thumb_path: thumbOf(key) }),
  label: (value) => ({ kind: 'label', text: value }),
  places: (key) => {
    // The card counts what the map can show.
    const all = places.filter((entry) => entry.item_id === itemId(key) && entry.lat !== null);
    return {
      kind: 'places',
      item_id: itemId(key),
      title: saved(key).title,
      meta: `${all.length} places`,
      total: all.length,
      neighborhoods: new Set(all.map((entry) => entry.neighborhood)).size,
      more: `All ${all.length} on the map`,
      rows: all.slice(0, 4).map((entry) => ({ name: entry.name, neighborhood: entry.neighborhood, lat: entry.lat, lng: entry.lng })),
    };
  },
  checklist: (key) => ({ kind: 'checklist', item_id: itemId(key), title: saved(key).title, rows: actionables.filter((row) => row.item_id === itemId(key)).map((row) => ({ id: row.id, text: row.text, done: false })) }),
  media: (key, clock) => ({
    kind: 'media',
    item_id: itemId(key),
    title: saved(key).title,
    meta: `${TYPE_LABELS[saved(key).type]} · saved ${shortDay(key)}`,
    type: saved(key).type,
    thumb_path: thumbOf(key),
    source_url: saved(key).link ? `https://${saved(key).link}` : null,
    at_seconds: seconds(clock),
    duration_seconds: saved(key).secs ?? (saved(key).minutes ? saved(key).minutes * 60 : null),
  }),
};
const answer = (steps, thought, words, shown) => [
  ...steps.map((data, index) => ({ type: 'data-step', id: `s${index + 1}`, data })),
  { type: 'data-thought', data: { seconds: thought } },
  text(words),
  ...shown.map((data, index) => ({ type: 'data-card', id: `c${index + 1}`, data })),
];

const saturday = coming(6);
const groceryReminder = { id: uuid('reminder:chat:grocery'), user_id: userId, title: 'Buy hot pot groceries', due_date: saturday, due_time: '09:00', status: 'open', created_via: 'chat', source_item_id: itemId('grocery') };
await rest('POST', 'reminders', [groceryReminder]);
await rest('POST', 'reminder_areas', [{ reminder_id: groceryReminder.id, area_id: areaId('fun'), user_id: userId }]);
const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${saturday}T12:00:00Z`));

// The design's Reminders tab ("Reminders · smart tiles", "Reminders · Today"): one overdue, three
// today, three later, two finished. The board's own "today" is Dec 20; here every day is counted from
// the day the seed runs.
const BOARD_REMINDERS = [
  ['r1', 'Return library books', ['school'], -3, null, {}],
  ['r2', 'Review the PM interview guide', ['career'], 0, '10:00', { src: 'pm' }],
  ['r3', 'Push day, 25 minutes', ['sports'], 0, '16:30', { src: 'workout' }],
  ['r4', 'Finish the agent harness talk', ['building'], 0, '20:00', { src: 'harness' }],
  ['r5', 'Submit problem set 9', ['school'], 1, '23:59', { src: 'margin', flagged: true }],
  ['r6', 'Book the yakitori counter for Jan 4', ['travel', 'fun'], 3, null, { src: 'tokyo1', flagged: true }],
  ['r7', 'Renew passport photos', ['travel'], 8, null, {}],
  ['r8', 'Pick up basketball shoes', ['sports'], -2, null, { done: true }],
  ['r9', 'Reply to the recruiter', ['career'], -1, null, { done: true }],
];
const boardReminders = BOARD_REMINDERS.map(([key, title, , days, due_time, more], index) => ({
  id: uuid(`reminder:board:${key}`),
  user_id: userId,
  title,
  due_date: inDays(days),
  due_time,
  flagged: more.flagged === true,
  status: more.done ? 'done' : 'open',
  completed_at: more.done ? new Date(Date.now() - (9 - index) * 3600_000).toISOString() : null,
  created_via: 'manual',
  source_item_id: more.src ? itemId(more.src) : null,
  goal_id: goalOfReminder(key) ? uuid(`goal:${goalOfReminder(key)}`) : null,
  // Made in the board's order, so rows of one day keep that order.
  created_at: new Date(Date.now() - (20 - index) * 60_000).toISOString(),
}));
await rest('POST', 'reminders', boardReminders);
await rest(
  'POST',
  'reminder_areas',
  BOARD_REMINDERS.flatMap(([key, , areas]) => areas.map((area) => ({ reminder_id: uuid(`reminder:board:${key}`), area_id: areaId(area), user_id: userId }))),
);


const startOfToday = new Date(new Date().setHours(0, 0, 0, 0)).getTime();
const today = (minutesAgo) => new Date(Math.max(startOfToday, Date.now() - minutesAgo * 60_000));
const daysAgo = (count) => new Date(new Date().setHours(12, 0, 0, 0) - count * 86_400_000);
const CONVERSATIONS = [
  {
    key: 'tokyo',
    title: 'Eating in Tokyo',
    summary: 'Six places from four reels',
    at: today(20),
    turns: [
      ['where should I eat in Tokyo'],
      answer(
        [stepPart('search', 'Searching your saves', '5 saves in Travel'), stepPart('video', 'Reading 4 reels', 'Captions, on-screen text and audio'), stepPart('pin', 'Pulling places', '6 places in 6 neighborhoods')],
        3,
        'You saved four reels about eating in Tokyo this fall. One of them names six places, and all six sit on two train lines.',
        [cards.places('tokyo1'), cards.label('From these reels'), cards.save('tokyo1'), cards.save('tokyo2')],
      ),
    ],
  },
  {
    key: 'grocery',
    title: 'Hot pot groceries',
    summary: 'A list and a Saturday reminder',
    at: today(90),
    turns: [
      ['what was on my grocery list?'],
      answer(
        [stepPart('search', 'Searching your saves', '1 screenshot in Fun'), stepPart('photo', 'Reading 1 screenshot', saved('grocery').title), stepPart('check', 'Pulling items', '8 items')],
        2,
        'This is the list you screenshotted on Friday for hot pot night. Tick things off here and the article stays in sync.',
        [cards.checklist('grocery'), cards.save('grocery')],
      ),
      ['remind me Saturday morning to buy these'],
      answer(
        [stepPart('clock', 'Reading the time', `Saturday morning is ${weekday}, 9:00 AM`), stepPart('link', 'Attaching the list', saved('grocery').title)],
        1,
        'Done. I’ll remind you Saturday morning, with the list attached.',
        [{ kind: 'reminder', reminder_id: groceryReminder.id, title: groceryReminder.title, due_date: saturday, due_time: '09:00', areas: [{ id: areaId('fun'), name: 'Fun', emoji: AREAS.find((area) => area.key === 'fun').emoji }], item_id: itemId('grocery'), item_title: saved('grocery').title }],
      ),
    ],
  },
  {
    key: 'harness',
    title: 'Agent harness notes',
    summary: 'A talk and the chat about it',
    at: daysAgo(2),
    turns: [
      ['that YouTube video on agent harnesses'],
      answer(
        [stepPart('search', 'Searching your saves', '2 saves in Building'), stepPart('video', 'Reading 1 video', '14 minutes, with transcript')],
        4,
        'Here is the talk you saved on Dec 15. The part on tools and permissions starts at 2:14, and the AI chat you had about it is linked in the article.',
        [cards.media('harness', '2:14'), cards.save('harness'), cards.save('hchat')],
      ),
    ],
  },
  {
    key: 'workout',
    title: 'Push day routine',
    summary: 'Five movements from a reel',
    at: daysAgo(3),
    turns: [
      ['show me that push day workout'],
      answer(
        [stepPart('search', 'Searching your saves', '1 reel in Sports'), stepPart('video', 'Reading 1 reel', 'Captions, on-screen text and audio')],
        2,
        'The push day reel from Dec 9, written out as five movements with sets and reps.',
        [cards.media('workout', '0:12'), cards.save('workout')],
      ),
    ],
  },
  {
    key: 'pm',
    title: 'PM interview prep',
    summary: 'Three sources, one guide',
    at: daysAgo(12),
    turns: [
      ['my PM interview guide'],
      answer(
        [stepPart('search', 'Searching your saves', '3 saves in Career'), stepPart('file', 'Reading 3 sources', 'A document, an AI chat and a screenshot')],
        3,
        'Your interview prep lives in three places. I merged them into one guide and kept the originals attached.',
        [cards.save('pm'), cards.label('Also in Career'), cards.save('stories'), cards.save('mock')],
      ),
    ],
  },
];

const conversations = [];
const messages = [];
for (const conversation of CONVERSATIONS) {
  const id = uuid(`conversation:${conversation.key}`);
  const at = conversation.at.toISOString();
  conversations.push({ id, user_id: userId, title: conversation.title, summary: conversation.summary, context: { chips: [] }, created_at: at, updated_at: at });
  for (const [index, turn] of conversation.turns.entries()) {
    const asked = index % 2 === 0;
    messages.push({
      id: uuid(`message:${conversation.key}:${index}`),
      user_id: userId,
      conversation_id: id,
      role: asked ? 'user' : 'assistant',
      parts: asked ? [text(turn[0])] : turn,
      created_at: new Date(conversation.at.getTime() - (conversation.turns.length - index) * 1000).toISOString(),
    });
  }
}
await rest('POST', 'conversations', conversations);
await rest('POST', 'messages', messages);
console.log(`seeded the demo library for ${demo.email}: ${areaRows.length} Areas, ${items.length} saves, ${actionables.length} actionables, ${reminders.length} suggested reminders, ${boardReminders.length + 1} reminders`);
console.log(`for Ask: ${chunks.length} search passages, ${conversations.length} conversations, ${GOALS.length} goals, ${FACTS.length} facts`);
saveDemoIds(account, ids);
console.log(existsSync(new URL('fixtures/design', root)) ? 'pictures: the design file’s own (fixtures/design)' : 'pictures: stand-ins (fixtures/design is not on this machine)');
