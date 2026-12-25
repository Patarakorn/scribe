// Runs the Maestro screen tests against the local Supabase stack.
// Needs: the local stack running, the Edge Functions served (`npm run functions:local`), the local
// worker (`npm run worker:local`), and a Release simulator build of the app made with
//   EXPO_PUBLIC_E2E=1 and the local address (see README, "Screen tests").
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

import { localStack } from './local-stack.mjs';

// Maestro needs Java. Homebrew's openjdk is not linked into the system, so macOS cannot find it
// unless JAVA_HOME says where it is. A JAVA_HOME that is already set is left alone.
function withJava(env) {
  if (env.JAVA_HOME) return env;
  const home = ['/opt/homebrew/opt/openjdk', '/usr/local/opt/openjdk']
    .map((prefix) => `${prefix}/libexec/openjdk.jdk/Contents/Home`)
    .find((path) => existsSync(path));
  return home ? { ...env, JAVA_HOME: home, PATH: `${home}/bin:${env.PATH ?? ''}` } : env;
}

localStack(); // fails early, with a clear message, when the stack is not up

// The test accounts, then the demo account's library (the design's Areas and saves, flows 14 on).
for (const script of ['./seed-local-users.mjs', './seed-demo.mjs']) {
  const seeded = spawnSync(process.execPath, [new URL(script, import.meta.url).pathname], { stdio: 'inherit' });
  if (seeded.status !== 0) process.exit(seeded.status ?? 1);
}

const { users } = JSON.parse(readFileSync(new URL('../supabase/local/test-users.json', import.meta.url), 'utf8'));
const owner = users.find((user) => user.key === 'owner');
const friend = users.find((user) => user.key === 'friend');
const demo = users.find((user) => user.key === 'demo');

// iOS offers to save the password after a sign-in. That sheet belongs to the system, covers the app,
// and Maestro can neither see nor tap it, so the flows stop there. Password AutoFill is turned off
// on the simulator for the run and put back as it was afterwards.
const args = process.argv.slice(2);
const named = args.findIndex((arg) => arg === '--udid' || arg === '--device');
const flows = args.filter((arg) => arg.endsWith('.yaml'));
const simulator = named >= 0 && args[named + 1] ? args[named + 1].split(',')[0] : 'booted';
const autoFill = ['com.apple.WebUI', 'AutoFillPasswords'];
const simDefaults = (...rest) => spawnSync('xcrun', ['simctl', 'spawn', simulator, 'defaults', ...rest], { encoding: 'utf8' });
const before = simDefaults('read', ...autoFill);
simDefaults('write', ...autoFill, '-bool', 'NO');
function restoreAutoFill() {
  if (before.status === 0) simDefaults('write', ...autoFill, '-bool', before.stdout.trim() === '1' ? 'YES' : 'NO');
  else simDefaults('delete', ...autoFill);
}

const run = spawnSync('maestro', [
  'test',
  ...['EMAIL', owner.email, 'PASSWORD', owner.password, 'FRIEND_EMAIL', friend.email, 'FRIEND_PASSWORD', friend.password, 'DEMO_EMAIL', demo.email, 'DEMO_PASSWORD', demo.password].flatMap((value, index, all) =>
    index % 2 === 0 ? ['-e', `${value}=${all[index + 1]}`] : [],
  ),
  // Flow files named on the command line run instead of the whole folder: npm run e2e -- .maestro/07-review-card.yaml
  ...(flows.length > 0 ? flows : ['.maestro']),
  ...args.filter((arg) => !flows.includes(arg)),
], {
  stdio: 'inherit',
  cwd: new URL('..', import.meta.url).pathname,
  env: withJava(process.env),
});
restoreAutoFill();
if (run.error) console.error('Could not run Maestro. Is it installed? https://maestro.dev');
process.exit(run.status ?? 1);
