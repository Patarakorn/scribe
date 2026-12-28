// The quick checks, all at once: what the `app` and `functions` jobs in .github/workflows/ci.yml run.
//
//   npm run check
//
// Prints one line per check, then the output of the ones that failed. CI's "tokens file is up to date"
// step is covered by the unit tests (src/lib/__tests__/tokens.test.ts). The database tests
// (`npm run test:db`) and the screen tests (`npm run e2e`) need the local stack and are not part of this.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

const CHECKS = [
  ['types (app)', 'npx', ['tsc', '--noEmit']],
  ['types (workers)', 'npx', ['tsc', '--noEmit', '-p', 'workers']],
  ['lint', 'npx', ['expo', 'lint']],
  ['unit tests', 'npx', ['vitest', 'run']],
  ['function tests', 'deno', ['test', '--config', 'supabase/functions/tests/deno.json', '--allow-env', '--allow-net=127.0.0.1', 'supabase/functions']],
];

function run(name, command, args) {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd: root, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('error', (error) => resolve({ name, ok: false, seconds: 0, output: String(error) }));
    child.on('close', (code) => resolve({ name, ok: code === 0, seconds: (Date.now() - started) / 1000, output }));
  });
}

const started = Date.now();
const results = await Promise.all(CHECKS.map((check) => run(...check)));
for (const { name, ok, seconds } of results) console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name.padEnd(18)} ${seconds.toFixed(1)}s`);
const failed = results.filter((result) => !result.ok);
for (const { name, output } of failed) console.log(`\n---- ${name} ----\n${output.trim()}`);
console.log(`\n${failed.length === 0 ? 'All checks passed' : `${failed.length} of ${results.length} checks failed`} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
process.exit(failed.length === 0 ? 0 : 1);
