// Creates the test accounts in supabase/local/test-users.json on the LOCAL Supabase stack,
// and puts their settings back to the defaults so screen tests start from a known state.
// Run it again at any time: existing accounts are updated, not duplicated.
import { readFileSync } from 'node:fs';

import { assertLocal, localStack } from './local-stack.mjs';

const { users } = JSON.parse(readFileSync(new URL('../supabase/local/test-users.json', import.meta.url), 'utf8'));
const { url, secretKey } = localStack();
assertLocal(url);

const headers = { apikey: secretKey, Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/json' };

async function admin(path, init) {
  const response = await fetch(`${url}/auth/v1/admin/${path}`, { ...init, headers });
  const body = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, body };
}

async function existingId(email) {
  const { body } = await admin('users?per_page=200');
  return (body.users ?? []).find((user) => user.email === email)?.id;
}

for (const user of users) {
  const account = { email: user.email, password: user.password, email_confirm: true, user_metadata: { display_name: user.display_name } };
  let id = await existingId(user.email);
  const result = id
    ? await admin(`users/${id}`, { method: 'PUT', body: JSON.stringify(account) })
    : await admin('users', { method: 'POST', body: JSON.stringify(account) });
  if (!result.ok) throw new Error(`Could not seed ${user.email}: ${result.status} ${JSON.stringify(result.body)}`);
  id ??= result.body.id;

  const reset = await fetch(`${url}/rest/v1/profiles?id=eq.${id}`, {
    method: 'PATCH',
    headers: { ...headers, Prefer: 'return=minimal' },
    body: JSON.stringify({
      display_name: user.display_name,
      settings: { alerts_on: true, suggestions_on: true, increased_contrast: false },
    }),
  });
  if (!reset.ok) throw new Error(`Could not reset the profile of ${user.email}: ${reset.status} ${await reset.text()}`);
  console.log(`seeded ${user.email}`);
}
