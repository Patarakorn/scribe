import type { Session } from '@supabase/supabase-js';
import { Settings } from 'react-native';

import { LAUNCH_ACCOUNT, launchAccount } from '@/lib/e2e-launch-logic';
import { supabase } from '@/lib/supabase';

type Account = { key: string; email: string; password: string };

// The local test accounts, for builds made for automated screen tests only. The condition is written
// out here (not imported) so other builds leave the file out of the bundle, as in e2e-fixtures.ts.
const ACCOUNTS: Account[] | null =
  process.env.EXPO_PUBLIC_E2E === '1'
    ? (require('../../supabase/local/test-users.json') as { users: Account[] }).users
    : null;

/**
 * In a test build launched with `e2eAccount`, signs in as that local test account and resolves to its
 * session. In every other build, and for a name that is not one of the accounts, resolves to null.
 */
export async function testLaunchSession(): Promise<Session | null> {
  if (!ACCOUNTS) return null;
  const key = launchAccount(Settings.get(LAUNCH_ACCOUNT));
  const account = ACCOUNTS.find((entry) => entry.key === key);
  if (!account) return null;
  const { data } = await supabase.auth.signInWithPassword({ email: account.email, password: account.password });
  return data.session;
}
