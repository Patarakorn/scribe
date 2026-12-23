// Runs the Maestro screen tests against the local Supabase stack.
// Needs: the local stack running, and a Release simulator build of the app made with
//   EXPO_PUBLIC_E2E=1 and the local address (see README, "Screen tests").
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { localStack } from './local-stack.mjs';

localStack(); // fails early, with a clear message, when the stack is not up

const seeded = spawnSync(process.execPath, [new URL('./seed-local-users.mjs', import.meta.url).pathname], { stdio: 'inherit' });
if (seeded.status !== 0) process.exit(seeded.status ?? 1);

const { users } = JSON.parse(readFileSync(new URL('../supabase/local/test-users.json', import.meta.url), 'utf8'));
const owner = users.find((user) => user.key === 'owner');

const run = spawnSync('maestro', ['test', '-e', `EMAIL=${owner.email}`, '-e', `PASSWORD=${owner.password}`, '.maestro', ...process.argv.slice(2)], {
  stdio: 'inherit',
  cwd: new URL('..', import.meta.url).pathname,
});
if (run.error) console.error('Could not run Maestro. Is it installed? https://maestro.dev');
process.exit(run.status ?? 1);
