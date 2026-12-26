// M4 "Done when" checks that need the server, made the way the app makes them (PRD section 15):
//
//   * completing a weekly repeat keeps the finished occurrence and moves the reminder on, in one
//     step, and sending the same completion twice changes nothing;
//   * nobody else can complete, read or move a person's reminder;
//   * "remind me every Monday at 7am to …" in Ask stores a weekly rule (hosted, real model);
//   * with "Suggest reminders from captures" off, a capture suggests none.
//
//   node scripts/acceptance-m4.mjs --local     the local stack and the stand-in model
//   node scripts/acceptance-m4.mjs             the hosted project and the real models
//
// The hosted run signs in as the test account in .acceptance-account.local (gitignored) and removes
// everything it made: reminders, the conversation and the save. Nothing it reads is printed.
// What only a phone can show (the alert itself, its buttons, the lists) is in the screen tests and
// the hand walkthrough.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { assertLocal, localStack } from './local-stack.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const local = process.argv.includes('--local');
const READY_BUDGET_MS = local ? 30_000 : 120_000;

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
const anonymous = { apikey: key, Authorization: `Bearer ${key}` };
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const region = local ? null : (process.env.SCRIBE_FN_REGION ?? 'us-east-2');
const fnHeaders = { ...me.headers, 'Content-Type': 'application/json', ...(region ? { 'x-region': region } : {}) };

/** A REST call as `who`. Never throws: the status is part of what is checked. */
async function call(who, path, init = {}) {
  const response = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...who, 'Content-Type': 'application/json', ...init.headers } });
  const body = await response.json().catch(() => null);
  return { status: response.status, ok: response.ok, body };
}
const rest = async (path, init = {}) => {
  const answer = await call(me.headers, path, init);
  if (!answer.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]} failed with ${answer.status}`);
  return answer.body;
};
const advance = (who, id, next, completion) => call(who, 'rpc/advance_reminder', { method: 'POST', body: JSON.stringify({ p_id: id, p_next: next, p_completion: completion }) });

// ------------------------------------------------------------------ days
const pad = (value) => String(value).padStart(2, '0');
const iso = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const weekdayOf = (day) => new Date(`${day}T12:00:00Z`).getUTCDay();
/** The first Monday after today, and the Thursday and Monday after it. */
const monday = (() => {
  const date = new Date();
  do date.setDate(date.getDate() + 1);
  while (date.getDay() !== 1);
  return iso(date);
})();
const plus = (day, days) => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const thursday = plus(monday, 3);
const nextMonday = plus(monday, 7);

// ------------------------------------------------------------------ asking (as the app does)
async function ask(conversation, text) {
  const result = { status: 0, text: '', cards: [], error: null };
  const response = await fetch(`${url}/functions/v1/chat`, {
    method: 'POST',
    headers: { ...fnHeaders, Accept: 'text/event-stream' },
    body: JSON.stringify({ action: 'send', conversation_id: conversation, message: { id: randomUUID(), text }, chips: [], timezone }),
  });
  result.status = response.status;
  if (!response.ok) {
    result.error = await response.text().catch(() => '');
    return result;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      let chunk;
      try {
        chunk = JSON.parse(line.slice(5).trim());
      } catch {
        continue;
      }
      if (chunk.type === 'text-delta') result.text += chunk.delta;
      if (chunk.type === 'data-card') result.cards.push(chunk.data);
      if (chunk.type === 'error') result.error = chunk.errorText ?? 'error';
    }
  }
  return result;
}

const made = { reminders: [], conversations: [], items: [] };
let settingsBefore = null;

try {
  console.log(`Signed in. ${local ? 'Local stack, stand-in model.' : 'Hosted project, real models.'}\n`);

  // ---------------------------------------------------------------- a weekly repeat moves on
  console.log('A weekly repeat (Monday and Thursday), completed on Monday');
  const weekly = randomUUID();
  made.reminders.push(weekly);
  const RULE = 'FREQ=WEEKLY;BYDAY=MO,TH';
  await rest('reminders', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ id: weekly, title: 'Acceptance: push day', due_date: monday, due_time: '07:00', repeat_rule: RULE, flagged: true, status: 'open', created_via: 'manual' }),
  });
  const [area] = await rest('areas?select=id&deleted_at=is.null&limit=1').catch(() => []);
  if (area) await rest('reminder_areas', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ reminder_id: weekly, area_id: area.id }) });

  const firstDone = randomUUID();
  made.reminders.push(firstDone);
  const moved = await advance(me.headers, weekly, thursday, firstDone);
  check(moved.status === 200 && moved.body === true, `advance_reminder answers true (${moved.status})`);
  let [row] = await rest(`reminders?select=due_date,due_time,repeat_rule,status,snoozed_until&id=eq.${weekly}`);
  check(row?.due_date === thursday && row.status === 'open' && row.repeat_rule === RULE, `the reminder is now due on Thursday (${row?.due_date}) and still repeats`);
  check(weekdayOf(row?.due_date ?? monday) === 4, 'that day is a Thursday');
  let [copy] = await rest(`reminders?select=title,due_date,due_time,repeat_rule,status,flagged,completed_at,reminder_areas(area_id)&id=eq.${firstDone}`);
  check(copy?.status === 'done' && copy.due_date === monday && copy.repeat_rule === null && Boolean(copy.completed_at), 'Monday’s occurrence is kept as done, with no rule of its own');
  check(copy?.title === 'Acceptance: push day' && copy.flagged === true && String(copy.due_time).startsWith('07:00'), 'the finished one has the same title, time and flag');
  if (area) check(copy?.reminder_areas?.length === 1 && copy.reminder_areas[0].area_id === area.id, 'and the same Area');
  else note('this account has no Area, so the Area copy is not checked here (the database tests check it)');

  console.log('The same completion sent again');
  const again = await advance(me.headers, weekly, thursday, firstDone);
  [row] = await rest(`reminders?select=due_date&id=eq.${weekly}`);
  const copies = await rest(`reminders?select=id&title=eq.${encodeURIComponent('Acceptance: push day')}&status=eq.done`);
  check(again.status === 200 && again.body === true && row.due_date === thursday && copies.length === 1, 'answers true and changes nothing (one finished copy, still Thursday)');

  console.log('Thursday’s, then the Undo the app makes');
  const secondDone = randomUUID();
  made.reminders.push(secondDone);
  const on = await advance(me.headers, weekly, nextMonday, secondDone);
  [row] = await rest(`reminders?select=due_date&id=eq.${weekly}`);
  check(on.body === true && row.due_date === nextMonday && weekdayOf(row.due_date) === 1, `Thursday’s completion moves it to the next Monday (${row.due_date})`);
  // Undo: the finished copy goes and the day comes back (src/lib/reminders.ts).
  await rest(`reminders?id=eq.${secondDone}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  await rest(`reminders?id=eq.${weekly}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ due_date: thursday }) });
  [row] = await rest(`reminders?select=due_date&id=eq.${weekly}`);
  const gone = await rest(`reminders?select=id&id=eq.${secondDone}`);
  check(row.due_date === thursday && gone.length === 0, 'Undo puts Thursday back and removes the finished copy');

  console.log('What the function refuses');
  const backwards = await advance(me.headers, weekly, monday, randomUUID());
  check(backwards.status === 400, `a next day that is not later (${backwards.status})`);
  const once = randomUUID();
  made.reminders.push(once);
  await rest('reminders', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ id: once, title: 'Acceptance: once', due_date: monday, status: 'open', created_via: 'manual' }) });
  const notRepeating = await advance(me.headers, once, thursday, randomUUID());
  check(notRepeating.status === 400, `a reminder that does not repeat (${notRepeating.status})`);

  // ---------------------------------------------------------------- nobody else
  console.log('Somebody else');
  const anonAdvance = await advance(anonymous, weekly, nextMonday, randomUUID());
  check(anonAdvance.status === 401 || anonAdvance.status === 403 || anonAdvance.status === 404, `without signing in, advance_reminder is refused (${anonAdvance.status})`);
  const anonRead = await call(anonymous, `reminders?select=id&id=eq.${weekly}`);
  check(!anonRead.ok || (Array.isArray(anonRead.body) && anonRead.body.length === 0), `and the reminder cannot be read (${anonRead.status})`);
  if (stranger) {
    const theirs = await advance(stranger.headers, weekly, nextMonday, randomUUID());
    check(theirs.status === 200 && theirs.body === false, 'another person’s call answers false');
    const seen = await call(stranger.headers, `reminders?select=id&id=in.(${weekly},${firstDone})`);
    check(seen.ok && seen.body.length === 0, 'and they can read neither the reminder nor its finished copy');
    const changed = await call(stranger.headers, `reminders?id=eq.${weekly}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ title: 'Taken' }) });
    check(Array.isArray(changed.body) && changed.body.length === 0, 'nor change it');
    [row] = await rest(`reminders?select=due_date,title&id=eq.${weekly}`);
    check(row.due_date === thursday && row.title === 'Acceptance: push day', 'the reminder is as it was');
  } else {
    note('one test account on hosted: the second-person checks run locally and in the database tests');
  }

  // ---------------------------------------------------------------- Ask sets a repeat
  if (local) {
    note('the stand-in model sets no repeats; “every Monday” is checked on hosted and in the function tests');
  } else {
    console.log('“remind me every Monday at 7am to do push day”');
    const conversation = randomUUID();
    made.conversations.push(conversation);
    const answer = await ask(conversation, 'remind me every Monday at 7am to do push day');
    const card = answer.cards.find((entry) => entry.kind === 'reminder');
    check(answer.status === 200 && Boolean(card), `the reminder card is shown (${answer.status}${answer.error ? `, ${String(answer.error).slice(0, 80)}` : ''})`);
    if (card) {
      made.reminders.push(card.reminder_id);
      const [asked] = await rest(`reminders?select=due_date,due_time,repeat_rule,created_via,status&id=eq.${card.reminder_id}`);
      check(asked?.repeat_rule === 'FREQ=WEEKLY;BYDAY=MO', `its rule is weekly on Monday (${asked?.repeat_rule ?? 'none'})`);
      check(Boolean(asked?.due_date) && weekdayOf(asked.due_date) === 1 && asked.due_date >= iso(new Date()), `it starts on a Monday that has not passed (${asked?.due_date})`);
      check(String(asked?.due_time).startsWith('07:00') && asked.created_via === 'chat' && asked.status === 'open', 'at 7:00 AM, open, made in chat');

      console.log('“make that Mondays and Thursdays”');
      const change = await ask(conversation, 'make that Mondays and Thursdays');
      const [changed] = await rest(`reminders?select=repeat_rule,due_date&id=eq.${card.reminder_id}`);
      check(change.status === 200 && changed?.repeat_rule === 'FREQ=WEEKLY;BYDAY=MO,TH', `the rule becomes Monday and Thursday (${changed?.repeat_rule ?? 'none'})`);
      const others = await rest(`reminders?select=id&created_via=eq.chat&id=neq.${card.reminder_id}&created_at=gte.${new Date(Date.now() - 120_000).toISOString()}`);
      made.reminders.push(...others.map((entry) => entry.id));
      check(others.length === 0, 'and no second reminder was made for it');
    }
  }

  // ---------------------------------------------------------------- suggestions off
  console.log('“Suggest reminders from captures” off');
  const [profile] = await rest(`profiles?select=settings&id=eq.${me.userId}`);
  settingsBefore = profile.settings ?? {};
  await rest(`profiles?id=eq.${me.userId}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ settings: { ...settingsBefore, suggestions_on: false } }) });
  const item = randomUUID();
  made.items.push(item);
  const captured = await fetch(`${url}/functions/v1/capture`, {
    method: 'POST',
    headers: fnHeaders,
    body: JSON.stringify({ action: 'create', id: item, captured_at: new Date().toISOString(), timezone, type: 'note', text: 'Dentist appointment on Friday at 3pm. Bring the insurance card.' }),
  });
  const card = await captured.json().catch(() => ({}));
  check(captured.status === 200 && !card.reminder, `the card after a capture suggests no reminder (${captured.status})`);
  const started = Date.now();
  for (;;) {
    const [saved] = await rest(`items?select=status&id=eq.${item}`);
    if (saved && (saved.status === 'ready' || saved.status === 'failed')) break;
    if (Date.now() - started > READY_BUDGET_MS) break;
    await sleep(local ? 250 : 1500);
  }
  const suggested = await rest(`reminders?select=id&source_item_id=eq.${item}`);
  check(suggested.length === 0, 'and none is stored for the save once it has been read');
  console.log('');
} finally {
  // Leave the account as it was found.
  const quiet = (work) => work.catch(() => {});
  if (settingsBefore) await quiet(rest(`profiles?id=eq.${me.userId}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ settings: settingsBefore }) }));
  if (made.items.length > 0) {
    await quiet(rest(`reminders?source_item_id=in.(${made.items.join(',')})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }));
    await quiet(rest(`items?id=in.(${made.items.join(',')})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }));
  }
  if (made.reminders.length > 0) await quiet(rest(`reminders?id=in.(${made.reminders.join(',')})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }));
  if (made.conversations.length > 0) {
    await quiet(rest(`messages?conversation_id=in.(${made.conversations.join(',')})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }));
    await quiet(rest(`conversations?id=in.(${made.conversations.join(',')})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }));
  }
}

if (failures.length > 0) {
  console.error(`\nFAILED: ${failures.length} check${failures.length === 1 ? '' : 's'} did not pass.`);
  process.exit(1);
}
console.log('PASSED: M4 acceptance checks.');
