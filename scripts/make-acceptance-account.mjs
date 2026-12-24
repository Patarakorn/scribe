// Creates (or resets) the one test account on the HOSTED Scribe project that the timed
// acceptance run signs in as, and writes its sign-in details to .acceptance-account.local (gitignored).
//
//   node scripts/make-acceptance-account.mjs            create it, or give it a new password
//   node scripts/make-acceptance-account.mjs --remove   delete the account and the file
//
// The password is made here, written to the file and never printed. The project's secret key is
// read from the Supabase CLI in memory, as workers/scripts/wire-secrets.mjs does, and is not
// printed or stored. The account gets the six starter Areas from the design, so a save has
// somewhere to go.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const PROJECT_REF = 'thasvikhncxkztmxtqgd';
const URL_BASE = `https://${PROJECT_REF}.supabase.co`;
const EMAIL = 'm1-acceptance@scribe.test';
const FILE = fileURLToPath(new URL('../.acceptance-account.local', import.meta.url));
const AREAS = [
  ['School', '🎓'],
  ['Sports', '🏀'],
  ['Fun', '🎈'],
  ['Travel', '✈️'],
  ['Career', '💼'],
  ['Building', '🛠️'],
];

async function secretKey() {
  let stdout;
  try {
    ({ stdout } = await run('supabase', ['projects', 'api-keys', `--remote=${PROJECT_REF}`, '--reveal', '-o', 'json'], { maxBuffer: 4 * 1024 * 1024 }));
  } catch (error) {
    throw new Error(`supabase projects api-keys failed (${error.code ?? 'error'})`);
  }
  const keys = JSON.parse(stdout);
  const secret = Array.isArray(keys) ? keys.find((key) => key.type === 'secret' && key.name === 'default')?.api_key : undefined;
  if (!secret || !secret.startsWith('sb_secret_')) throw new Error("the Supabase CLI did not return the project's default secret key");
  return secret;
}

const key = await secretKey();
const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
const call = async (path, init = {}) => {
  const response = await fetch(`${URL_BASE}${path}`, { ...init, headers: { ...headers, ...init.headers } });
  // Only the status is reported: a response body could repeat what was sent.
  if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]} failed with ${response.status}`);
  return response.status === 204 || init.headers?.Prefer === 'return=minimal' ? null : response.json();
};

const listed = await call('/auth/v1/admin/users?per_page=200');
let id = (listed.users ?? []).find((user) => user.email === EMAIL)?.id;

if (process.argv.includes('--remove')) {
  if (id) await call(`/auth/v1/admin/users/${id}`, { method: 'DELETE' });
  if (existsSync(FILE)) rmSync(FILE);
  console.log(id ? 'Removed the acceptance account and its file.' : 'There was no acceptance account.');
  process.exit(0);
}

const password = randomBytes(24).toString('base64url');
const account = { email: EMAIL, password, email_confirm: true, user_metadata: { display_name: 'Acceptance' } };
if (id) await call(`/auth/v1/admin/users/${id}`, { method: 'PUT', body: JSON.stringify(account) });
else id = (await call('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify(account) })).id;

for (const table of ['items', 'reminders', 'areas', 'usage_daily']) {
  await call(`/rest/v1/${table}?user_id=eq.${id}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
}
await call('/rest/v1/areas', {
  method: 'POST',
  headers: { Prefer: 'return=minimal' },
  body: JSON.stringify(AREAS.map(([name, emoji], sort) => ({ user_id: id, name, emoji, sort, created_by: 'user' }))),
});

writeFileSync(FILE, `# Sign-in for the hosted acceptance account. Made by scripts/make-acceptance-account.mjs. Never commit.\nSCRIBE_TEST_EMAIL=${EMAIL}\nSCRIBE_TEST_PASSWORD=${password}\n`, { mode: 0o600 });
console.log(`The acceptance account is ready with ${AREAS.length} Areas. Its sign-in details are in .acceptance-account.local.`);
