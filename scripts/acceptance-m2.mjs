// M2 "Done when" checks, driven the way the app drives them (PRD section 15):
//
//   * a grocery screenshot is read as a checkable list;
//   * a pasted AI chat is read as a thread, with the turns as pasted;
//   * a flyer is read as an event with a start time;
//   * the first save in a new Area paints its cover, and the picture can be opened;
//   * a changed context note rewrites the save and keeps a headline the person edited.
//
//   node scripts/acceptance-m2.mjs --local     the local stack and the stand-in models
//   node scripts/acceptance-m2.mjs             the hosted project and the real models (paints one cover)
//
// The hosted run signs in as the test account in .acceptance-account.local (gitignored):
//   SCRIBE_TEST_EMAIL=...   SCRIBE_TEST_PASSWORD=...
// and reads the project address and publishable key from .env.local. Nothing it reads is printed.
// Everything it creates is removed again at the end.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLocal, localStack } from './local-stack.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const local = process.argv.includes('--local');
const READY_BUDGET_MS = local ? 30_000 : 90_000;
const COVER_BUDGET_MS = local ? 30_000 : 240_000;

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
  const owner = JSON.parse(readFileSync(root + 'supabase/local/test-users.json', 'utf8')).users.find((user) => user.key === 'owner');
  ({ email, password } = owner);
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

// ------------------------------------------------------------------ session
const signIn = await fetch(`${url}/auth/v1/token?grant_type=password`, {
  method: 'POST',
  headers: { apikey: key, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password }),
});
if (!signIn.ok) throw new Error(`sign-in failed with ${signIn.status}`);
const session = await signIn.json();
const userId = session.user.id;
const auth = { apikey: key, Authorization: `Bearer ${session.access_token}` };
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

const rest = async (path, init = {}) => {
  const response = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...auth, 'Content-Type': 'application/json', ...init.headers } });
  if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]} failed with ${response.status}`);
  return response.status === 204 || init.headers?.Prefer === 'return=minimal' ? null : response.json();
};
const region = local ? null : (process.env.SCRIBE_FN_REGION ?? 'us-east-2');
const capture = async (body) => {
  const response = await fetch(`${url}/functions/v1/capture`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json', ...(region ? { 'x-region': region } : {}) }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json().catch(() => ({})) };
};
const upload = async (bucket, path, bytes) => {
  const response = await fetch(`${url}/storage/v1/object/${bucket}/${path}`, { method: 'POST', headers: { ...auth, 'Content-Type': 'image/jpeg', 'x-upsert': 'true' }, body: bytes });
  if (!response.ok) throw new Error(`upload to ${bucket} failed with ${response.status}`);
};

// ------------------------------------------------------------------ the phone's part: convert on device
const work = mkdtempSync(join(tmpdir(), 'scribe-acceptance-'));
/** What the app does before sending: a JPEG original, a 256 px thumbnail and a small picture for triage. */
function prepare(fixture) {
  const source = `${root}fixtures/${fixture}`;
  const name = fixture.replaceAll('/', '-');
  const out = (suffix) => join(work, `${name}.${suffix}.jpg`);
  const sips = (args, target) => execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', ...args, source, '--out', target], { stdio: 'ignore' });
  sips([], out('original'));
  sips(['-Z', '256'], out('thumb'));
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '60', '-Z', '640', source, '--out', out('triage')], { stdio: 'ignore' });
  const size = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', out('original')], { encoding: 'utf8' });
  return {
    original: readFileSync(out('original')),
    thumb: readFileSync(out('thumb')),
    triage: readFileSync(out('triage')).toString('base64'),
    width: Number(size.match(/pixelWidth: (\d+)/)[1]),
    height: Number(size.match(/pixelHeight: (\d+)/)[1]),
  };
}

const created = [];
const madeAreas = [];

/** One image capture, as the app sends it: create and the uploads together, then `uploaded`. */
async function captureImage(fixture, type) {
  const file = prepare(fixture);
  const id = randomUUID();
  created.push(id);
  const [answer] = await Promise.all([
    capture({
      action: 'create',
      id,
      captured_at: new Date().toISOString(),
      timezone,
      type,
      original: { name: fixture.split('/').pop(), mime: 'image/jpeg', bytes: file.original.length, width: file.width, height: file.height },
      triage_image: file.triage,
    }),
    upload('originals', `${userId}/${id}/original.jpg`, file.original),
    upload('derived', `${userId}/${id}/thumb.jpg`, file.thumb),
  ]);
  const queued = await capture({ action: 'uploaded', id });
  return { id, ok: answer.status === 200 && queued.status === 200 };
}

/** Typed or pasted words: a note or an AI chat. */
async function captureText(type, text, areaIds) {
  const id = randomUUID();
  created.push(id);
  const answer = await capture({ action: 'create', id, captured_at: new Date().toISOString(), timezone, type, text, ...(areaIds ? { area_ids: areaIds } : {}) });
  return { id, ok: answer.status === 200 };
}

async function waitFor(read, done, budgetMs) {
  const started = performance.now();
  for (;;) {
    const row = await read();
    if (row && done(row)) return { ...row, ms: Math.round(performance.now() - started) };
    if (performance.now() - started > budgetMs) return { ...(row ?? {}), timedOut: true, ms: Math.round(performance.now() - started) };
    await sleep(local ? 250 : 1000);
  }
}
const ITEM = 'id,status,title,dek,view,view_data,error,rewriting,context_note,title_edited';
const readItem = (id) => async () => (await rest(`items?select=${ITEM}&id=eq.${id}`))[0];
const settled = (id) => waitFor(readItem(id), (row) => row.status === 'ready' || row.status === 'failed', READY_BUDGET_MS);

const CHAT = [
  'You said: I have a week between two terms. How should I split it between rest and getting ahead?',
  'Claude said: Treat the first two days as real rest, with nothing scheduled. Then give three mornings to the one course you expect to be hardest, and keep the afternoons free.',
  'You said: What should I do in those three mornings?',
  'Claude said: Read the first two weeks of material, write one page of questions, and set up the tools the course needs. Stop at noon.',
].join('\n\n');

try {
  console.log(`Signed in. ${local ? 'Local stack, stand-in models.' : 'Hosted project, real models.'}\n`);
  await capture({ action: 'warm' });

  // ---------------------------------------------------------------- grocery screenshot → list
  console.log('Grocery screenshot');
  const grocery = await captureImage('m1/groceries.png', 'screenshot');
  check(grocery.ok, 'capture accepted the screenshot and queued it');
  const groceryRow = await settled(grocery.id);
  const groceryTodos = await rest(`actionables?select=id,text&item_id=eq.${grocery.id}`);
  check(groceryRow.status === 'ready', `the save became ready (${groceryRow.status}${groceryRow.error ? `: ${groceryRow.error}` : ''}, ${groceryRow.ms} ms)`);
  check(groceryRow.view === 'list', `it opens as a list (view ${groceryRow.view})`);
  check(groceryTodos.length >= 3, `the list has items to tick (${groceryTodos.length})`);
  console.log(`  "${groceryRow.title}"\n`);

  // ---------------------------------------------------------------- pasted AI chat → thread
  console.log('Pasted AI chat');
  const chat = await captureText('chat', CHAT);
  check(chat.ok, 'capture accepted the chat');
  const chatRow = await settled(chat.id);
  check(chatRow.status === 'ready', `the save became ready (${chatRow.status}${chatRow.error ? `: ${chatRow.error}` : ''}, ${chatRow.ms} ms)`);
  check(chatRow.view === 'thread', `it opens as a thread (view ${chatRow.view})`);
  const turns = chatRow.view_data?.turns ?? [];
  check(turns.length === 4 && turns[0].role === 'user' && turns[1].role === 'assistant', `the four turns are kept in order (${turns.length})`);
  check(turns[0]?.text.startsWith('I have a week between two terms'), 'the turns are the pasted words');
  check((chatRow.view_data?.takeaways ?? []).length >= 1, `it has takeaways (${(chatRow.view_data?.takeaways ?? []).length})`);
  check(chatRow.view_data?.assistant_name === 'Claude', `the assistant is named as pasted (${chatRow.view_data?.assistant_name})`);
  console.log(`  "${chatRow.title}"\n`);

  // ---------------------------------------------------------------- flyer → event
  console.log('Flyer');
  const flyer = await captureImage('m2/flyer.jpg', 'screenshot');
  check(flyer.ok, 'capture accepted the flyer and queued it');
  const flyerRow = await settled(flyer.id);
  check(flyerRow.status === 'ready', `the save became ready (${flyerRow.status}${flyerRow.error ? `: ${flyerRow.error}` : ''}, ${flyerRow.ms} ms)`);
  check(flyerRow.view === 'event', `it opens as an event (view ${flyerRow.view})`);
  const event = flyerRow.view_data ?? {};
  check(typeof event.starts_at === 'string' && !Number.isNaN(Date.parse(event.starts_at)), `the event has a start time (${event.starts_at})`);
  check(Boolean(event.venue), `the event has a venue (${event.venue})`);
  console.log(`  "${event.title}", ${event.starts_at}, ${event.venue}\n`);

  // ---------------------------------------------------------------- first save in a new Area → a cover
  console.log('First save in a new Area');
  const name = `Acceptance ${randomUUID().slice(0, 8)}`;
  const [area] = await rest('areas', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ name, emoji: '🧪', cover_style: 'sketch', created_by: 'user', sort: 999 }) });
  madeAreas.push(area.id);
  check(area.cover_status === 'none' && !area.cover_path, 'the new Area starts with a plain cover');
  const note = await captureText('note', 'A walk along the river at dusk, with the rowing boats coming back in and the lamps on the bridge just lit.', [area.id]);
  check(note.ok, 'capture accepted a note for the new Area');
  const noteRow = await settled(note.id);
  check(noteRow.status === 'ready', `the save became ready (${noteRow.status}${noteRow.error ? `: ${noteRow.error}` : ''}, ${noteRow.ms} ms)`);
  const readArea = async () => (await rest(`areas?select=cover_status,cover_path,cover_alternates,cover_focus&id=eq.${area.id}`))[0];
  const painted = await waitFor(readArea, (row) => row.cover_status === 'ready' || row.cover_status === 'failed', COVER_BUDGET_MS);
  check(painted.cover_status === 'ready' && Boolean(painted.cover_path), `the cover was painted (${painted.cover_status}, ${painted.ms} ms)`);
  if (painted.cover_path) {
    check(painted.cover_path.startsWith(`${userId}/${area.id}/`), 'the picture is stored in the owner’s folder');
    const picture = await fetch(`${url}/storage/v1/object/authenticated/covers/${painted.cover_path}`, { headers: auth });
    const bytes = picture.ok ? (await picture.arrayBuffer()).byteLength : 0;
    check(picture.ok && bytes > 2_000, `the picture can be opened by its owner (${picture.status}, ${Math.round(bytes / 1024)} KB)`);
    const open = await fetch(`${url}/storage/v1/object/public/covers/${painted.cover_path}`);
    check(!open.ok, `the picture is not public (${open.status})`);
  }
  // A second save in the same Area leaves the cover alone.
  const second = await captureText('note', 'Bring the long lens next time.', [area.id]);
  await settled(second.id);
  await sleep(local ? 1500 : 5000);
  const after = await readArea();
  check(after.cover_path === painted.cover_path, 'a second save does not repaint the cover');
  console.log('');

  // ---------------------------------------------------------------- context → rewrite
  console.log('Edited headline, then a new context note');
  await rest(`items?id=eq.${note.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ title: 'Dusk on the river', title_edited: true }) });
  const asked = await capture({ action: 'rewrite', id: note.id, note: 'For the photo club talk in March.' });
  check(asked.status === 200, `capture accepted the rewrite (${asked.status})`);
  const again = await capture({ action: 'rewrite', id: note.id, note: 'For the photo club talk in March.' });
  check(again.status === 200, 'asking twice is harmless');
  const rewritten = await waitFor(readItem(note.id), (row) => row.rewriting === false, READY_BUDGET_MS);
  check(rewritten.rewriting === false && rewritten.status === 'ready', `the rewrite finished (${rewritten.ms} ms)`);
  check(rewritten.context_note === 'For the photo club talk in March.', 'the note is kept');
  check(rewritten.title === 'Dusk on the river', `the edited headline is kept ("${rewritten.title}")`);
  console.log('');
} finally {
  // Leave the account as it was found.
  rmSync(work, { recursive: true, force: true });
  if (created.length > 0) {
    const list = created.join(',');
    await rest(`reminders?source_item_id=in.(${list})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }).catch(() => {});
    await rest(`items?id=in.(${list})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }).catch(() => {});
    await fetch(`${url}/storage/v1/object/originals`, { method: 'DELETE', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: created.map((id) => `${userId}/${id}/original.jpg`) }) }).catch(() => {});
    await fetch(`${url}/storage/v1/object/derived`, { method: 'DELETE', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: created.map((id) => `${userId}/${id}/thumb.jpg`) }) }).catch(() => {});
  }
  for (const areaId of madeAreas) {
    const [row] = await rest(`areas?select=cover_path,cover_alternates&id=eq.${areaId}`).catch(() => []);
    const prefixes = [row?.cover_path, ...(Array.isArray(row?.cover_alternates) ? row.cover_alternates : [])].filter(Boolean);
    if (prefixes.length > 0) await fetch(`${url}/storage/v1/object/covers`, { method: 'DELETE', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes }) }).catch(() => {});
    await rest(`areas?id=eq.${areaId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }).catch(() => {});
  }
}

if (failures.length > 0) {
  console.error(`\nFAILED: ${failures.length} check${failures.length === 1 ? '' : 's'} did not pass.`);
  process.exit(1);
}
console.log('PASSED: M2 acceptance checks.');
