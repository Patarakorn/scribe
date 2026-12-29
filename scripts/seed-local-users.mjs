// Creates the test accounts in supabase/local/test-users.json on the LOCAL Supabase stack,
// puts their settings back to the defaults and clears their saves, reminders, Areas, goals and facts, so
// screen tests start from a known state.
// Run it again at any time: existing accounts are updated, not duplicated.
//
//   node scripts/seed-local-users.mjs                 every account
//   node scripts/seed-local-users.mjs owner friend    only these (the screen tests reset only their own,
//                                                     so the `walk` account keeps what was done by hand)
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

const only = process.argv.slice(2);
const unknown = only.filter((key) => !users.some((user) => user.key === key));
if (unknown.length > 0) throw new Error(`supabase/local/test-users.json has no account named ${unknown.join(', ')}.`);

for (const user of users.filter((entry) => only.length === 0 || only.includes(entry.key))) {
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
  // Start from a known state: no saves, no reminders, and exactly the Areas listed for this account
  // (the six from the design for the owner, none for the friend, who covers the first-run screens).
  for (const table of ['items', 'reminders', 'areas', 'goals', 'memory_facts', 'usage_daily']) {
    const cleared = await fetch(`${url}/rest/v1/${table}?user_id=eq.${id}`, { method: 'DELETE', headers: { ...headers, Prefer: 'return=minimal' } });
    if (!cleared.ok) throw new Error(`Could not clear ${table} for ${user.email}: ${cleared.status} ${await cleared.text()}`);
  }
  const areas = (user.areas ?? []).map((area, sort) => ({ user_id: id, name: area.name, emoji: area.emoji, sort, created_by: 'user' }));
  if (areas.length > 0) {
    const added = await fetch(`${url}/rest/v1/areas`, { method: 'POST', headers: { ...headers, Prefer: 'return=minimal' }, body: JSON.stringify(areas) });
    if (!added.ok) throw new Error(`Could not seed Areas for ${user.email}: ${added.status} ${await added.text()}`);
  }
  console.log(`seeded ${user.email} (${areas.length} Areas)`);
}
