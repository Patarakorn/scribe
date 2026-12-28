// Screen tests launch the app with the argument `e2eAccount` instead of typing into the sign-in
// screen in every flow (that took 15 seconds, 49 times a run). Only builds made with
// EXPO_PUBLIC_E2E=1 act on it (see e2e-sign-in.ts). Flows 01 and 02 still type: they test that screen.

/** The launch argument's name. iOS hands launch arguments to the app as settings. */
export const LAUNCH_ACCOUNT = 'e2eAccount';

const NAME = /^[a-z][a-z0-9-]*$/;

/** The test account named at launch (its key in supabase/local/test-users.json), or null. */
export function launchAccount(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return NAME.test(name) ? name : null;
}
