// Builds the app the screen tests run (Release, EXPO_PUBLIC_E2E=1, pointed at the local Supabase
// stack) and installs it on the test simulators.
//
//   npm run e2e:build            build, install on "Scribe E2E 1" and on any other test simulator that exists
//   npm run e2e:build -- 3       the same, on the first three (they are created as needed)
//
// The development simulator and its Debug build are left alone. A JavaScript-only change takes about
// two minutes. `npm run e2e` says so when the installed app is older than the code.
import { spawnSync } from 'node:child_process';

import { ensureSimulators, existingSimulators, install, installedApp, restart, root, saveBuildStamp } from './e2e-sim.mjs';
import { localAppEnv } from './local-stack.mjs';

const count = Math.max(Number(process.argv[2]) || 1, existingSimulators().length);
const [first, ...others] = ensureSimulators(count);

const build = spawnSync('npx', ['expo', 'run:ios', '--configuration', 'Release', '--no-bundler', '--device', first], {
  cwd: root,
  stdio: 'inherit',
  // CocoaPods fails without a UTF-8 locale when it has to run.
  env: { ...process.env, ...localAppEnv(), EXPO_PUBLIC_E2E: '1', LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' },
});
if (build.status !== 0) process.exit(build.status ?? 1);

const app = installedApp(first);
if (!app) {
  console.error('The build finished but the app is not on the test simulator.');
  process.exit(1);
}
for (const udid of others) install(udid, app);
// The build opens the app through a link when it is done, and iOS answers a link with "Open in Scribe?".
// Nothing taps that dialog, and it would cover the app in every flow, so the simulator starts afresh.
restart(first);
saveBuildStamp();
console.log(`\nTest app installed on ${1 + others.length} simulator${others.length ? 's' : ''}.`);
