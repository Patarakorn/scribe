// Reads the address and keys of the LOCAL Supabase stack from the Supabase CLI.
// Everything here refuses to work with an address that is not this machine.
import { execFileSync } from 'node:child_process';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function assertLocal(url) {
  const host = new URL(url).hostname;
  if (!LOCAL_HOSTS.has(host)) throw new Error(`Refusing to use ${host}: local test tooling only talks to this machine.`);
}

function pick(status, names) {
  for (const name of names) if (typeof status[name] === 'string' && status[name]) return status[name];
  return undefined;
}

export function localStack() {
  let raw;
  try {
    raw = execFileSync('supabase', ['status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    throw new Error('The local Supabase stack is not running. Start it with `supabase start`.');
  }
  const status = JSON.parse(raw.slice(raw.indexOf('{')));
  const url = pick(status, ['API_URL', 'api_url']);
  const publishableKey = pick(status, ['PUBLISHABLE_KEY', 'ANON_KEY', 'publishable_key', 'anon_key']);
  const secretKey = pick(status, ['SECRET_KEY', 'SERVICE_ROLE_KEY', 'secret_key', 'service_role_key']);
  if (!url || !publishableKey || !secretKey) throw new Error('Could not read the local stack address and keys from `supabase status`.');
  assertLocal(url);
  return { url, publishableKey, secretKey };
}

/** Environment for an app build or dev server that should talk to the local stack. */
export function localAppEnv() {
  const { url, publishableKey } = localStack();
  return { EXPO_PUBLIC_SUPABASE_URL: url, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishableKey };
}

// `node scripts/local-stack.mjs` prints the two public values as shell exports.
if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [name, value] of Object.entries(localAppEnv())) console.log(`export ${name}=${value}`);
}
