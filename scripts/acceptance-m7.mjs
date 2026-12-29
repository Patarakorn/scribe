// M7 "Done when" checks that need the server, made the way the app makes them (PRD section 15):
//
//   * three saves about PM interviews (a document, class notes and one handwritten page) are
//     offered as one combined guide; accepting writes a guide with a page for each source and
//     "From 3 sources, saved …", the sources leave the Area and stay in Files, and Undo puts all
//     of it back;
//   * a goal lists its saves and its reminders: saves are tagged while they are read, a reminder
//     made from a tagged save takes its goal, a reminder typed by hand is given one, and a new
//     goal finds what was already saved;
//   * a save and the AI chat about it are offered as a link; linking adds what the chat settled
//     to the article, and Undo takes it out;
//   * what is typed under "What was off?" can become one fact to offer, nothing is saved without
//     the tap, and nothing about health is offered;
//   * nobody else can read the goals, the facts or the offers.
//
//   node scripts/acceptance-m7.mjs --local     the local stack and the stand-in model
//   node scripts/acceptance-m7.mjs             the hosted project and the real models
//
// The hosted run signs in as the test account in .acceptance-account.local (gitignored), sends
// the three files in fixtures/m7 (scripts/make-fixtures-m7.py), uses the real models (about four
// minutes) and removes everything it made. Nothing it reads is printed. The stand-in model reads
// no files, so the local run sends the same three sources as typed notes.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { LINKED_CHAT_HEADING } from '../supabase/functions/_shared/shared/relate.ts';
import { assertLocal, localStack } from './local-stack.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const local = process.argv.includes('--local');
const READY_MS = local ? 60_000 : 6 * 60_000;
const OFFER_MS = local ? 30_000 : 3 * 60_000;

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

async function until(read, done, budget) {
  const started = Date.now();
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() - started > budget) return value;
    await sleep(local ? 400 : 4000);
  }
}
const ITEM = 'id,type,status,error,view,title,dek,article,source_line,raw_text,rewriting,hidden_in_areas,deleted_at,captured_at';
const itemRow = async (id) => (await rest(`items?select=${ITEM}&id=eq.${id}`))[0] ?? null;
const settled = (id, budget = READY_MS) => until(() => itemRow(id), (row) => row?.status === 'ready' || row?.status === 'failed', budget);
const rewritten = (id) => until(() => itemRow(id), (row) => row?.rewriting === false, READY_MS);
const relationsOf = (ids, kind) => rest(`item_relations?select=id,parent_item_id,child_item_id,kind,status,reason&kind=eq.${kind}&or=(parent_item_id.in.(${ids.join(',')}),child_item_id.in.(${ids.join(',')}))`);
const headings = (row) => (row?.article?.blocks ?? []).filter((block) => block.type === 'h').map((block) => block.text);

// ------------------------------------------------------------------ what the phone sends
const made = { items: [], goals: [], facts: [], reminders: [] };
const work = mkdtempSync(`${tmpdir()}/scribe-m7-`);

async function captureText(type, text) {
  const id = randomUUID();
  made.items.push(id);
  const answer = await capture({ action: 'create', id, captured_at: new Date().toISOString(), timezone, type, text });
  return { id, ok: answer.status === 200 };
}
async function captureDocument(fixture) {
  const bytes = readFileSync(`${root}fixtures/m7/${fixture}`);
  const id = randomUUID();
  made.items.push(id);
  const [answer] = await Promise.all([
    capture({ action: 'create', id, captured_at: new Date().toISOString(), timezone, type: 'document', original: { name: fixture, mime: 'application/pdf', bytes: bytes.length } }),
    upload('originals', `${me.userId}/${id}/original.pdf`, bytes, 'application/pdf'),
  ]);
  const queued = await capture({ action: 'uploaded', id });
  return { id, ok: answer.status === 200 && queued.status === 200 };
}
/** A photo as the app sends it: a JPEG original, a 256 px thumbnail and a small picture for triage. */
async function capturePhoto(fixture) {
  const source = `${root}fixtures/m7/${fixture}`;
  const out = (suffix) => `${work}/${suffix}.jpg`;
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', source, '--out', out('original')], { stdio: 'ignore' });
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', '-Z', '256', source, '--out', out('thumb')], { stdio: 'ignore' });
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '60', '-Z', '640', source, '--out', out('triage')], { stdio: 'ignore' });
  const size = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', out('original')], { encoding: 'utf8' });
  const original = readFileSync(out('original'));
  const id = randomUUID();
  made.items.push(id);
  const [answer] = await Promise.all([
    capture({
      action: 'create',
      id,
      captured_at: new Date().toISOString(),
      timezone,
      type: 'photo',
      original: { name: fixture, mime: 'image/jpeg', bytes: original.length, width: Number(size.match(/pixelWidth: (\d+)/)[1]), height: Number(size.match(/pixelHeight: (\d+)/)[1]) },
      triage_image: readFileSync(out('triage')).toString('base64'),
    }),
    upload('originals', `${me.userId}/${id}/original.jpg`, original, 'image/jpeg'),
    upload('derived', `${me.userId}/${id}/thumb.jpg`, readFileSync(out('thumb')), 'image/jpeg'),
  ]);
  const queued = await capture({ action: 'uploaded', id });
  return { id, ok: answer.status === 200 && queued.status === 200 };
}

// The same three sources as typed notes, for the stand-in model (it reads no files, and names a note by its first words).
const COMMON = 'PM interview prep: product sense, execution metrics and behavioral stories.';
const NOTES = [
  `PM interview guide\n\n${COMMON} Start with who the user is before naming a feature.`,
  `PM interview class notes, week 9\n\n${COMMON} Four boxes: users, problems, solutions, metrics.`,
  `PM interview frameworks, by hand\n\n${COMMON} Split a metric by platform, cohort and funnel step.`,
];
const TALK =
  'Agent harness talk\n\nNotes from a talk about what an agent harness does. The loop: the model proposes an action, the harness runs it, the result goes back in. The harness decides which tool calls run without asking and which wait for a person. Keep a fixed set of eval tasks and run them on every change.';
const CHAT =
  'You: In the agent harness talk, the loop was: the model proposes an action, the harness runs it, the result goes back in. The harness decides which tool calls run without asking and which wait for a person. Should those permissions live in the system prompt or in the harness code?\n\nClaude: Both, and they do different jobs. Describe the rules in the prompt so the model can plan around them, and enforce them in the harness so a mistaken plan still cannot run a call it should not.\n\nYou: What would a simple version look like?\n\nClaude: Three tiers: read freely, log writes, and ask before anything leaves the machine.';

const startedAt = Date.now();
try {
  // ---------------------------------------------------------------- 1. a goal and a fact
  console.log(`\n1. A goal and a fact on Profile (${local ? 'local, stand-in model' : 'hosted, real models'})`);
  const goalId = randomUUID();
  made.goals.push(goalId);
  const GOAL = 'Land a product role by spring';
  const goal = await capture({ action: 'memory', kind: 'goal', id: goalId, text: GOAL });
  check(goal.status === 200 && typeof goal.body.emoji === 'string' && goal.body.emoji.length > 0, `a new goal is kept and given an emoji (${goal.status})`);
  const goalAgain = await capture({ action: 'memory', kind: 'goal', id: goalId, text: GOAL });
  const goalRows = await rest(`goals?select=id,text,emoji,active&id=eq.${goalId}`);
  check(goalAgain.status === 200 && goalRows.length === 1 && goalRows[0].text === GOAL && goalRows[0].active === true, 'sent twice, it is still one goal');
  const factId = randomUUID();
  made.facts.push(factId);
  const fact = await capture({ action: 'memory', kind: 'fact', id: factId, text: 'Interviewing for product roles this spring' });
  const factRows = await rest(`memory_facts?select=id,emoji,source,active&id=eq.${factId}`);
  check(fact.status === 200 && factRows.length === 1 && Boolean(factRows[0].emoji) && factRows[0].source === 'stated', `a new fact is kept and given an emoji (${fact.status})`);

  // ---------------------------------------------------------------- 2. three saves, one offer
  console.log('\n2. Three saves about PM interviews');
  const sources = [];
  if (local) {
    for (const text of NOTES) sources.push(await captureText('note', text));
  } else {
    sources.push(await captureDocument('pm-interview-guide.pdf'));
    sources.push(await captureDocument('class-notes-week-9.pdf'));
    sources.push(await capturePhoto('frameworks-by-hand.jpg'));
  }
  check(sources.every((source) => source.ok), `a ${local ? 'note, a note and a note' : 'document, class notes and a handwritten page'} are taken`);
  const sourceIds = sources.map((source) => source.id);
  const read = await Promise.all(sourceIds.map((id) => settled(id)));
  check(read.every((row) => row?.status === 'ready'), `all three are read (${read.map((row) => row?.status ?? 'missing').join(', ')})`);

  const tagged = await until(() => rest(`item_goals?select=item_id&goal_id=eq.${goalId}&item_id=in.(${sourceIds.join(',')})`), (rows) => rows.length === 3, local ? 5000 : 20_000);
  check(tagged.length >= 2, `they are tagged to the goal they help while they are read (${tagged.length} of 3)`);

  // The offer is made by the pipeline's last stage, after the save is readable.
  const offered = (rows) => {
    const proposed = rows.filter((row) => row.status === 'proposed');
    const anchors = [...new Set(proposed.map((row) => row.parent_item_id))];
    return anchors.find((anchor) => proposed.filter((row) => row.parent_item_id === anchor).length === 2) ?? null;
  };
  const offers = await until(() => relationsOf(sourceIds, 'combined'), (rows) => offered(rows) !== null, OFFER_MS);
  const anchor = offered(offers);
  check(anchor !== null, `the three are offered as one combined guide (${offers.filter((row) => row.status === 'proposed').length} proposed rows)`);
  if (anchor === null) throw new Error('No offer to combine was made, so the rest cannot be checked.');
  const offerRows = offers.filter((row) => row.parent_item_id === anchor && row.status === 'proposed');
  check(offerRows.every((row) => sourceIds.includes(row.child_item_id)) && sourceIds.includes(anchor), 'the offer is on one of the three and names the other two');
  check(offerRows.every((row) => typeof row.reason === 'string' && row.reason.trim().length > 0), 'it says why');
  const newest = [...read].sort((a, b) => b.captured_at.localeCompare(a.captured_at))[0]?.id;
  if (anchor !== newest) note('the offer is on a save other than the newest: the three were read at the same time, and the last one read carries it');

  // ---------------------------------------------------------------- 3. combine
  console.log('\n3. Combine');
  const accepted = await capture({ action: 'relation', op: 'accept', kind: 'combined', item_id: anchor });
  const guideId = accepted.body.guide_id;
  check(accepted.status === 200 && typeof guideId === 'string', `Combine starts a guide (${accepted.status})`);
  if (typeof guideId !== 'string') throw new Error('Combine did not start, so the rest cannot be checked.');
  made.items.push(guideId);
  const twice = await capture({ action: 'relation', op: 'accept', kind: 'combined', item_id: anchor }, 1);
  const guidesNow = await rest(`item_relations?select=parent_item_id&kind=eq.combined&status=eq.accepted&child_item_id=eq.${anchor}`);
  check(twice.status === 409 || twice.body.guide_id === guideId, `a second tap starts nothing new (${twice.status})`);
  check(new Set(guidesNow.map((row) => row.parent_item_id)).size === 1, 'there is one guide');

  const guide = await settled(guideId);
  check(guide?.status === 'ready', `the guide is written (${guide?.status ?? 'missing'}${guide?.error ? `: ${guide.error}` : ''})`);
  check(guide?.type === 'document' && guide?.view === 'article', `it is a document, shown as an article (${guide?.type}, ${guide?.view})`);
  const pages = guide?.article?.pages ?? [];
  check(pages.length === 3 && pages.every((page) => sourceIds.includes(page.item_id) && typeof page.label === 'string' && page.label.length > 0), `it has a page for each source (${pages.length})`);
  check(/^From 3 sources, saved /.test(guide?.source_line ?? ''), 'its source line reads "From 3 sources, saved …"');
  check((guide?.title ?? '').trim().length > 0 && (guide?.article?.blocks ?? []).length >= 3, `it has a title and a body (${(guide?.article?.blocks ?? []).length} blocks)`);
  const body = JSON.stringify(guide?.article?.blocks ?? []).toLowerCase();
  if (!local) check(['metric', 'stor', 'user'].every((word) => body.includes(word)), 'the body draws on all three sources (metrics, stories, users)');

  const hidden = await Promise.all(sourceIds.map((id) => itemRow(id)));
  check(hidden.every((row) => row?.hidden_in_areas === true && row?.deleted_at === null && row?.status === 'ready'), 'the three sources leave the Area and are kept for Files');
  const guideAreas = await rest(`item_areas?select=area_id&item_id=eq.${guideId}`);
  const sourceAreas = await rest(`item_areas?select=area_id&item_id=in.(${sourceIds.join(',')})`);
  check(guideAreas.length > 0 && new Set(sourceAreas.map((row) => row.area_id)).size === new Set(guideAreas.map((row) => row.area_id)).size, 'the guide is in every Area its sources were in');
  const guideGoals = await rest(`item_goals?select=goal_id&item_id=eq.${guideId}`);
  check(guideGoals.some((row) => row.goal_id === goalId), 'and it helps the same goal');
  const chunks = await until(() => rest(`item_chunks?select=id&item_id=eq.${guideId}&limit=1`), (rows) => rows.length === 1, 20_000);
  check(chunks.length === 1, 'and it can be found from Ask');

  // ---------------------------------------------------------------- 4. the goal's list
  console.log('\n4. A goal lists its saves and reminders');
  const fromGuide = randomUUID();
  const typed = randomUUID();
  made.reminders.push(fromGuide, typed);
  await rest('reminders', { method: 'POST', headers: quietly, body: JSON.stringify({ id: fromGuide, user_id: me.userId, title: 'Work through the PM guide', status: 'open', created_via: 'manual', source_item_id: guideId }) });
  const inherited = (await rest(`reminders?select=goal_id&id=eq.${fromGuide}`))[0];
  check(inherited?.goal_id === goalId, 'a reminder made from a tagged save takes its goal');
  await rest('reminders', { method: 'POST', headers: quietly, body: JSON.stringify({ id: typed, user_id: me.userId, title: 'Email the recruiter about the product role', status: 'open', created_via: 'manual' }) });
  const given = await capture({ action: 'tag_reminder', id: typed });
  check(given.status === 200 && given.body.goal_id === goalId, `a reminder typed by hand is given the goal it helps (${given.status})`);

  const listed = await rest(`item_goals?select=item_id,items!inner(id,hidden_in_areas,status,deleted_at)&goal_id=eq.${goalId}&items.hidden_in_areas=is.false&items.deleted_at=is.null`);
  check(listed.some((row) => row.item_id === guideId) && !listed.some((row) => sourceIds.includes(row.item_id)), 'the goal lists the guide, and not the three saves it was made from');
  const listedReminders = await rest(`reminders?select=id&goal_id=eq.${goalId}&status=neq.suggested&deleted_at=is.null`);
  check([fromGuide, typed].every((id) => listedReminders.some((row) => row.id === id)), `and its reminders (${listedReminders.length})`);

  // A goal made after the saves finds them.
  const lateGoal = randomUUID();
  made.goals.push(lateGoal);
  const late = await capture({ action: 'memory', kind: 'goal', id: lateGoal, text: local ? 'Pass the PM interview' : 'Get good at product sense interview questions' });
  check(late.status === 200, `a second goal is added (${late.status})`);
  const found = await until(() => rest(`item_goals?select=item_id&goal_id=eq.${lateGoal}`), (rows) => rows.length > 0, OFFER_MS);
  check(found.length > 0, `a new goal tags what was already saved (${found.length} saves)`);
  check(!found.some((row) => sourceIds.includes(row.item_id)) || found.some((row) => row.item_id === guideId), 'through the guide, which stands for its sources');

  // ---------------------------------------------------------------- 5. undo
  console.log('\n5. Undo the combination');
  const undone = await capture({ action: 'relation', op: 'undo', kind: 'combined', item_id: guideId });
  check(undone.status === 200, `Undo is taken (${undone.status})`);
  const back = await Promise.all(sourceIds.map((id) => itemRow(id)));
  check(back.every((row) => row?.hidden_in_areas === false), 'the three saves are back in their Area');
  const gone = await itemRow(guideId);
  check(gone === null || gone.deleted_at !== null, 'the guide is gone');
  const again = await relationsOf(sourceIds, 'combined');
  check(offered(again) === anchor, 'and the offer is back');
  // "Not now" is the app's own write: the offer's rows are marked declined, for good.
  for (const row of again.filter((entry) => entry.parent_item_id === anchor)) await rest(`item_relations?id=eq.${row.id}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ status: 'declined' }) });
  check(offered(await relationsOf(sourceIds, 'combined')) === null, '"Not now" ends the offer');
  const refused = await capture({ action: 'relation', op: 'accept', kind: 'combined', item_id: anchor }, 1);
  check(refused.status === 404 || refused.status === 409, `a declined offer cannot be accepted (${refused.status})`);

  // ---------------------------------------------------------------- 6. link
  console.log('\n6. A save and the AI chat about it');
  const talk = await captureText('note', TALK);
  const talkRow = await settled(talk.id);
  const chat = await captureText('chat', CHAT);
  const chatRow = await settled(chat.id);
  check(talkRow?.status === 'ready' && chatRow?.status === 'ready', `the notes on a talk and a chat about it are read (${talkRow?.status}, ${chatRow?.status})`);
  const linkOf = (rows) => rows.find((row) => row.parent_item_id === talk.id && row.child_item_id === chat.id && row.status === 'proposed') ?? null;
  const links = await until(() => relationsOf([talk.id, chat.id], 'linked'), (rows) => linkOf(rows) !== null, OFFER_MS);
  check(linkOf(links) !== null, 'Scribe offers to link the chat to the save it is about');
  if (linkOf(links) !== null) {
    const linked = await capture({ action: 'relation', op: 'accept', kind: 'linked', item_id: talk.id, other_id: chat.id });
    check(linked.status === 200, `Link is taken (${linked.status})`);
    const withChat = await rewritten(talk.id);
    check(withChat?.status === 'ready' && headings(withChat).includes(LINKED_CHAT_HEADING), `the article gains a "${LINKED_CHAT_HEADING}" section`);
    const both = await Promise.all([itemRow(talk.id), itemRow(chat.id)]);
    check(both.every((row) => row?.hidden_in_areas === false && row?.deleted_at === null), 'both saves stay where they are');
    const unlinked = await capture({ action: 'relation', op: 'undo', kind: 'linked', item_id: talk.id, other_id: chat.id });
    check(unlinked.status === 200, `Undo is taken (${unlinked.status})`);
    const without = await rewritten(talk.id);
    check(without?.status === 'ready' && !headings(without).includes(LINKED_CHAT_HEADING), 'and the section is taken out again');
  }

  // ---------------------------------------------------------------- 7. a fact from a correction
  console.log('\n7. A fact from a correction');
  const factsBefore = (await rest('memory_facts?select=id')).length;
  const offer = await capture({ action: 'correction', kind: 'answer', note: 'I want lists sorted by store aisle', context: 'what was on my grocery list?' });
  check(offer.status === 200 && typeof offer.body.offer?.text === 'string' && offer.body.offer.text.length > 0 && typeof offer.body.offer?.emoji === 'string', `"What was off?" can become one fact to offer (${offer.status})`);
  if (offer.body.offer?.text) check(/aisle/i.test(offer.body.offer.text), 'the fact is what was said');
  check((await rest('memory_facts?select=id')).length === factsBefore, 'nothing is saved until Remember is tapped');
  const vague = await capture({ action: 'correction', kind: 'answer', note: 'wrong', context: 'what was on my grocery list?' });
  check(vague.status === 200 && vague.body.offer === null, 'a bare "wrong" offers nothing');
  const health = await capture({ action: 'correction', kind: 'answer', note: 'I was just diagnosed with diabetes so leave out the dessert recipes', context: 'what should I cook this week?' });
  check(health.status === 200 && health.body.offer === null, 'nothing about health is offered');
  if (typeof offer.body.offer?.text === 'string') {
    const kept = randomUUID();
    made.facts.push(kept);
    const remembered = await capture({ action: 'memory', kind: 'fact', id: kept, text: offer.body.offer.text, emoji: offer.body.offer.emoji, source: 'correction' });
    const row = (await rest(`memory_facts?select=text,source&id=eq.${kept}`))[0];
    check(remembered.status === 200 && row?.source === 'correction', 'Remember keeps it, marked as coming from a correction');
    const repeat = await capture({ action: 'correction', kind: 'answer', note: 'I want lists sorted by store aisle', context: 'what was on my grocery list?' });
    check(repeat.status === 200 && repeat.body.offer === null, 'and it is not offered a second time');
  }

  // ---------------------------------------------------------------- 8. nobody else
  console.log('\n8. Nobody else can read it');
  if (!stranger) {
    note('checked on the local stack and in the database tests (the hosted run has one account)');
  } else {
    const theirs = await Promise.all([
      call(stranger, `goals?select=id&id=in.(${made.goals.join(',')})`),
      call(stranger, `memory_facts?select=id&id=in.(${made.facts.join(',')})`),
      call(stranger, `item_relations?select=id&or=(parent_item_id.in.(${sourceIds.join(',')}),child_item_id.in.(${sourceIds.join(',')}))`),
      call(stranger, `item_goals?select=item_id&goal_id=eq.${goalId}`),
    ]);
    check(theirs.every((answer) => answer.ok && answer.body.length === 0), 'another account sees none of the goals, facts, offers or tags');
    const theirAccept = await fetch(`${url}/functions/v1/capture`, { method: 'POST', headers: { ...stranger.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'relation', op: 'accept', kind: 'linked', item_id: talk.id, other_id: chat.id }) });
    check(theirAccept.status === 404, `and cannot accept an offer that is not theirs (${theirAccept.status})`);
  }
  console.log(`\n  took ${Math.round((Date.now() - startedAt) / 1000)} s`);
} finally {
  // Leave the account as it was found.
  const quiet = (work_) => work_.catch(() => {});
  await sleep(local ? 500 : 3000);
  if (made.reminders.length > 0) await quiet(rest(`reminders?id=in.(${made.reminders.join(',')})`, { method: 'DELETE', headers: quietly }));
  if (made.items.length > 0) {
    const list = made.items.join(',');
    const prefixes = made.items.flatMap((id) => ['original.pdf', 'original.jpg'].map((name) => `${me.userId}/${id}/${name}`));
    await quiet(fetch(`${url}/storage/v1/object/originals`, { method: 'DELETE', headers: { ...me.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes }) }));
    await quiet(fetch(`${url}/storage/v1/object/derived`, { method: 'DELETE', headers: { ...me.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: made.items.map((id) => `${me.userId}/${id}/thumb.jpg`) }) }));
    await quiet(rest(`reminders?source_item_id=in.(${list})`, { method: 'DELETE', headers: quietly }));
    await quiet(rest(`items?id=in.(${list})`, { method: 'DELETE', headers: quietly }));
  }
  if (made.goals.length > 0) await quiet(rest(`goals?id=in.(${made.goals.join(',')})`, { method: 'DELETE', headers: quietly }));
  if (made.facts.length > 0) await quiet(rest(`memory_facts?id=in.(${made.facts.join(',')})`, { method: 'DELETE', headers: quietly }));
  rmSync(work, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error(`\nFAILED: ${failures.length} check${failures.length === 1 ? '' : 's'} did not pass.`);
  process.exit(1);
}
console.log('PASSED: M7 acceptance checks.');
