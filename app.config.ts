import type { ConfigContext, ExpoConfig } from 'expo/config';

// app.json holds the configuration. This file changes one thing in it: remote push.
//
// A push needs the APNs entitlement, and an app with that entitlement cannot be signed with a
// free Personal Team. So it is off unless a build asks for it with SCRIBE_REMOTE_PUSH=1, which
// the TestFlight builds do (eas.json). With it off the app still shows its own local alerts for
// due reminders; only the alert for a suggested reminder, which the server sends, does not come.
const REMOTE_PUSH = process.env.SCRIBE_REMOTE_PUSH === '1';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: config.name ?? 'Scribe',
  slug: config.slug ?? 'scribe',
  plugins: (config.plugins ?? []).map((plugin) =>
    Array.isArray(plugin) && plugin[0] === 'expo-notifications' ? ['expo-notifications', { ...(plugin[1] as object), enableRemoteNotifications: REMOTE_PUSH }] : plugin,
  ),
  // The app reads this to know whether asking for a push token can work (src/lib/push.ts).
  extra: { ...config.extra, remotePush: REMOTE_PUSH },
});
