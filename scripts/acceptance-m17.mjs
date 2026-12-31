// M17 checks that need the server (the plan is in the M17 section of docs/DEVIATIONS.md):
//
//   1. the share card's Send names a new Area: the person's own Area is made (or the one of that
//      name they have is used) and the save goes there, and the card is given every live Area;
//   2. the share card's Cancel takes back the save it just made, with the reminder Scribe
//      suggested for it, and reaches nothing the app made;
//   3. hosted only: with Thai chosen in Profile, an English note comes back with a Thai title and
//      summary, a Thai reminder and a Thai name for a new Area when Scribe proposes them, and Ask
//      answers an English question in Thai. The local stand-in model writes no language.
//
//   node scripts/acceptance-m17.mjs --local     the local stack, the stand-in model
//   node scripts/acceptance-m17.mjs             the hosted project, once `capture`, `chat` and the workers are deployed
//
// The hosted run signs in as the test account in .acceptance-account.local (gitignored), puts its
// language back as it was, and removes everything it made: saves, Areas, the device row, the
// conversation. No token and nothing that is read is printed. What only a phone can show (the
// card itself, its buttons and lists) is in docs/verify/m17.md.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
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
/** Thai letters: at least a third of the letters in the text, so a name or a link inside it does not count against it. */
const THAI = /[\u0E00-\u0E7F]/g;
const LETTERS = /[\p{L}]/gu;
const isThai = (text) => {
  if (typeof text !== 'string' || !text.trim()) return false;
  const thai = (text.match(THAI) ?? []).length;
  const letters = (text.match(LETTERS) ?? []).length;
  return thai > 0 && thai >= letters / 3;
};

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
const asCard = (token) => ({ apikey: key, Authorization: `Bearer ${key}`, 'x-capture-token': token });
const linkBody = (id, address) => ({ action: 'create', id, captured_at: new Date().toISOString(), timezone, type: 'article', url: address });

function newToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: createHash('sha256').update(token).digest('hex') };
}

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

/** One question in a conversation of its own, as the app reads the stream: the answer's words. */
async function ask(text, conversationId) {
  const response = await fetch(`${url}/functions/v1/chat`, {
    method: 'POST',
    headers: { ...me.headers, 'Content-Type': 'application/json', Accept: 'text/event-stream', ...regionHeader },
    body: JSON.stringify({ action: 'send', conversation_id: conversationId, message: { id: randomUUID(), text }, chips: [], timezone }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    return { status: response.status, words: '' };
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let words = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      try {
        const chunk = JSON.parse(line.slice(5).trim());
        if (chunk.type === 'text-delta' && typeof chunk.delta === 'string') words += chunk.delta;
      } catch {
        // [DONE] and keep-alives
      }
    }
  }
  return { status: response.status, words };
}

const made = { items: [], areas: [], devices: [], conversations: [] };
let settingsBefore;

try {
  console.log(`Signed in. ${local ? 'Local stack, stand-in model.' : 'Hosted project, real model.'}\n`);
  const live = await rest('areas?select=id,name,emoji&deleted_at=is.null&order=sort.asc,created_at.asc');
  if (live.length < 1) throw new Error('the account needs at least one Area');

  const mine = newToken();
  const device = await rest('devices', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ capture_token_hash: mine.hash }) });
  const deviceId = device?.[0]?.id;
  if (!deviceId) throw new Error('could not register a capture token');
  made.devices.push(deviceId);
  const card = asCard(mine.token);
  const stamp = randomBytes(3).toString('hex');

  // ---------------------------------------------------------------- 1. Send with a new Area
  console.log('1. The share card’s Send names a new Area');
  const shared = randomUUID();
  made.items.push(shared);
  const created = await capture(card, linkBody(shared, `https://example.com/m17-${stamp}`));
  check(created.status === 200, `the card saves a link (${created.status})`);
  const given = Array.isArray(created.body.areas) ? created.body.areas : null;
  check(given !== null && given.length === live.length && given.every((area, index) => area.id === live[index].id && area.name === live[index].name), 'the card is given every live Area, in order');
  check(given !== null && given.every((area) => Object.keys(area).sort().join() === 'emoji,id,name'), 'and only their id, name and emoji');
  const app = await capture(asApp(), linkBody(randomUUID(), `https://example.com/m17-app-${stamp}`));
  made.items.push(app.body.id ?? '');
  check(app.status === 200 && !('areas' in app.body), 'the app’s own answer has no list of Areas');

  const name = `M17 check ${stamp}`;
  const settle = await capture(card, { action: 'share_settle', id: shared, area_ids: [live[0].id], note: null, new_area_name: `  ${name} `, new_area_emoji: '🧪' });
  check(settle.status === 200, `Send with a new Area is taken (${settle.status})`);
  const newArea = settle.body.new_area_id ? (await rest(`areas?select=id,name,emoji,created_by,deleted_at&id=eq.${settle.body.new_area_id}`))[0] : null;
  if (newArea) made.areas.push(newArea.id);
  check(newArea?.name === name && newArea?.emoji === '🧪' && newArea?.created_by === 'user', 'the person’s own Area is made, with the name and emoji from the card');
  const filed = (await itemOf(shared))?.item_areas ?? [];
  check(
    // The one chosen keeps who put it there first: Scribe, when it had filed the link there already.
    filed.length === 2 && filed.some((row) => row.area_id === newArea?.id && row.assigned_by === 'user') && filed.some((row) => row.area_id === live[0].id),
    'the save is in the new Area, put there by the person, and in the one chosen',
  );
  const again = await capture(card, { action: 'share_settle', id: shared, area_ids: [], note: null, new_area_name: name.toLowerCase() });
  const count = (await rest(`areas?select=id&deleted_at=is.null&name=ilike.${encodeURIComponent(name)}`)).length;
  check(again.status === 200 && again.body.new_area_id === newArea?.id && count === 1, 'the same name again is that Area: nothing new is made');
  const long = await capture(card, { action: 'share_settle', id: shared, area_ids: [], note: null, new_area_name: 'x'.repeat(61) });
  check(long.status === 400, `a name longer than an Area’s may be is refused (${long.status})`);
  console.log('');

  // ---------------------------------------------------------------- 2. Cancel
  console.log('2. The share card’s Cancel takes the save back');
  const cancelled = randomUUID();
  made.items.push(cancelled);
  const kept = await capture(card, linkBody(cancelled, `https://example.com/m17-cancel-${stamp}`));
  check(kept.status === 200, `the card saves a link (${kept.status})`);
  const suggestion = randomUUID();
  await rest('reminders', { method: 'POST', headers: quietly, body: JSON.stringify({ id: suggestion, title: 'M17 suggested', status: 'suggested', source_item_id: cancelled, created_via: 'suggestion' }) });
  const cancel = await capture(card, { action: 'share_cancel', id: cancelled });
  check(cancel.status === 200 && cancel.body.cancelled === true, `Cancel is taken (${cancel.status})`);
  check(Boolean((await itemOf(cancelled))?.deleted_at), 'the save is gone');
  const reminder = (await rest(`reminders?select=deleted_at&id=eq.${suggestion}`))[0];
  check(Boolean(reminder?.deleted_at), 'and so is the reminder Scribe suggested for it');
  const twice = await capture(card, { action: 'share_cancel', id: cancelled });
  check(twice.status === 200 && twice.body.cancelled === true, 'sent again, it gives the same answer');
  const appMade = await capture(card, { action: 'share_cancel', id: app.body.id });
  check(appMade.status === 409 && !(await itemOf(app.body.id))?.deleted_at, `a save the app made is out of the card’s reach (${appMade.status})`);
  console.log('');

  // ---------------------------------------------------------------- 3. Language
  console.log('3. Scribe writes in the language chosen in Profile');
  if (local) {
    note('the stand-in model writes no language: the prompts are checked by the unit and function tests, and the words on hosted');
  } else {
    settingsBefore = (await rest(`profiles?select=settings&id=eq.${me.userId}`))[0]?.settings ?? {};
    await rest(`profiles?id=eq.${me.userId}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ settings: { ...settingsBefore, language: 'th' } }) });
    const thai = randomUUID();
    made.items.push(thai);
    const words = 'Beekeeping course notes: inspect the hive every nine days in spring, look for queen cells, and order a new smoker before Saturday the 9th.';
    const noted = await capture(asApp(), { action: 'create', id: thai, captured_at: new Date().toISOString(), timezone, type: 'note', text: words });
    check(noted.status === 200, `an English note is saved (${noted.status})`);
    const read = await settled(thai);
    check(read?.status === 'ready', 'and read');
    check(isThai(read?.title), 'its title is in Thai');
    check(isThai(read?.dek), 'its summary is in Thai');
    const proposed = noted.body.triage?.new_area?.name ?? null;
    if (proposed) check(isThai(proposed), 'the new Area Scribe proposes has a Thai name');
    else note('Scribe proposed no new Area for this note (it fitted one the account has)');
    const offered = noted.body.reminder?.title ?? null;
    if (offered) check(isThai(offered), 'the reminder it suggests is in Thai');
    else note('Scribe suggested no reminder for this note');
    // Areas the pipeline made for it are this run's to remove.
    const homes = (await itemOf(thai))?.item_areas ?? [];
    for (const row of homes) {
      const area = (await rest(`areas?select=id,created_by,created_at&id=eq.${row.area_id}`))[0];
      if (area?.created_by === 'ai' && Date.parse(area.created_at) > Date.now() - 10 * 60_000) made.areas.push(area.id);
    }

    const conversation = randomUUID();
    made.conversations.push(conversation);
    const answer = await ask('What should I remember about looking after a beehive?', conversation);
    check(answer.status === 200 && isThai(answer.words), 'Ask answers an English question in Thai');
  }
  console.log('');
} finally {
  const quiet = (work) => work.catch(() => {});
  if (settingsBefore) await quiet(rest(`profiles?id=eq.${me.userId}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ settings: settingsBefore }) }));
  // A save still being read would be written to after it is gone: give the reader a moment first.
  if (!local) await Promise.all(made.items.filter(Boolean).map((id) => quiet(settled(id))));
  const items = made.items.filter(Boolean);
  if (items.length > 0) {
    const list = items.join(',');
    await quiet(rest(`reminders?source_item_id=in.(${list})`, { method: 'DELETE', headers: quietly }));
    await quiet(rest(`corrections?item_id=in.(${list})`, { method: 'DELETE', headers: quietly }));
    await quiet(rest(`items?id=in.(${list})`, { method: 'DELETE', headers: quietly }));
  }
  if (made.areas.length > 0) await quiet(rest(`areas?id=in.(${made.areas.join(',')})`, { method: 'DELETE', headers: quietly }));
  if (made.conversations.length > 0) await quiet(rest(`conversations?id=in.(${made.conversations.join(',')})`, { method: 'DELETE', headers: quietly }));
  if (made.devices.length > 0) await quiet(rest(`devices?id=in.(${made.devices.join(',')})`, { method: 'DELETE', headers: quietly }));
}

if (failures.length > 0) {
  console.error(`\nFAILED: ${failures.length} check${failures.length === 1 ? '' : 's'} did not pass.`);
  process.exit(1);
}
console.log('PASSED: M17 acceptance checks.');
