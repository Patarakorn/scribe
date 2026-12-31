// Runs the Maestro screen tests against the local Supabase stack, on simulators of their own.
//
//   npm run e2e                         every flow
//   npm run e2e -- --smoke              the nine flows tagged `smoke`: one per part of the app
//   npm run e2e -- --tags ask,reminders the flows with any of these tags (each flow's `tags:` names its part of the app)
//   npm run e2e -- 37 38                flows by number, or by file: .maestro/37-reminders-home.yaml
//   npm run e2e -- --failed             only the flows that failed last time
//   npm run e2e -- --lanes 3            side by side on three simulators (see LANES below)
//   npm run e2e -- --list               show what would run, and run nothing
//   npm run e2e -- --udid <id>          on another simulator instead of the test simulators
//
// Needs: the local stack running, the Edge Functions served (`npm run functions:local`), the local
// worker (`npm run worker:local`), and the test app on the simulators (`npm run e2e:build`).
// A failing flow does not stop the run: the summary at the end names what failed, and `--failed` reruns it.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';

import { demoIdVariables } from './demo-ids.mjs';
import { buildIsCurrent, cacheDir, ensureSimulators, installedApp, root } from './e2e-sim.mjs';
import { localStack } from './local-stack.mjs';

// LANES. Each simulator in a run is a lane with its own copy of the demo library, so demo flows can
// go to any lane. The flows that use the `owner`, `friend` and `prep` accounts share those, so they all
// stay in the first lane. Demo flows are dealt out to even up the lanes, by how long each took last time.
const DEMO_ACCOUNTS = ['demo', 'demo2', 'demo3'];
const DEFAULT_SECONDS = 40;

const flowsDir = `${root}.maestro`;
const lastRunFile = `${cacheDir}/last-run.json`;
const timesFile = `${cacheDir}/times.json`;
const readJson = (file, fallback) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback);

// ---------------------------------------------------------------- what to run

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const valueOf = (...names) => {
  const at = args.findIndex((arg) => names.includes(arg));
  return at >= 0 ? args[at + 1] : undefined;
};
const VALUE_FLAGS = ['--tags', '--lanes', '--udid', '--device'];
const BARE_FLAGS = ['--smoke', '--failed', '--list'];
const positional = args.filter((arg, index) => !arg.startsWith('--') && !VALUE_FLAGS.includes(args[index - 1]));
const unknownFlags = args.filter((arg) => arg.startsWith('--') && ![...VALUE_FLAGS, ...BARE_FLAGS].includes(arg));
if (unknownFlags.length > 0) throw new Error(`Unknown option ${unknownFlags.join(', ')}. See the top of scripts/e2e.mjs.`);

const allFlows = readdirSync(flowsDir)
  .filter((file) => /^\d+-.*\.yaml$/.test(file))
  // By number, so that flow 100 comes after flow 99 and not before flow 11.
  .sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
  .map((file) => {
    const text = readFileSync(`${flowsDir}/${file}`, 'utf8');
    const head = text.slice(0, text.indexOf('\n---'));
    const tags = [...(head.match(/^tags:\n((?: +- .*\n?)*)/m)?.[1] ?? '').matchAll(/- *(\S+)/g)].map((match) => match[1]);
    // Owner, friend and prep flows share those accounts; a demo flow has a library to itself in every lane.
    // So do the accounts of the day's limits and of account deletion: one of each, so their flows run one after another.
    const shared = /common\/sign-in\.yaml|e2eAccount: (owner|friend|prep|capped|longday|leaver)|\$\{EMAIL\}/.test(text);
    const own = [...text.matchAll(/e2eAccount: (capped|longday|leaver)/g)].map((match) => match[1]);
    // `prep` holds the saves Scribe offers to combine and link (scripts/seed-prep.mjs).
    return { name: file.replace(/\.yaml$/, ''), file: `.maestro/${file}`, tags, shared, prep: /e2eAccount: prep/.test(text), own };
  });

function chosen() {
  if (flag('--failed')) {
    const last = readJson(lastRunFile, null);
    if (!last) throw new Error('There is no earlier run to take the failed flows from.');
    const failed = new Set(last.flows.filter((flow) => !flow.ok).map((flow) => flow.name));
    return allFlows.filter((flow) => failed.has(flow.name));
  }
  const tags = [...(flag('--smoke') ? ['smoke'] : []), ...(valueOf('--tags')?.split(',') ?? [])];
  const known = new Set(allFlows.flatMap((flow) => flow.tags));
  const unknown = tags.filter((tag) => !known.has(tag));
  if (unknown.length > 0) throw new Error(`No flow is tagged ${unknown.join(', ')}. The tags are: ${[...known].sort().join(', ')}.`);
  const named = positional.map((arg) => {
    const found = /^\d+$/.test(arg)
      ? allFlows.find((flow) => flow.name.startsWith(`${arg.padStart(2, '0')}-`))
      : allFlows.find((flow) => arg.replace(/^\.\//, '') === flow.file || arg === flow.name);
    if (!found) throw new Error(`There is no flow ${arg} in .maestro.`);
    return found.name;
  });
  if (tags.length === 0 && named.length === 0) return allFlows;
  return allFlows.filter((flow) => named.includes(flow.name) || flow.tags.some((tag) => tags.includes(tag)));
}

function dealOut(flows, laneCount) {
  const times = readJson(timesFile, {});
  const seconds = (flow) => times[flow.name] ?? DEFAULT_SECONDS;
  const lanes = Array.from({ length: laneCount }, () => ({ flows: [], seconds: 0 }));
  const give = (lane, flow) => {
    lane.flows.push(flow);
    lane.seconds += seconds(flow);
  };
  for (const flow of flows.filter((entry) => entry.shared)) give(lanes[0], flow);
  for (const flow of flows.filter((entry) => !entry.shared).sort((a, b) => seconds(b) - seconds(a) || a.name.localeCompare(b.name))) {
    give(lanes.reduce((least, lane) => (lane.seconds < least.seconds ? lane : least)), flow);
  }
  return lanes
    .map((lane, index) => ({ ...lane, account: DEMO_ACCOUNTS[index], flows: lane.flows.sort((a, b) => parseInt(a.name, 10) - parseInt(b.name, 10)) }))
    .filter((lane) => lane.flows.length > 0);
}

const flows = chosen();
if (flows.length === 0) {
  console.log(flag('--failed') ? 'Nothing failed last time.' : 'No flows match.');
  process.exit(0);
}
const foreign = valueOf('--udid', '--device')?.split(',')[0];
const wanted = foreign ? 1 : Math.min(Math.max(Number(valueOf('--lanes')) || 1, 1), DEMO_ACCOUNTS.length);
const lanes = dealOut(flows, wanted);
const minutes = (seconds) => `${Math.floor(seconds / 60)} min ${String(Math.round(seconds % 60)).padStart(2, '0')} s`;

if (flag('--list')) {
  for (const [index, lane] of lanes.entries()) {
    console.log(`Lane ${index + 1} (${lane.account}), about ${minutes(lane.seconds)}:`);
    for (const flow of lane.flows) console.log(`  ${flow.name}`);
  }
  process.exit(0);
}

// ---------------------------------------------------------------- getting ready

localStack(); // fails early, with a clear message, when the stack is not up

const udids = foreign ? [foreign] : ensureSimulators(lanes.length);
for (const udid of udids) {
  if (!installedApp(udid)) {
    console.error(`The test app is not on simulator ${udid}. Build and install it with: npm run e2e:build${lanes.length > 1 ? ` -- ${lanes.length}` : ''}`);
    process.exit(1);
  }
}
if (!foreign && buildIsCurrent() === false) console.warn('\nThe test app is older than the code. If what changed is in the app, run `npm run e2e:build` first.\n');

// The accounts this run uses, back to their starting state. (`walk`, the account for testing by hand, is never touched.)
const node = (script, ...rest) => new Promise((resolve) => {
  const child = spawn(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', new URL(script, import.meta.url).pathname, ...rest], { stdio: ['ignore', 'pipe', 'inherit'] });
  child.stdout.resume();
  child.on('close', (code) => resolve(code ?? 1));
});
const accounts = lanes.map((lane) => lane.account);
const prep = flows.some((flow) => flow.prep);
// `capped`, `longday` and `leaver`: only when a flow of theirs is in this run.
const own = [...new Set(flows.flatMap((flow) => flow.own))];
if ((await node('./seed-local-users.mjs', 'owner', 'friend', ...(prep ? ['prep'] : []), ...own, ...accounts)) !== 0) process.exit(1);
const seeded = await Promise.all([...accounts.map((account) => node('./seed-demo.mjs', '--account', account)), ...(prep ? [node('./seed-prep.mjs')] : [])]);
if (seeded.some((code) => code !== 0)) process.exit(1);

const { users } = JSON.parse(readFileSync(new URL('../supabase/local/test-users.json', import.meta.url), 'utf8'));
const owner = users.find((user) => user.key === 'owner');
const leaver = users.find((user) => user.key === 'leaver');

// Maestro needs Java. Homebrew's openjdk is not linked into the system, so macOS cannot find it
// unless JAVA_HOME says where it is. A JAVA_HOME that is already set is left alone.
function withJava(env) {
  if (env.JAVA_HOME) return env;
  const home = ['/opt/homebrew/opt/openjdk', '/usr/local/opt/openjdk']
    .map((prefix) => `${prefix}/libexec/openjdk.jdk/Contents/Home`)
    .find((path) => existsSync(path));
  return home ? { ...env, JAVA_HOME: home, PATH: `${home}/bin:${env.PATH ?? ''}` } : env;
}

// On a simulator that is not one of the test simulators, password AutoFill is turned off for the run
// and put back afterwards: iOS offers to save the password after a typed sign-in, and Maestro can
// neither see nor tap that sheet. (The test simulators have it off for good.)
const autoFill = ['com.apple.WebUI', 'AutoFillPasswords'];
const simDefaults = (...rest) => spawnSync('xcrun', ['simctl', 'spawn', foreign, 'defaults', ...rest], { encoding: 'utf8' });
const autoFillBefore = foreign ? simDefaults('read', ...autoFill) : null;
if (foreign) simDefaults('write', ...autoFill, '-bool', 'NO');
function restoreAutoFill() {
  if (!autoFillBefore) return;
  if (autoFillBefore.status === 0) simDefaults('write', ...autoFill, '-bool', autoFillBefore.stdout.trim() === '1' ? 'YES' : 'NO');
  else simDefaults('delete', ...autoFill);
}

// ---------------------------------------------------------------- running

const runDir = `${cacheDir}/run`;
rmSync(runDir, { recursive: true, force: true });
mkdirSync(runDir, { recursive: true });

function runLane(lane, index) {
  const dir = `${runDir}/lane-${index + 1}`;
  mkdirSync(dir, { recursive: true });
  const env = { EMAIL: owner.email, PASSWORD: owner.password, LEAVER_EMAIL: leaver.email, LEAVER_PASSWORD: leaver.password, DEMO_ACCOUNT: lane.account, ...demoIdVariables(lane.account) };
  const child = spawn(
    'maestro',
    [
      '--udid', udids[index],
      'test',
      ...Object.entries(env).flatMap(([name, value]) => ['-e', `${name}=${value}`]),
      '--format', 'JUNIT',
      '--output', `${dir}/report.xml`,
      '--test-output-dir', `${dir}/output`,
      ...lane.flows.map((flow) => flow.file),
    ],
    { cwd: root, env: withJava(process.env), stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const prefix = lanes.length > 1 ? `[${index + 1}] ` : '';
  let log = '';
  let pending = '';
  const onData = (chunk) => {
    log += chunk;
    pending += chunk;
    const lines = pending.split('\n');
    pending = lines.pop();
    // With several lanes only the verdict lines are shown; everything is in the lane's log.
    for (const line of lines) if (lanes.length === 1 || /\[(Passed|Failed)\]|Exception|error:/i.test(line)) console.log(prefix + line);
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  return new Promise((resolve) => {
    child.on('error', () => {
      console.error('Could not run Maestro. Is it installed? https://maestro.dev');
      resolve({ index, lane, dir, status: 1 });
    });
    child.on('close', (status) => {
      writeFileSync(`${dir}/maestro.log`, log);
      resolve({ index, lane, dir, status: status ?? 1 });
    });
  });
}

const attribute = (tag, name) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
const unescape = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
function readReport(dir) {
  if (!existsSync(`${dir}/report.xml`)) return [];
  const xml = readFileSync(`${dir}/report.xml`, 'utf8');
  return [...xml.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)].map(([, tag, , body = '']) => {
    const failure = /<(failure|error)\b[^>]*?(?:\/>|>([\s\S]*?)<\/\1>)/.exec(body);
    const status = attribute(tag, 'status');
    return {
      name: unescape(attribute(tag, 'name') ?? attribute(tag, 'id') ?? ''),
      ok: !failure && (status === undefined || status === 'SUCCESS'),
      seconds: Number(attribute(tag, 'time') ?? 0),
      message: failure ? unescape(failure[2] ?? '').trim().split('\n')[0] : status && status !== 'SUCCESS' ? status : '',
    };
  });
}

const started = Date.now();
console.log(lanes.map((lane, index) => `Lane ${index + 1}: ${lane.flows.length} flows on ${udids[index]} as ${lane.account}`).join('\n'));
const finished = await Promise.all(lanes.map(runLane));
restoreAutoFill();

// ---------------------------------------------------------------- what happened

const results = [];
for (const { index, lane, dir } of finished) {
  const reported = new Map(readReport(dir).map((entry) => [entry.name, entry]));
  for (const flow of lane.flows) {
    // A flow missing from the report did not run (Maestro stopped before it): that counts as a failure.
    results.push({ lane: index + 1, ...(reported.get(flow.name) ?? { name: flow.name, ok: false, seconds: 0, message: 'did not run' }) });
  }
}
results.sort((a, b) => parseInt(a.name, 10) - parseInt(b.name, 10));
writeFileSync(lastRunFile, `${JSON.stringify({ at: new Date().toISOString(), flows: results }, null, 2)}\n`);
const times = readJson(timesFile, {});
for (const result of results) if (result.ok) times[result.name] = Math.round(result.seconds);
writeFileSync(timesFile, `${JSON.stringify(times, null, 2)}\n`);

const failed = results.filter((result) => !result.ok);
console.log('');
for (const result of results) console.log(`${result.ok ? 'ok  ' : 'FAIL'}  ${String(Math.round(result.seconds)).padStart(4)}s  ${lanes.length > 1 ? `lane ${result.lane}  ` : ''}${result.name}${result.ok ? '' : `  — ${result.message}`}`);
console.log(`\n${results.length - failed.length} of ${results.length} flows passed in ${minutes((Date.now() - started) / 1000)}${lanes.length > 1 ? ` on ${lanes.length} simulators` : ''}.`);
if (failed.length > 0) {
  console.log(`Failed: ${failed.map((result) => result.name).join(', ')}`);
  console.log('Rerun only these with: npm run e2e -- --failed');
  console.log(`Screenshots and logs of the failures: ${runDir}`);
}
process.exit(failed.length > 0 || finished.some((lane) => lane.status !== 0) ? 1 : 0);
