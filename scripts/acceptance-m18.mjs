// M18 checks that need the server (the plan is in the M18 section of docs/DEVIATIONS.md):
//
//   1. the Reminder tile: what was said becomes open reminders at once, each with a day and a time,
//      a repeat when one was said, several from one sentence, and no save in the library;
//   2. suggestions, fewer and sharper: the synthetic saves in fixtures/m18/reminder-cases.json. Bait,
//      how-tos, friction logs, screenshots of Scribe, wish lists, routines and a reminder the person
//      already has get none; a booking, an RSVP, a bill and a spoken request get one, with a day and
//      a time, and the repeat that was asked for;
//   3. Ask edits a save: "add a section on …" on a note adds it to the write-up, keeps the words
//      before in item_revisions, and Undo puts them back exactly, once.
//
//   node scripts/acceptance-m18.mjs --local     the local stack, the stand-in model (model judgement is noted, not checked)
//   node scripts/acceptance-m18.mjs             the hosted project, once the migration, `capture`, `chat` and the workers are deployed
//
// The hosted run signs in as the test account in .acceptance-account.local (gitignored) and removes
// everything it made: saves, reminders, the conversation. No token and nothing that is read is printed.
// Run the hosted one three times in a row: section 2 is the real model's judgement.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { assertLocal, localStack } from './local-stack.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const local = process.argv.includes('--local');
const READY_BUDGET_MS = local ? 40_000 : 240_000;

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

let url, key, email, password;
if (local) {
  ({ url, publishableKey: key } = localStack());
  assertLocal(url);
  const { users } = JSON.parse(readFileSync(root + 'supabase/local/test-users.json', 'utf8'));
  ({ email, password } = users.find((user) => user.key === 'owner'));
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

async function signIn() {
  const response = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new Error(`sign-in failed with ${response.status}`);
  const session = await response.json();
  return { userId: session.user.id, headers: { apikey: key, Authorization: `Bearer ${session.access_token}` } };
}
const me = await signIn();
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const region = local ? null : (process.env.SCRIBE_FN_REGION ?? 'us-east-2');
const regionHeader = region ? { 'x-region': region } : {};
const quietly = { Prefer: 'return=minimal' };

async function rest(path, init = {}) {
  const response = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...me.headers, 'Content-Type': 'application/json', ...init.headers } });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]} failed with ${response.status}`);
  return body;
}

async function capture(headers, body) {
  const response = await fetch(`${url}/functions/v1/capture`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...regionHeader, ...headers }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}
const asApp = () => me.headers;

const ITEM = 'id,status,title,dek,deleted_at,triage,item_areas(area_id,assigned_by)';
const itemOf = async (id) => (await rest(`items?select=${ITEM}&id=eq.${id}`))[0] ?? null;
async function settled(id) {
  const started = Date.now();
  for (;;) {
    const row = await itemOf(id);
    if (row && (row.status === 'ready' || row.status === 'failed')) return row;
    if (Date.now() - started > READY_BUDGET_MS) return row ?? null;
    await sleep(local ? 500 : 3000);
  }
}

const made = { items: [], reminders: [], conversations: [] };
const cases = JSON.parse(readFileSync(root + 'fixtures/m18/reminder-cases.json', 'utf8')).cases;
/** Local: the stand-in model only knows a few of these cases; the rest are printed, not checked. */
const STAND_IN_KNOWS = new Set(['bait-comment-word', 'spoken-recurring-gym']);
const judge = (id, ok, label) => (local && !STAND_IN_KNOWS.has(id) ? note(`${ok ? 'as hoped' : 'not as hoped'}: ${label}`) : check(ok, label));
const noteBody = (id, text) => ({ action: 'create', id, captured_at: new Date().toISOString(), timezone, type: 'note', text });
const suggestionsOf = (id) => rest(`reminders?select=id,title,due_date,due_time,repeat_rule,status&source_item_id=eq.${id}&status=eq.suggested&deleted_at=is.null`);

try {
  console.log(`Signed in. ${local ? 'Local stack, stand-in model.' : 'Hosted project, real model.'}\n`);

  // ---------------------------------------------------------------- 1. the Reminder tile
  console.log('1. The Reminder tile');
  const itemsBefore = (await rest('items?select=id&deleted_at=is.null')).length;
  const spoken = async (text) => {
    const answer = await capture(asApp(), { action: 'reminder_spoken', text, timezone });
    for (const row of answer.body?.reminders ?? []) made.reminders.push(row.id);
    return answer;
  };
  const gym = await spoken('gym every day except Sunday at 7am');
  const gymRow = gym.body?.reminders?.[0];
  check(gym.status === 200 && gym.body?.found === true && gym.body.reminders.length === 1, `"gym every day except Sunday at 7am" makes one reminder (${gym.status})`);
  check(gymRow?.repeat_rule === 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA', `it repeats Monday to Saturday (${gymRow?.repeat_rule})`);
  check(gymRow?.due_time?.slice(0, 5) === '07:00' && Boolean(gymRow?.due_date), 'at 7 AM, from a day');
  const stored = gymRow ? (await rest(`reminders?select=status,created_via&id=eq.${gymRow.id}`))[0] : null;
  check(stored?.status === 'open' && stored?.created_via === 'spoken', 'it is open, and says it was spoken');

  const two = await spoken('call mom Sunday at 6 and pay rent on the 1st');
  check(two.status === 200 && two.body?.reminders?.length === 2, `one sentence with two asks makes two reminders (${two.body?.reminders?.length})`);
  check((two.body?.reminders ?? []).every((row) => row.due_date && row.due_time), 'each with a day and a time');

  const milk = await spoken('buy milk');
  const milkRow = milk.body?.reminders?.[0];
  check(milk.status === 200 && milk.body?.reminders?.length === 1 && Boolean(milkRow?.due_date && milkRow?.due_time), 'nothing said about when: still a day and a time');

  const nothing = await spoken('the weather is nice today');
  check(nothing.status === 200 && nothing.body?.found === false && nothing.body.reminders.length === 0, 'words with no reminder in them make none');
  check((await rest('items?select=id&deleted_at=is.null')).length === itemsBefore, 'and none of it is a save in the library');
  // Section 2 has a spoken gym reminder too: with these still open it would be a duplicate, rightly dropped.
  await rest(`reminders?id=in.(${made.reminders.join(',')})`, { method: 'DELETE', headers: quietly });
  made.reminders.length = 0;
  console.log('');

  // ---------------------------------------------------------------- 2. suggestions
  console.log(`2. Suggestions, ${cases.length} synthetic saves`);
  const ids = new Map();
  for (const one of cases) {
    for (const title of one.existing_reminders ?? []) {
      const row = await rest('reminders', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ title, status: 'open', created_via: 'manual' }) });
      if (row?.[0]?.id) made.reminders.push(row[0].id);
    }
  }
  await Promise.all(
    cases.map(async (one) => {
      const id = randomUUID();
      ids.set(one.id, id);
      made.items.push(id);
      const text = one.note ? `${one.text}\n\n${one.note}` : one.text;
      const answer = await capture(asApp(), noteBody(id, text));
      if (answer.status !== 200) check(false, `${one.id}: saved (${answer.status})`);
    }),
  );
  await Promise.all(cases.map((one) => settled(ids.get(one.id))));
  for (const one of cases) {
    const found = await suggestionsOf(ids.get(one.id));
    if (one.expect === 'none') {
      judge(one.id, found.length === 0, `${one.id}: no suggestion${found.length ? ` (got "${found[0].title}")` : ''}`);
    } else {
      const first = found[0];
      judge(one.id, found.length === 1, `${one.id}: one suggestion${first ? ` ("${first.title}")` : ''}`);
      if (first) check(Boolean(first.due_date && first.due_time), `${one.id}: it has a day and a time`);
      if (one.expect.repeat) judge(one.id, first?.repeat_rule === one.expect.repeat, `${one.id}: it repeats ${one.expect.repeat} (${first?.repeat_rule ?? 'none'})`);
    }
  }
  console.log('');

  // ---------------------------------------------------------------- 3. Ask edits a save
  console.log('3. Ask edits a save, and Undo');
  const noteId = randomUUID();
  made.items.push(noteId);
  await capture(asApp(), noteBody(noteId, 'Sourdough starter care. Feed it twice a day with equal weights of flour and water. Keep it at room temperature, around 24 degrees. Discard half before each feed. It is ready to bake with when it doubles within six hours and smells sweet and sour. In the fridge it only needs a feed once a week.'));
  const ready = await settled(noteId);
  check(ready?.status === 'ready', 'the save is read');
  const before = (await rest(`items?select=title,dek,article,text_edited&id=eq.${noteId}`))[0];
  const conversation = randomUUID();
  made.conversations.push(conversation);
  const chip = { kind: 'item', id: noteId, label: (before?.title ?? 'This save').slice(0, 120) };
  const response = await fetch(`${url}/functions/v1/chat`, {
    method: 'POST',
    headers: { ...me.headers, 'Content-Type': 'application/json', Accept: 'text/event-stream', ...regionHeader },
    body: JSON.stringify({ action: 'send', conversation_id: conversation, message: { id: randomUUID(), text: 'Add a section on keeping it in the fridge.' }, chips: [chip], timezone }),
  });
  const stream = await response.text();
  check(response.ok && /"kind":"edit"/.test(stream), `Ask answers with an Edited card (${response.status})`);
  const after = (await rest(`items?select=article,text_edited&id=eq.${noteId}`))[0];
  const blocksBefore = JSON.stringify(before?.article?.blocks ?? []);
  check(JSON.stringify(after?.article?.blocks ?? []) !== blocksBefore && (after?.article?.blocks?.length ?? 0) > (before?.article?.blocks?.length ?? 0) && after?.text_edited === true, 'the write-up has a new section, and the save says it was edited');
  const revision = (await rest(`item_revisions?select=id,before,undone_at&item_id=eq.${noteId}&order=created_at.desc`))[0];
  check(JSON.stringify(revision?.before?.article?.blocks ?? null) === blocksBefore, 'the words before are kept');
  const undo = revision ? await capture(asApp(), { action: 'revision_undo', revision_id: revision.id }) : { status: 0 };
  check(undo.status === 200, `Undo (${undo.status})`);
  const restored = (await rest(`items?select=dek,article&id=eq.${noteId}`))[0];
  check(restored?.dek === before?.dek && JSON.stringify(restored?.article?.blocks ?? []) === blocksBefore, 'puts the save back exactly');
  const again = revision ? await capture(asApp(), { action: 'revision_undo', revision_id: revision.id }) : { status: 0 };
  const still = (await rest(`items?select=article&id=eq.${noteId}`))[0];
  check(again.body?.status === 'undone' && JSON.stringify(still?.article?.blocks ?? []) === blocksBefore, `a second Undo only says it is undone, and changes nothing (${again.status})`);
  console.log('');
} finally {
  const quiet = (work) => work.catch(() => {});
  if (!local) await Promise.all(made.items.filter(Boolean).map((id) => quiet(settled(id))));
  const items = made.items.filter(Boolean);
  if (items.length > 0) {
    const list = items.join(',');
    await quiet(rest(`reminders?source_item_id=in.(${list})`, { method: 'DELETE', headers: quietly }));
    await quiet(rest(`item_revisions?item_id=in.(${list})`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ undone_at: new Date().toISOString() }) }));
    await quiet(rest(`items?id=in.(${list})`, { method: 'DELETE', headers: quietly }));
  }
  if (made.reminders.length > 0) await quiet(rest(`reminders?id=in.(${made.reminders.join(',')})`, { method: 'DELETE', headers: quietly }));
  if (made.conversations.length > 0) await quiet(rest(`conversations?id=in.(${made.conversations.join(',')})`, { method: 'DELETE', headers: quietly }));
}

if (failures.length > 0) {
  console.error(`\nFAILED: ${failures.length} check${failures.length === 1 ? '' : 's'} did not pass.`);
  process.exit(1);
}
console.log('PASSED: M18 acceptance checks.');
