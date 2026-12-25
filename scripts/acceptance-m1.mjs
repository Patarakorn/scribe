// M1 "Done when" checks, driven the way the app drives them (PRD section 15):
//
//   * a grocery screenshot comes back from `capture` within 2 seconds with an Area and a
//     suggested reminder, and is ready within 20 seconds;
//   * six photos sent together become six saves that share one batch.
//
//   node scripts/acceptance-m1.mjs --local          the local stack and the stand-in model
//   node scripts/acceptance-m1.mjs [--runs 5]       the hosted project and the real models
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
const runs = Number(process.argv[process.argv.indexOf('--runs') + 1]) || (local ? 1 : 5);
const TRIAGE_BUDGET_MS = 2_000;
const READY_BUDGET_MS = 20_000;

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
// The app asks for the function to run next to the database (src/lib/capture-api.ts), so the timing does too.
// SCRIBE_FN_REGION=none shows what it costs to let Supabase pick the region nearest the caller.
const region = local || process.env.SCRIBE_FN_REGION === 'none' ? null : (process.env.SCRIBE_FN_REGION ?? 'us-east-2');
const capture = async (body) => {
  const response = await fetch(`${url}/functions/v1/capture`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json', ...(region ? { 'x-region': region } : {}) }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json().catch(() => ({})), timing: response.headers.get('server-timing'), ranIn: response.headers.get('x-sb-edge-region') };
};
const upload = async (bucket, path, bytes) => {
  const response = await fetch(`${url}/storage/v1/object/${bucket}/${path}`, { method: 'POST', headers: { ...auth, 'Content-Type': 'image/jpeg', 'x-upsert': 'true' }, body: bytes });
  if (!response.ok) throw new Error(`upload to ${bucket} failed with ${response.status}`);
};

// ------------------------------------------------------------------ the phone's part: convert on device
const work = mkdtempSync(join(tmpdir(), 'scribe-acceptance-'));
/** What the app does before sending: a JPEG original, a 256 px thumbnail and a small picture for triage. */
function prepare(fixture) {
  const source = `${root}fixtures/m1/${fixture}`;
  const out = (suffix) => join(work, `${fixture}.${suffix}.jpg`);
  const sips = (args, target) => execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', ...args, source, '--out', target], { stdio: 'ignore' });
  sips([], out('original'));
  sips(['-Z', '256'], out('thumb'));
  // The app's triage picture: 640 px on the long edge at quality 60 (src/lib/image.ts, src/lib/image-logic.ts).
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

/** One image capture, as the app sends it: create and the uploads together, then `uploaded`. */
async function captureImage(fixture, type, batchId) {
  const file = prepare(fixture);
  const id = randomUUID();
  created.push(id);
  const started = performance.now();
  const [answer] = await Promise.all([
    capture({
      action: 'create',
      id,
      captured_at: new Date().toISOString(),
      timezone,
      type,
      original: { name: fixture, mime: 'image/jpeg', bytes: file.original.length, width: file.width, height: file.height },
      triage_image: file.triage,
      ...(batchId ? { batch_id: batchId } : {}),
    }).then((result) => ({ ...result, ms: performance.now() - started })),
    upload('originals', `${userId}/${id}/original.jpg`, file.original),
    upload('derived', `${userId}/${id}/thumb.jpg`, file.thumb),
  ]);
  const queued = await capture({ action: 'uploaded', id });
  return { id, started, answer, queued };
}

async function waitUntilSettled(id, started, budgetMs) {
  for (;;) {
    const [item] = await rest(`items?select=status,title,view,error&id=eq.${id}`);
    if (item?.status === 'ready' || item?.status === 'failed') return { ...item, ms: performance.now() - started };
    if (performance.now() - started > budgetMs * 3) return { status: item?.status ?? 'missing', ms: performance.now() - started };
    await sleep(250);
  }
}

try {
  const areas = await rest('areas?select=id,name&deleted_at=is.null');
  console.log(`Signed in. ${areas.length} Areas. ${local ? 'Local stack, stand-in model.' : 'Hosted project, real models.'}\n`);

  // ---------------------------------------------------------------- grocery screenshot
  // Opening the capture sheet wakes the function (src/lib/capture-api.ts, warmCapture). Choosing a picture then takes
  // a person at least a couple of seconds, so the save that follows finds it awake.
  const warmStarted = performance.now();
  const warm = await capture({ action: 'warm' });
  console.log(`Sheet opened: warm-up answered ${warm.status} in ${Math.round(performance.now() - warmStarted)} ms`);
  await sleep(2000);

  console.log(`Grocery screenshot, ${runs} run${runs === 1 ? '' : 's'}`);
  const triageTimes = [];
  const readyTimes = [];
  for (let run = 1; run <= runs; run++) {
    const { id, started, answer, queued } = await captureImage('groceries.png', 'screenshot');
    const area = areas.find((entry) => entry.id === answer.body.area_ids?.[0])?.name;
    const done = await waitUntilSettled(id, started, READY_BUDGET_MS);
    triageTimes.push(answer.ms);
    readyTimes.push(done.ms);
    console.log(`  run ${run}: card ${Math.round(answer.ms)} ms, ready ${Math.round(done.ms)} ms, Area ${area ?? 'none'}, reminder ${answer.body.reminder ? 'yes' : 'no'}, view ${done.view ?? '-'}`);
    // The function's own account of the card's time: checking the session, saving, the triage model, writing the result.
    if (answer.timing) console.log(`         inside capture: ${answer.timing.replaceAll(';dur=', ' ').replaceAll(',', ' ms,')} ms${answer.ranIn ? `, ran in ${answer.ranIn}` : ''}`);
    check(answer.status === 200 && queued.status === 200, `run ${run}: capture accepted the save and queued it`);
    // Filed where Scribe is sure, or a new Area put forward when nothing fits: either way the card names an Area.
    const proposed = answer.body.triage?.new_area?.name;
    check(Boolean(area) || Boolean(proposed), `run ${run}: the card has an Area (${area ? `filed in ${area}` : proposed ? `proposes new Area "${proposed}"` : 'none'})`);
    check(Boolean(answer.body.reminder?.title), `run ${run}: the card has a suggested reminder`);
    check(done.status === 'ready', `run ${run}: the save became ready (${done.status})`);
    if (!local) {
      check(answer.ms <= TRIAGE_BUDGET_MS, `run ${run}: the card filled in within 2 s`);
      check(done.ms <= READY_BUDGET_MS, `run ${run}: ready within 20 s`);
    }
  }
  const worst = (list) => Math.round(Math.max(...list));
  console.log(`  slowest card ${worst(triageTimes)} ms, slowest ready ${worst(readyTimes)} ms\n`);

  // ---------------------------------------------------------------- six photos at once
  console.log('Six screenshots picked together');
  const batchId = randomUUID();
  const fixtures = ['batch-1-trivia.png', 'batch-2-board-games.png', 'batch-3-karaoke.png', 'batch-4-movies.png', 'batch-5-problem-set.png', 'batch-6-office-hours.png'];
  const batch = await Promise.all(fixtures.map((fixture) => captureImage(fixture, 'screenshot', batchId)));
  let settled = await Promise.all(batch.map((entry) => waitUntilSettled(entry.id, entry.started, READY_BUDGET_MS)));
  // The stand-in model fails one of the six on purpose, once, to exercise Retry.
  for (const [index, result] of settled.entries()) {
    if (result.status !== 'failed') continue;
    const again = await capture({ action: 'retry', id: batch[index].id });
    check(again.status === 200, `the failed save (${fixtures[index]}) was accepted for a retry`);
    settled[index] = await waitUntilSettled(batch[index].id, performance.now(), READY_BUDGET_MS);
  }
  const rows = await rest(`items?select=id,status,import_batch_id&import_batch_id=eq.${batchId}`);
  check(rows.length === 6, `six saves exist (${rows.length})`);
  check(new Set(rows.map((row) => row.import_batch_id)).size === 1, 'all six share one batch, so the app shows one card');
  check(settled.every((result) => result.status === 'ready'), `all six became ready (${settled.map((result) => result.status).join(', ')})`);
  check(batch.every((entry) => entry.answer.status === 200), 'triage ran once per photo');
  const filed = batch.map((entry) => areas.find((area) => area.id === entry.answer.body.area_ids?.[0])?.name ?? 'unsure');
  console.log(`  filed: ${filed.join(', ')}; slowest ready ${worst(settled.map((result) => result.ms))} ms\n`);
} finally {
  // Leave the account as it was found.
  rmSync(work, { recursive: true, force: true });
  if (created.length > 0) {
    const list = created.join(',');
    await rest(`reminders?source_item_id=in.(${list})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }).catch(() => {});
    await rest(`items?id=in.(${list})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }).catch(() => {});
    const prefixes = created.flatMap((id) => [`${userId}/${id}/original.jpg`]);
    await fetch(`${url}/storage/v1/object/originals`, { method: 'DELETE', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes }) }).catch(() => {});
    await fetch(`${url}/storage/v1/object/derived`, { method: 'DELETE', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: created.map((id) => `${userId}/${id}/thumb.jpg`) }) }).catch(() => {});
  }
}

if (failures.length > 0) {
  console.error(`\nFAILED: ${failures.length} check${failures.length === 1 ? '' : 's'} did not pass.`);
  process.exit(1);
}
console.log('PASSED: M1 acceptance checks.');
