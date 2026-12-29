// M9 "Done when" checks that need the server, made the way the app makes them (PRD sections 14 and 15):
//
//   * the day's limits: with 99 captures counted, one more is kept and the next is refused, with
//     nothing saved; a recording cannot start once the day has its eight hours;
//   * a note that names a day gets a suggested reminder, and the worker tells the person's phone
//     about it once (on hosted, through the Expo push service: a made-up phone comes back as
//     not registered and is forgotten);
//   * "Delete account and data" followed by Undo leaves the account whole;
//   * without Undo the account goes: its rows, its files in all four buckets and its sign-in,
//     while another person's data stays.
//
//   node scripts/acceptance-m9.mjs --local     the local stack, the stand-in model
//   node scripts/acceptance-m9.mjs             the hosted project, real models and the Expo push service
//
// The local run needs the functions and the worker (`npm run functions:local`, `npm run worker:local`).
// Each run makes three accounts of its own (`m9-<run>-day@scribe.test`, `…-phone@…` and
// `…-leaver@…`) with passwords made here and kept in memory only, and removes them when it ends.
// The alert has an account to itself: any other save of the same person that names a day would
// tell the same made-up phone first, and the phone is forgotten the first time it is told. The project's
// secret key is read from the Supabase CLI in memory, as scripts/make-acceptance-account.mjs
// does, and is never printed or stored. Nothing a model wrote is printed.
// What only a phone can show (the toast, the sign-in screen with Undo, the alert's buttons) is in the screen tests.
import { execFile } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { CAPTURES_PER_DAY, RECORDING_SECONDS_PER_DAY } from '../supabase/functions/_shared/shared/usage.ts';
import { assertLocal, localStack } from './local-stack.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const local = process.argv.includes('--local');
const PROJECT_REF = 'thasvikhncxkztmxtqgd';
const BUCKETS = ['originals', 'derived', 'covers', 'audio'];
const READY_MS = local ? 60_000 : 3 * 60_000;
/** The Undo has twenty seconds on the server (workers/src/pipeline/account.ts); the rest is the queue and the purge. */
const GRACE_MS = 20_000;
const GONE_MS = local ? 60_000 : 3 * 60_000;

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

async function hostedSecretKey() {
  let stdout;
  try {
    ({ stdout } = await promisify(execFile)('supabase', ['projects', 'api-keys', `--remote=${PROJECT_REF}`, '--reveal', '-o', 'json'], { maxBuffer: 4 * 1024 * 1024 }));
  } catch (error) {
    throw new Error(`supabase projects api-keys failed (${error.code ?? 'error'})`);
  }
  const keys = JSON.parse(stdout);
  const secret = Array.isArray(keys) ? keys.find((entry) => entry.type === 'secret' && entry.name === 'default')?.api_key : undefined;
  if (!secret || !secret.startsWith('sb_secret_')) throw new Error("the Supabase CLI did not return the project's default secret key");
  return secret;
}

let url, key, secret;
if (local) {
  ({ url, publishableKey: key, secretKey: secret } = localStack());
  assertLocal(url);
} else {
  const app = envFile('.env.local');
  url = app.EXPO_PUBLIC_SUPABASE_URL;
  key = app.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error('.env.local needs EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  if (new URL(url).hostname !== `${PROJECT_REF}.supabase.co`) throw new Error('.env.local does not name the scribe project');
  secret = await hostedSecretKey();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const failures = [];
const check = (ok, label) => {
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${label}`);
  if (!ok) failures.push(label);
};
const note = (label) => console.log(`  note ${label}`);
const seconds = (ms) => `${Math.round(ms / 1000)} s`;
const run = Date.now().toString(36);
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const region = local ? null : (process.env.SCRIBE_FN_REGION ?? 'us-east-2');
/** The day the server counts against: today where this person is. */
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date());

// ------------------------------------------------------------------ the server's own hands
const serverHeaders = { apikey: secret, Authorization: `Bearer ${secret}` };
/** Only the status is reported: an answer could repeat what was sent. */
async function server(path, init = {}) {
  const response = await fetch(`${url}${path}`, { ...init, headers: { ...serverHeaders, 'Content-Type': 'application/json', ...init.headers } });
  const body = await response.json().catch(() => null);
  return { status: response.status, ok: response.ok, body };
}
async function must(path, init = {}) {
  const answer = await server(path, init);
  if (!answer.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]} failed with ${answer.status}`);
  return answer.body;
}
const quietly = { Prefer: 'return=minimal' };

async function makeAccount(name) {
  const email = `m9-${run}-${name}@scribe.test`;
  const password = randomBytes(24).toString('base64url');
  const made = await must('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { display_name: 'Acceptance' } }) });
  return { id: made.id, email, password };
}
async function signIn(who) {
  const response = await fetch(`${url}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: who.email, password: who.password }) });
  if (!response.ok) return { status: response.status, headers: null };
  const session = await response.json();
  return { status: 200, userId: session.user.id, headers: { apikey: key, Authorization: `Bearer ${session.access_token}` } };
}
/** Every file under a person's folder in one bucket, however deep. */
async function filesOf(bucket, userId) {
  const found = [];
  const folders = [userId];
  while (folders.length > 0) {
    const prefix = folders.pop();
    const listed = await must(`/storage/v1/object/list/${bucket}`, { method: 'POST', body: JSON.stringify({ prefix: `${prefix}/`, limit: 1000 }) });
    for (const entry of listed ?? []) (entry.id ? found : folders).push(`${prefix}/${entry.name}`);
  }
  return found;
}
async function removeAccount(who) {
  if (!who) return;
  for (const bucket of BUCKETS) {
    const paths = await filesOf(bucket, who.id).catch(() => []);
    if (paths.length > 0) await server(`/storage/v1/object/${bucket}`, { method: 'DELETE', body: JSON.stringify({ prefixes: paths }) });
  }
  await server(`/auth/v1/admin/users/${who.id}`, { method: 'DELETE' });
}
const setUsage = (userId, counts) =>
  must('/rest/v1/usage_daily?on_conflict=user_id,day', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ user_id: userId, day: today(), captures: 0, recording_seconds: 0, ...counts }) });
const usageOf = async (userId) => (await must(`/rest/v1/usage_daily?select=captures,recording_seconds&user_id=eq.${userId}&day=eq.${today()}`))[0] ?? { captures: 0, recording_seconds: 0 };

// ------------------------------------------------------------------ what the phone sends
async function rest(who, path, init = {}) {
  const response = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...who.headers, 'Content-Type': 'application/json', ...init.headers } });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]} failed with ${response.status}`);
  return body;
}
/** A call the phone would send again after a dropped connection or a busy server. A refusal is an answer. */
async function fn(who, name, body, tries = 4) {
  let answer = { status: 0, body: {} };
  for (let attempt = 0; attempt < tries; attempt++) {
    answer = await fetch(`${url}/functions/v1/${name}`, { method: 'POST', headers: { ...who.headers, 'Content-Type': 'application/json', ...(region ? { 'x-region': region } : {}) }, body: JSON.stringify(body) })
      .then(async (response) => ({ status: response.status, body: await response.json().catch(() => ({})) }))
      .catch(() => ({ status: 0, body: {} }));
    if (answer.status !== 0 && answer.status < 500) return answer;
    await sleep(1500 * (attempt + 1));
  }
  return answer;
}
const captureNote = (who, id, text) => fn(who, 'capture', { action: 'create', id, captured_at: new Date().toISOString(), timezone, type: 'note', text });
async function until(read, done, budget) {
  const started = Date.now();
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() - started > budget) return value;
    await sleep(local ? 500 : 3000);
  }
}
const itemOf = async (who, id) => (await rest(who, `items?select=id,status,error&id=eq.${id}`))[0] ?? null;
const settled = (who, id) => until(() => itemOf(who, id), (row) => row?.status === 'ready' || row?.status === 'failed', READY_MS);

// A one-pixel PNG and a few bytes of sound: enough to be a file in each bucket.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const FILES = [
  ['originals', 'original.png', PNG, 'image/png'],
  ['derived', 'thumb.png', PNG, 'image/png'],
  ['covers', 'cover.png', PNG, 'image/png'],
  ['audio', 'segment-0.m4a', Buffer.alloc(64, 1), 'audio/mp4'],
];
async function putFile(bucket, path, bytes, type) {
  const response = await fetch(`${url}/storage/v1/object/${bucket}/${path}`, { method: 'POST', headers: { ...serverHeaders, 'Content-Type': type, 'x-upsert': 'true' }, body: bytes });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`upload to ${bucket} failed with ${response.status}`);
}

let day = null;
let phone = null;
let leaver = null;
const startedAt = Date.now();
try {
  day = await makeAccount('day');
  phone = await makeAccount('phone');
  leaver = await makeAccount('leaver');
  const me = await signIn(day);
  if (!me.headers) throw new Error(`sign-in failed with ${me.status}`);
  const owner = await signIn(phone);
  if (!owner.headers) throw new Error(`sign-in failed with ${owner.status}`);
  await rest(owner, 'areas', { method: 'POST', headers: quietly, body: JSON.stringify({ name: 'Fun', emoji: '🎈', sort: 0, created_by: 'user' }) });
  await rest(me, 'areas', { method: 'POST', headers: quietly, body: JSON.stringify([{ name: 'Fun', emoji: '🎈', sort: 0, created_by: 'user' }, { name: 'School', emoji: '🎓', sort: 1, created_by: 'user' }]) });
  console.log(`Three accounts made for this run. ${local ? 'Local stack, stand-in model.' : 'Hosted project, real models and the Expo push service.'}\n`);

  // ---------------------------------------------------------------- 1. the capture limit
  console.log(`1. The day's ${CAPTURES_PER_DAY} captures`);
  await setUsage(day.id, { captures: CAPTURES_PER_DAY - 1 });
  const last = randomUUID();
  const lastAnswer = await captureNote(me, last, 'Return the library books before the weekend.');
  check(lastAnswer.status === 200, `capture ${CAPTURES_PER_DAY} of the day is kept (${lastAnswer.status})`);
  const over = randomUUID();
  const overAnswer = await captureNote(me, over, 'One more thought, after the limit.');
  check(overAnswer.status === 429 && overAnswer.body.error === 'limit' && overAnswer.body.limit === 'captures', `the next one is refused as the captures limit (${overAnswer.status}, ${overAnswer.body.limit ?? overAnswer.body.error ?? 'no reason'})`);
  check((await itemOf(me, over)) === null, 'nothing was saved for the refused capture');
  check((await itemOf(me, last)) !== null, 'the one before it is still there');
  const again = await captureNote(me, over, 'One more thought, after the limit.');
  check(again.status === 429, `sent again, it is refused again (${again.status})`);
  const counted = await usageOf(day.id);
  check(counted.captures === CAPTURES_PER_DAY, `the day stands at ${CAPTURES_PER_DAY} (${counted.captures})`);

  // ---------------------------------------------------------------- 2. the recording limit
  console.log(`\n2. The day's ${RECORDING_SECONDS_PER_DAY / 3600} hours of recording`);
  await setUsage(day.id, { captures: 3, recording_seconds: RECORDING_SECONDS_PER_DAY });
  const refused = randomUUID();
  const start = (id) => fn(me, 'capture', { action: 'record_start', id, captured_at: new Date().toISOString(), timezone, title: 'Recording' });
  const refusedAnswer = await start(refused);
  check(refusedAnswer.status === 429 && refusedAnswer.body.limit === 'recording', `a recording cannot start (${refusedAnswer.status}, ${refusedAnswer.body.limit ?? refusedAnswer.body.error ?? 'no reason'})`);
  check((await itemOf(me, refused)) === null, 'nothing was saved for it');
  check((await usageOf(day.id)).captures === 3, 'and it was not counted as a capture');
  await setUsage(day.id, { captures: 3, recording_seconds: RECORDING_SECONDS_PER_DAY - 60 });
  const allowed = randomUUID();
  const allowedAnswer = await start(allowed);
  check(allowedAnswer.status === 200 && allowedAnswer.body.status === 'recording', `with a minute left, one starts (${allowedAnswer.status})`);
  // Put away as the app does when a recording is thrown out before anything was said.
  await rest(me, `items?id=eq.${allowed}`, { method: 'DELETE', headers: quietly }).catch(() => {});

  // ---------------------------------------------------------------- 3. the alert for a suggested reminder
  console.log('\n3. A suggested reminder, and the alert for it');
  // A phone that does not exist, in the shape of a real one: the push service answers that it is not registered.
  const token = `ExponentPushToken[${randomBytes(16).toString('base64url').slice(0, 22)}]`;
  const [device] = await rest(owner, 'devices', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ capture_token_hash: createHash('sha256').update(randomBytes(32)).digest('hex'), push_token: token }) });
  const hotpot = randomUUID();
  const hotpotAnswer = await captureNote(owner, hotpot, 'Hot pot Saturday. I am hosting six people at mine, so I need to buy broth, greens and thin-sliced beef before then.');
  check(hotpotAnswer.status === 200, `the note is kept (${hotpotAnswer.status})`);
  const ready = await settled(owner, hotpot);
  check(ready?.status === 'ready', `and read (${ready?.status}${ready?.error ? `, ${ready.error}` : ''})`);
  const suggestionOf = async () => (await rest(owner, `reminders?select=id,status,due_date,alerted_at&source_item_id=eq.${hotpot}&deleted_at=is.null`))[0] ?? null;
  const stagesOf = async () => await rest(owner, `job_log?select=stage,status&item_id=eq.${hotpot}`);
  const alertRow = (rows) => rows.find((row) => row.stage === 'alert');
  // The alert comes just after the save is ready. The local worker has no push service, so there it sends nothing.
  const stages = await until(stagesOf, (rows) => local || ['done', 'failed'].includes(alertRow(rows)?.status), READY_MS);
  const suggestion = await suggestionOf();
  check(suggestion?.status === 'suggested' && Boolean(suggestion?.due_date), `it has a suggested reminder with a day (${suggestion?.status ?? 'none'})`);
  if (local) {
    note('the local worker has no push service, so nothing is sent here; the worker tests and the hosted run cover the send');
    check(suggestion?.alerted_at === null && !alertRow(stages), 'nothing is marked as told');
  } else {
    check(alertRow(stages)?.status === 'done', `the alert was handed to the push service (${alertRow(stages)?.status ?? 'no row'})`);
    check(Boolean(suggestion?.alerted_at), 'the suggestion is marked as told');
    if (!alertRow(stages) || !suggestion?.alerted_at) {
      // What the save's log and its reminders hold, to tell a step that never ran from one whose row was not written.
      const all = await rest(owner, `reminders?select=status,alerted_at,deleted_at&source_item_id=eq.${hotpot}`);
      note(`the save's log: ${stages.map((row) => `${row.stage} ${row.status}`).join(', ') || 'empty'}`);
      note(`its reminders: ${all.map((row) => `${row.status}${row.alerted_at ? ', told' : ', not told'}${row.deleted_at ? ', removed' : ''}`).join('; ') || 'none'}`);
    }
    const [after] = await rest(owner, `devices?select=push_token&id=eq.${device.id}`);
    check(after?.push_token === null, 'Expo answered that the made-up phone is not registered, and it was forgotten');
    await sleep(5000);
    check((await stagesOf()).filter((row) => row.stage === 'alert').length === 1, 'once, not twice');
  }

  // ---------------------------------------------------------------- 4. delete account, then Undo
  console.log('\n4. Delete account and data, then Undo');
  const them = await signIn(leaver);
  if (!them.headers) throw new Error(`sign-in failed with ${them.status}`);
  const [area] = await rest(them, 'areas', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ name: 'Keepsakes', emoji: '🎁', sort: 0, created_by: 'user' }) });
  const kept = randomUUID();
  const keptAnswer = await captureNote(them, kept, 'A note worth keeping: the spare key is with the neighbours at number 12.');
  check(keptAnswer.status === 200 && (await settled(them, kept))?.status === 'ready', 'the account has an Area and a save');
  await rest(them, 'devices', { method: 'POST', headers: quietly, body: JSON.stringify({ capture_token_hash: createHash('sha256').update(randomBytes(32)).digest('hex') }) });
  for (const [bucket, name, bytes, type] of FILES) await putFile(bucket, `${leaver.id}/${kept}/${name}`, bytes, type);
  const before = await Promise.all(BUCKETS.map((bucket) => filesOf(bucket, leaver.id)));
  check(before.every((list) => list.length >= 1), 'and a file in each of the four buckets');

  const stampOf = async () => (await must(`/rest/v1/profiles?select=delete_requested_at&id=eq.${leaver.id}`))[0]?.delete_requested_at ?? null;
  const left = await fn(them, 'account', { action: 'leave' });
  check(left.status === 200 && left.body.status === 'leaving', `the request is taken (${left.status})`);
  check((await stampOf()) !== null, 'and stamped on the profile');
  const undone = await fn(them, 'account', { action: 'keep' });
  check(undone.status === 200 && undone.body.status === 'kept', `Undo is taken (${undone.status})`);
  check((await stampOf()) === null, 'and the stamp is off');
  // Longer than the Undo has: the job comes round, finds nothing asked for, and leaves everything.
  const jobsOf = async () => await must(`/rest/v1/job_log?select=status&stage=eq.account&user_id=eq.${leaver.id}`);
  const firstJob = await until(jobsOf, (rows) => rows.length > 0 && rows.every((row) => row.status === 'done' || row.status === 'failed'), GRACE_MS + GONE_MS);
  check(firstJob.length === 1 && firstJob[0].status === 'done', `the job came round and finished (${firstJob.map((row) => row.status).join(', ') || 'no row'})`);
  const still = await signIn(leaver);
  check(still.status === 200, `the account still signs in (${still.status})`);
  const [areasLeft, itemsLeft, filesLeft] = await Promise.all([rest(them, `areas?select=id&id=eq.${area.id}`), rest(them, `items?select=id&id=eq.${kept}`), Promise.all(BUCKETS.map((bucket) => filesOf(bucket, leaver.id)))]);
  // On hosted the new Area is given a painted cover meanwhile, so there can be more files than before, never fewer.
  const allThere = before.every((list, at) => list.every((path) => filesLeft[at].includes(path)));
  check(
    areasLeft.length === 1 && itemsLeft.length === 1 && allThere,
    `with its Area, its save and every file it had (${areasLeft.length} Area, ${itemsLeft.length} save, files ${filesLeft.map((list, at) => `${BUCKETS[at]} ${list.length} of ${before[at].length}`).join(', ')})`,
  );

  // ---------------------------------------------------------------- 5. delete account for good
  console.log('\n5. Delete account and data, no Undo');
  const leftAt = Date.now();
  const gone = await fn(them, 'account', { action: 'leave' });
  check(gone.status === 200 && gone.body.status === 'leaving', `the request is taken (${gone.status})`);
  const lookup = await until(() => server(`/auth/v1/admin/users/${leaver.id}`), (answer) => answer.status === 404, GRACE_MS + GONE_MS);
  const took = Date.now() - leftAt;
  check(lookup.status === 404, `the account is gone after ${seconds(took)} (${lookup.status})`);
  if (lookup.status === 404) check(took >= GRACE_MS - 2000, `not before the Undo had its ${GRACE_MS / 1000} s`);
  const rows = await Promise.all(['profiles?select=id&id', 'areas?select=id&user_id', 'items?select=id&user_id', 'reminders?select=id&user_id', 'devices?select=id&user_id', 'usage_daily?select=day&user_id'].map((query) => must(`/rest/v1/${query}=eq.${leaver.id}`)));
  check(rows.every((list) => list.length === 0), 'no row of it is left: profile, Areas, saves, reminders, phones, usage');
  const files = await Promise.all(BUCKETS.map((bucket) => filesOf(bucket, leaver.id)));
  check(files.every((list) => list.length === 0), `no file of it is left in ${BUCKETS.join(', ')}`);
  const back = await signIn(leaver);
  check(back.status === 400, `the old password no longer signs in (${back.status})`);
  const stale = await fetch(`${url}/rest/v1/areas?select=id`, { headers: them.headers });
  const staleRows = stale.ok ? await stale.json() : [];
  check(staleRows.length === 0, 'and the session it had reads nothing');
  const job = await until(() => must('/rest/v1/job_log?select=status,user_id&stage=eq.account&order=created_at.desc&limit=1'), (list) => list[0]?.status === 'done', 20_000);
  check(job[0]?.status === 'done' && job[0]?.user_id === null, 'the job is on record as done, with no name on it');
  const [mine, theirs] = await Promise.all([rest(me, `items?select=id&id=eq.${last}`), rest(owner, `items?select=id&id=eq.${hotpot}`)]);
  check(mine.length === 1 && theirs.length === 1 && (await signIn(day)).status === 200, "the other accounts' saves and sign-in are untouched");
} finally {
  // Every account goes, however the run ended. The leaver is usually gone already.
  await removeAccount(day).catch(() => {});
  await removeAccount(phone).catch(() => {});
  await removeAccount(leaver).catch(() => {});
}

console.log(`\n${seconds(Date.now() - startedAt)} in all.`);
if (failures.length > 0) {
  console.error(`FAILED: ${failures.length} check${failures.length === 1 ? '' : 's'} did not pass.`);
  process.exit(1);
}
console.log('PASSED: M9 acceptance checks.');
