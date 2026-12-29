// The simulators the screen tests own, and the stamp that says which code the test app was built from.
// They are separate from the development simulator on purpose: hand testing there leaves the keyboard
// and the installed build in a state the flows do not expect, and a run here can go on in the background.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const APP_ID = 'com.percemato.scribe';
export const root = fileURLToPath(new URL('..', import.meta.url));
export const cacheDir = `${root}node_modules/.cache/scribe-e2e`;
const DEVICE_TYPE = 'iPhone 17 Pro';
const simulatorName = (number) => `Scribe E2E ${number}`;

const simctl = (...args) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 180_000 });
const quiet = (...args) => spawnSync('xcrun', ['simctl', ...args], { encoding: 'utf8', timeout: 60_000 });

function create(name) {
  const { runtimes, devicetypes } = JSON.parse(simctl('list', '-j', 'runtimes', 'devicetypes'));
  const version = (runtime) => runtime.version.split('.').map(Number);
  const runtime = runtimes
    .filter((entry) => entry.isAvailable && entry.platform === 'iOS')
    .sort((a, b) => version(b)[0] - version(a)[0] || version(b)[1] - version(a)[1])[0];
  const type = devicetypes.find((entry) => entry.name === DEVICE_TYPE);
  if (!runtime || !type) throw new Error(`Could not find an iOS runtime and the ${DEVICE_TYPE} device type to create "${name}".`);
  console.log(`Creating the simulator "${name}" (${DEVICE_TYPE}, iOS ${runtime.version})`);
  return simctl('create', name, type.identifier, runtime.identifier).trim();
}

// Once per simulator: what would otherwise cover the app or change what the flows see.
function prepare(udid) {
  const defaults = (...args) => quiet('spawn', udid, 'defaults', 'write', ...args);
  // iOS offers to save the password after a typed sign-in. Maestro can neither see nor tap that sheet.
  defaults('com.apple.WebUI', 'AutoFillPasswords', '-bool', 'NO');
  // The flows expect the on-screen keyboard, at full height, without the first-use swipe-typing tip.
  defaults('com.apple.keyboard.preferences', 'AutomaticMinimizationEnabled', '-bool', 'NO');
  defaults('com.apple.keyboard.preferences', 'DidShowContinuousPathIntroduction', '-bool', 'YES');
  // If the Simulator app is opened on this device, it must not connect the Mac's keyboard.
  spawnSync('defaults', ['write', 'com.apple.iphonesimulator', 'DevicePreferences', '-dict-add', udid, '<dict><key>ConnectHardwareKeyboard</key><false/></dict>']);
}

/** The udids of the first `count` test simulators, created and booted as needed. */
export function ensureSimulators(count = 1) {
  const udids = [];
  for (let number = 1; number <= count; number += 1) {
    const name = simulatorName(number);
    const { devices } = JSON.parse(simctl('list', '-j', 'devices', 'available'));
    const existing = Object.values(devices).flat().find((device) => device.name === name);
    const udid = existing?.udid ?? create(name);
    if (existing?.state !== 'Booted') {
      console.log(`Starting the simulator "${name}"`);
      quiet('boot', udid);
      simctl('bootstatus', udid, '-b');
    }
    prepare(udid);
    udids.push(udid);
  }
  return udids;
}

/** Turns a test simulator off and on again, which clears any system dialog left on its screen. */
export function restart(udid) {
  quiet('shutdown', udid);
  quiet('boot', udid);
  simctl('bootstatus', udid, '-b');
}

/** The test simulators that exist, whether or not they are running. */
export function existingSimulators() {
  const { devices } = JSON.parse(simctl('list', '-j', 'devices', 'available'));
  return Object.values(devices)
    .flat()
    .filter((device) => /^Scribe E2E \d+$/.test(device.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** Where the app is installed on a simulator, or null when it is not. */
export function installedApp(udid) {
  const found = quiet('get_app_container', udid, APP_ID, 'app');
  return found.status === 0 ? found.stdout.trim() : null;
}

export function install(udid, appPath) {
  simctl('install', udid, appPath);
}

// ---------------------------------------------------------------- which code the test app holds

// Everything that ends up inside the app. A change anywhere else needs no new build.
const APP_PATHS = ['src', 'packages/shared/src', 'modules', 'targets', 'assets', 'fixtures', 'app.json', 'app.config.ts', 'package-lock.json', 'supabase/local/test-users.json'];
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

/** A fingerprint of the app's code as it is on disk now: committed, changed and new files alike. */
export function codeStamp() {
  const hash = createHash('sha1');
  hash.update(git('ls-files', '-s', '--', ...APP_PATHS));
  hash.update(git('diff', '--', ...APP_PATHS));
  for (const file of git('ls-files', '-o', '--exclude-standard', '--', ...APP_PATHS).split('\n').filter(Boolean)) {
    hash.update(file);
    hash.update(readFileSync(`${root}${file}`));
  }
  return hash.digest('hex');
}

const stampFile = `${cacheDir}/build-stamp`;
export function saveBuildStamp() {
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(stampFile, codeStamp());
}
/** True when the test app was built from the code as it is now; null when no build was recorded. */
export function buildIsCurrent() {
  return existsSync(stampFile) ? readFileSync(stampFile, 'utf8') === codeStamp() : null;
}
