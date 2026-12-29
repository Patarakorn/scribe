// Fills the `prep` account on the LOCAL Supabase stack with what the combine and link offers start
// from (PRD 10.4, M7): one Area, three saves about PM interviews that Scribe offers to combine (a doc,
// class notes as a PDF and a handwritten page), a talk and the AI chat about it that Scribe offers to
// link, and one goal the three interview saves help.
//
//   node scripts/seed-local-users.mjs prep && node scripts/seed-prep.mjs
//
// Nothing here has been combined or linked yet: tapping Combine in the app has the local worker write
// the guide, as it would for saves the pipeline read. Run it again at any time: the account's library
// is replaced, not added to.
import { existsSync, readFileSync } from 'node:fs';

import { fakeEmbedding } from '../supabase/functions/_shared/shared/fake-ai.ts';
import { demoUuid, saveDemoIds } from './demo-ids.mjs';
import { assertLocal, localStack } from './local-stack.mjs';

const ACCOUNT = 'prep';
const root = new URL('..', import.meta.url);
const { users } = JSON.parse(readFileSync(new URL('supabase/local/test-users.json', root), 'utf8'));
const account = users.find((user) => user.key === ACCOUNT);
if (!account) throw new Error(`supabase/local/test-users.json has no "${ACCOUNT}" account.`);
const { url, secretKey } = localStack();
assertLocal(url);
const headers = { apikey: secretKey, Authorization: `Bearer ${secretKey}` };
const json = { ...headers, 'Content-Type': 'application/json', Prefer: 'return=minimal' };

const ids = {};
const uuid = (key) => (ids[key] ??= demoUuid(ACCOUNT, key));

async function rest(method, path, body) {
  const response = await fetch(`${url}/rest/v1/${path}`, { method, headers: json, body: body ? JSON.stringify(body) : undefined });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
}
async function upload(bucket, path, bytes, type) {
  const response = await fetch(`${url}/storage/v1/object/${bucket}/${path}`, { method: 'POST', headers: { ...headers, 'Content-Type': type, 'x-upsert': 'true' }, body: bytes });
  if (!response.ok) throw new Error(`upload ${bucket}/${path}: ${response.status} ${await response.text()}`);
}

const file = (path) => readFileSync(new URL(path, root));
/** The design's own picture where this machine has it, a stand-in where it does not. */
const picture = (name) => (existsSync(new URL(`fixtures/design/${name}.jpg`, root)) ? file(`fixtures/design/${name}.jpg`) : file('fixtures/m1/photo.jpg'));
const PDF = file('fixtures/m1/lecture-14.pdf');
/** Midday on this machine, which is also the simulator's clock, so the date reads as written. */
const at = (month, day) => new Date(2026, month - 1, day, 12).toISOString();

const SAVES = [
  {
    key: 'pmdoc',
    type: 'document',
    captured_at: at(11, 20),
    title: 'PM Interview Guide',
    dek: 'A shared doc of frameworks and sample answers.',
    img: 'pmdoc',
    name: 'PM Interview Guide.docx',
    source: 'From a document, saved Nov 20',
    text: [
      'PM interview guide. Three kinds of question come up: product sense, execution and behavioral.',
      'For product sense, start with who the user is and what they are trying to get done before you name a single feature.',
      'For execution, pick one north-star metric and two guardrails. When a number drops, split it before you explain it.',
    ],
  },
  {
    key: 'pmnotes',
    type: 'document',
    captured_at: at(11, 27),
    title: 'Class notes, week 9',
    dek: 'PM interview practice: product sense in four boxes.',
    img: 'pdf',
    name: 'class-notes-week-9.pdf',
    pdf: true,
    source: 'From a PDF in Files, saved Nov 27',
    text: [
      'Week 9: PM interview practice. Four boxes: users, problems, solutions, metrics. Fill them in that order and say out loud when you move to the next one.',
      'Clarify, then narrow. Nobody fails a product question for asking who it is for.',
    ],
  },
  {
    key: 'pmpage',
    type: 'photo',
    captured_at: at(12, 3),
    title: 'Frameworks, by hand',
    dek: 'One handwritten page for the PM interview: the metric tree, circled in red.',
    img: 'hand',
    name: 'IMG_2188.jpg',
    source: 'From your camera, saved Dec 3',
    text: ['PM interview frameworks, written by hand. Metric tree: split by platform, by cohort, by step in the funnel. Prepare five stories and keep each under two minutes.'],
  },
  {
    key: 'talk',
    type: 'video',
    captured_at: at(12, 15),
    title: 'How to evaluate an agent',
    dek: 'A conference talk on small, fixed test sets.',
    img: 'evals',
    link: 'https://youtube.com/watch?v=ev4ls',
    platform: 'youtube',
    source: 'From a YouTube video, saved Dec 15',
    text: ['Start with twenty tasks, small enough to read every result by hand. Grade the final state, not the steps. Run the set again on every change to the harness.'],
  },
  {
    key: 'chat',
    type: 'chat',
    captured_at: at(12, 16),
    title: 'Which evals first?',
    dek: 'The AI chat you had after the talk on how to evaluate an agent.',
    img: 'chat',
    link: 'https://claude.ai/share/prep-evals',
    platform: null,
    source: 'From an AI chat, saved Dec 16',
    text: ['You asked which evals to write first for a small agent. The answer you settled on: ten tasks you already do by hand, graded on the final state.'],
  },
];

const listed = await (await fetch(`${url}/auth/v1/admin/users?per_page=200`, { headers })).json();
const userId = (listed.users ?? []).find((user) => user.email === account.email)?.id;
if (!userId) throw new Error(`${account.email} does not exist yet. Run scripts/seed-local-users.mjs first.`);

for (const table of ['conversations', 'items', 'reminders', 'areas', 'goals', 'memory_facts']) await rest('DELETE', `${table}?user_id=eq.${userId}`);
await rest('PATCH', `profiles?id=eq.${userId}`, { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', settings: { alerts_on: true, suggestions_on: true, increased_contrast: false } });

const areaId = uuid('area:career');
await rest('POST', 'areas', [{ id: areaId, user_id: userId, name: 'Career', emoji: '💼', sort: 0, created_by: 'user' }]);

const itemId = (key) => uuid(`item:${key}`);
const vector = (text) => {
  const values = fakeEmbedding(text, 1536);
  return values.some((value) => value !== 0) ? `[${values.join(',')}]` : null;
};
const items = [];
const chunks = [];
for (const save of SAVES) {
  const id = itemId(save.key);
  const folder = `${userId}/${id}`;
  const image = save.type === 'photo';
  const thumb_path = `${folder}/thumb.jpg`;
  await upload('derived', thumb_path, picture(save.img), 'image/jpeg');
  // The picture that leads the article. For a photo it is the saved file itself.
  const hero = `${folder}/${image ? 'original' : 'lead'}.jpg`;
  await upload('originals', hero, picture(save.img), 'image/jpeg');
  let [original_path, original_mime] = image ? [hero, 'image/jpeg'] : [null, null];
  if (save.pdf) {
    [original_path, original_mime] = [`${folder}/original.pdf`, 'application/pdf'];
    await upload('originals', original_path, PDF, 'application/pdf');
  }
  items.push({
    id,
    user_id: userId,
    type: save.type,
    status: 'ready',
    view: 'article',
    article: { kicker: null, headline: save.title, dek: save.dek, source_line: save.source, hero: { path: hero, caption: null, focus: null }, blocks: save.text.map((text) => ({ type: 'p', text })), marks: [], pages: [] },
    title: save.title,
    dek: save.dek,
    source_url: save.link ?? null,
    source_line: save.source,
    source_platform: save.platform ?? null,
    original_path,
    original_name: save.name ?? null,
    original_mime,
    thumb_path,
    raw_text: [save.title, ...save.text].join('\n\n'),
    captured_at: save.captured_at,
  });
  chunks.push({ item_id: id, user_id: userId, ord: 0, content: `${save.title}. ${save.dek}`, t_start_seconds: null, embedding: vector(`${save.title}. ${save.dek}`) });
  chunks.push({ item_id: id, user_id: userId, ord: 1, content: save.text.join('\n\n'), t_start_seconds: null, embedding: vector(save.text.join(' ')) });
}
await rest('POST', 'items', items);
await rest('POST', 'item_areas', SAVES.map((save) => ({ item_id: itemId(save.key), area_id: areaId, user_id: userId, assigned_by: 'ai' })));
await rest('POST', 'item_chunks', chunks);

// The offers, as the pipeline's last stage leaves them: combine on the newest of the three, naming
// the other two, and link on the talk, naming the chat.
const offer = (parent, child, kind, reason) => ({ id: uuid(`relation:${parent}:${child}`), user_id: userId, parent_item_id: itemId(parent), child_item_id: itemId(child), kind, status: 'proposed', reason });
await rest('POST', 'item_relations', [
  offer('pmpage', 'pmdoc', 'combined', 'Same topic as your other PM interview saves'),
  offer('pmpage', 'pmnotes', 'combined', 'Same topic as your other PM interview saves'),
  offer('talk', 'chat', 'linked', 'You asked an AI about this'),
]);

const goalId = uuid('goal:role');
await rest('POST', 'goals', [{ id: goalId, user_id: userId, emoji: '🎯', text: 'Land a product role by spring', sort: 0 }]);
await rest('POST', 'item_goals', ['pmdoc', 'pmnotes', 'pmpage'].map((key) => ({ item_id: itemId(key), goal_id: goalId, user_id: userId })));

saveDemoIds(ACCOUNT, ids);
console.log(`seeded the prep library for ${account.email}: 1 Area, ${items.length} saves, 2 offers (combine, link), 1 goal`);
