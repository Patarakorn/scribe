// Fills the `demo` account on the LOCAL Supabase stack with the design's library: six Areas with
// covers and 35 saves, including the full content behind the design's article, list, thread and
// event boards. Screen tests and side-by-side checks against the design start from it.
//
//   node scripts/seed-local-users.mjs && node scripts/seed-demo.mjs
//
// Pictures come from fixtures/design (the design file's own images, kept out of the repo). Where
// that folder is missing, the stand-in pictures in fixtures/m1 and fixtures/m2 are used instead.
// Run it again at any time: the account's library is replaced, not added to.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

import { assertLocal, localStack } from './local-stack.mjs';

const root = new URL('..', import.meta.url);
const { users } = JSON.parse(readFileSync(new URL('supabase/local/test-users.json', root), 'utf8'));
const demo = users.find((user) => user.key === 'demo');
if (!demo) throw new Error('supabase/local/test-users.json has no "demo" account.');
const { url, secretKey } = localStack();
assertLocal(url);
const headers = { apikey: secretKey, Authorization: `Bearer ${secretKey}` };
const json = { ...headers, 'Content-Type': 'application/json', Prefer: 'return=minimal' };

// ---------------------------------------------------------------- helpers

/** The same id on every run, so screen tests can name a save. */
const uuid = (key) => {
  const hex = createHash('sha1').update(`scribe-demo:${key}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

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
  places: [
    ['Sushi Nami', 'Yurakucho, under the tracks', 'Ten-seat standing bar. Tuna set first, cash only.'],
    ['Tsukemen Roku', 'Shinjuku, west exit', 'Thick noodles. Ask for the hot stone at the end.'],
    ['Yakitori Sumi', 'Ebisu', 'Open until two. The tsukune sells out by ten.'],
    ['Curry Hatch', 'Shimokitazawa', 'Six stools. Order the half-and-half plate.'],
    ['Kissa Lune', 'Jimbocho', 'Thick toast, siphon coffee, no laptops.'],
    ['Onigiri Tomo', 'Asakusa', 'Made to order. Salmon and salted plum.'],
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
sv('tokyo3', 'travel', 'reel', 'Nov 30', 'Where Ebisu eats after midnight', 'Three yakitori counters that stay open late.', { img: 'yakitori', source: 'From a reel by @tokyo.eats, saved Nov 30', link: 'instagram.com/reel/C5ebisu' });
sv('tokyo4', 'travel', 'reel', 'Oct 27', 'Old-school coffee shops for slow mornings', 'Thick toast, siphon coffee, no laptops.', { img: 'kissa', source: 'From a reel by @kissa.diary, saved Oct 27', link: 'instagram.com/reel/C4kissa' });
sv('rail', 'travel', 'document', 'Dec 6', 'Rail passes: what each one covers', 'A fare table, turned into a decision.', { img: 'pdf', source: 'From a PDF in Files, saved Dec 6', name: 'rail-passes.pdf', pdf: true });
sv('ryokan', 'travel', 'chat', 'Dec 1', 'A Kyoto ryokan shortlist', 'Four options from an AI chat, with prices.', { img: 'chat' });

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
sv('sunset', 'fun', 'photo', 'Dec 14', 'Sunset from the footbridge', 'A photo, kept as it is.', { img: 'sunset', source: 'From your camera, saved Dec 14', name: 'IMG_2317.heic', view: 'media_only' });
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
sv('salmon', 'fun', 'reel', 'Dec 10', 'Miso butter salmon', 'One pan, eight ingredients, about twenty-five minutes.', { img: 'salmon', source: 'From a reel by @weeknight.pan, saved Dec 10' });
sv('games', 'fun', 'chat', 'Dec 5', 'Board games that work for six', 'A shortlist from an AI chat.', { img: 'chat' });
sv('trivia', 'fun', 'recording', 'Nov 22', 'Trivia night, round by round', 'A 48-minute recording, summarized.', { img: 'wave', minutes: 48 });

// Sports
sv('workout', 'sports', 'reel', 'Dec 9', 'A 25-minute push day with two dumbbells', 'Five movements, with sets, reps and cues.', {
  img: 'workout',
  source: 'From a reel by @pushday.notes, saved Dec 9',
  link: 'instagram.com/reel/C7pushday',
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
sv('halftime', 'sports', 'recording', 'Nov 18', 'Coach’s halftime notes', 'What to change on defense, in his words.', { img: 'wave', minutes: 12 });
sv('mobility', 'sports', 'chat', 'Nov 11', 'A four-week mobility plan', 'Ten minutes a day, built in an AI chat.', { img: 'chat' });

// School
sv('lecrec', 'school', 'recording', 'Today', 'Lecture 15: Reserve design', 'Two hours and ten minutes, with chapters and the notes you typed.', { img: 'wave', source: 'Recorded in Scribe today', minutes: 130 });
sv('bio', 'school', 'document', 'Dec 19', 'Lecture 14: Island biogeography', 'Forty-two slides, with notes on each one.', { img: 'deck', source: 'From lecture slides in Files, saved Dec 19' });
sv('slides', 'school', 'document', 'Dec 17', 'Lecture 14: dynamic programming, the short version', 'Forty slides, reduced to the four ideas that matter.', { img: 'slides', source: 'From lecture slides in Files, saved Dec 17', name: 'Lecture 14 slides.pdf', pdf: true });
sv('section', 'school', 'recording', 'Dec 15', 'Section recap: greedy or DP?', 'A 48-minute recording, as notes.', { img: 'wave', minutes: 48 });
sv('margin', 'school', 'screenshot', 'Dec 11', 'Your margin notes on problem set 9', 'A photo of a handwritten page, typed up.', { img: 'hand', name: 'IMG_2291.jpg' });
sv('reading', 'school', 'document', 'Dec 7', 'Thursday’s reading, in ten minutes', 'The argument, the evidence and the weak spot.', { name: 'thursday-reading.pdf' });
sv('finals', 'school', 'chat', 'Dec 2', 'A study plan for finals week', 'Built in an AI chat around your exam dates.');

// Career
sv('pm', 'career', 'document', 'Dec 3', 'Your PM interview guide, in one place', 'A doc, class notes and one handwritten page, merged.', {
  img: 'pmdoc',
  source: 'From 3 sources, saved Nov 20 to Dec 3',
  name: 'PM Interview Guide.pdf',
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
sv('stories', 'career', 'chat', 'Nov 24', 'Five stories for behavioral rounds', 'Drafted in an AI chat, tightened here.');
sv('mock', 'career', 'screenshot', 'Nov 20', 'Mock interview feedback, by hand', 'One page of notes, typed and sorted.', { img: 'hand', name: 'IMG_2104.jpg' });
sv('coffee', 'career', 'recording', 'Nov 14', 'Coffee chat: what the job is really like', 'A 30-minute conversation, summarized.', { img: 'wave', minutes: 30 });
sv('resume', 'career', 'document', 'Nov 9', 'Resume, December version', 'One page. What changed since October.', { name: 'Resume December.pdf' });

// Building
sv('harness', 'building', 'video', 'Dec 15', 'What an agent harness actually does', 'A 14-minute talk, as timestamped notes.', {
  img: 'harness',
  source: 'From a YouTube video, saved Dec 15, with an AI chat from Dec 16',
  link: 'youtube.com/watch?v=h4rness',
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
sv('deck', 'building', 'document', 'Dec 9', 'Five slides from a pitch deck that worked', 'What each slide does, and why it sits where it does.', { img: 'slides', name: 'pitch-deck.pdf' });
sv('pricing', 'building', 'document', 'Dec 2', 'Pricing page notes', 'Three tiers, and the one line that sells each.', { name: 'pricing-notes.pdf' });
sv('interview', 'building', 'recording', 'Nov 28', 'User interview 7', 'Where the onboarding lost her.', { img: 'wave', minutes: 41 });

// ---------------------------------------------------------------- writing it

const listed = await (await fetch(`${url}/auth/v1/admin/users?per_page=200`, { headers })).json();
const userId = (listed.users ?? []).find((user) => user.email === demo.email)?.id;
if (!userId) throw new Error(`${demo.email} does not exist yet. Run scripts/seed-local-users.mjs first.`);

for (const table of ['items', 'reminders', 'areas']) await rest('DELETE', `${table}?user_id=eq.${userId}`);
// Dates below are this machine's midday, so the account lives in this machine's time zone.
await rest('PATCH', `profiles?id=eq.${userId}`, { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' });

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
  if (save.pdf) {
    [original_path, original_mime] = [`${folder}/original.pdf`, 'application/pdf'];
    await upload('originals', original_path, PDF, 'application/pdf');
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
    view_data: save.thread ?? save.event ?? null,
    article:
      view === 'media_only'
        ? null
        : { kicker: null, headline: save.title, dek: save.dek, source_line, hero: hero ? { path: hero, caption: null, focus: null } : null, blocks, marks: save.marks ?? [], pages: [] },
    title: save.title,
    dek: save.dek,
    source_url: save.link ? `https://${save.link}` : chatLink,
    source_line,
    original_path,
    original_name: save.name ?? save.link ?? null,
    original_mime,
    thumb_path,
    raw_text: save.thread
      ? save.thread.turns.map((turn) => `${turn.role === 'user' ? 'You' : save.thread.assistant_name}: ${turn.text}`).join('\n\n')
      : view === 'media_only'
        ? null
        : [save.title, save.dek, ...blocks.map((block) => [block.name, block.title, block.text].filter(Boolean).join('. '))].filter(Boolean).join('\n\n'),
    context_note: save.note ?? null,
    duration_seconds: save.minutes ? save.minutes * 60 : null,
    captured_at: at(save.day),
  });
  links.push({ item_id: id, area_id: areaId(save.area), user_id: userId, assigned_by: 'ai' });
  for (const [ord, entry] of (save.todos ?? []).entries()) actionables.push({ id: uuid(`todo:${save.key}:${ord}`), item_id: id, user_id: userId, ord, ...entry });
  if (save.remind) reminders.push({ id: uuid(`reminder:${save.key}`), user_id: userId, source_item_id: id, status: 'suggested', created_via: 'suggestion', ...save.remind });
  for (const [ord, [name, neighborhood, note, address = null, lat = null, lng = null]] of (save.places ?? []).entries()) {
    places.push({ item_id: id, user_id: userId, ord, name, neighborhood, address, note, lat, lng, geocode_status: lat === null ? 'pending' : 'found' });
  }
}

await rest('POST', 'items', items);
await rest('POST', 'item_areas', links);
await rest('POST', 'actionables', actionables);
await rest('POST', 'reminders', reminders);
await rest('POST', 'places', places);
console.log(`seeded the demo library for ${demo.email}: ${areaRows.length} Areas, ${items.length} saves, ${actionables.length} actionables, ${reminders.length} suggested reminders`);
console.log(existsSync(new URL('fixtures/design', root)) ? 'pictures: the design file’s own (fixtures/design)' : 'pictures: stand-ins (fixtures/design is not on this machine)');
