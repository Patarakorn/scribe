// Remote push for the alert about a suggested reminder (PRD 6.9, Notifications · lock screen).
// The server sends it through Expo's push service to the token kept on this phone's row in
// `devices`, the same row the share card's token lives on (share.ts makes it).
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';

import { devicePatch, type DeviceKnown } from '@/lib/push-logic';
import { storage } from '@/lib/storage';
import { supabase } from '@/lib/supabase';

/** True in a build made with SCRIBE_REMOTE_PUSH=1 (app.config.ts). Others have no push entitlement, so asking for a token could only fail. */
export const REMOTE_PUSH = Constants.expoConfig?.extra?.remotePush === true;

const key = (deviceId: string) => `device:${deviceId}`;

function readKnown(deviceId: string): DeviceKnown {
  try {
    const value = JSON.parse(storage.getString(key(deviceId)) ?? 'null') as Partial<DeviceKnown> | null;
    return { touchedAt: typeof value?.touchedAt === 'number' ? value.touchedAt : null, token: typeof value?.token === 'string' ? value.token : null };
  } catch {
    return { touchedAt: null, token: null };
  }
}

/** Where this phone can be reached: null when it cannot be (no push in this build, or alerts not allowed), `unknown` when that could not be found out. */
async function pushToken(): Promise<string | null | 'unknown'> {
  if (!REMOTE_PUSH) return null;
  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') return null;
    const projectId = (Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined)?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) return null;
    return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  } catch {
    // No connection to Apple, or a simulator that cannot register: tried again at the next launch.
    return 'unknown';
  }
}

let working: Promise<void> | null = null;

/**
 * Keeps the phone's row current: that it is in use (about once a day) and where to reach it.
 * Called once the row is known at launch, and again when alerts are allowed. Safe to call often.
 */
export function syncDevice(deviceId: string): Promise<void> {
  working ??= (async () => {
    const known = readKnown(deviceId);
    const token = await pushToken();
    const now = Date.now();
    // A token that could not be read this time leaves what the server has.
    const patch = devicePatch(known, token === 'unknown' ? known.token : token, now);
    if (!patch) return;
    const { error } = await supabase.from('devices').update(patch).eq('id', deviceId);
    if (error) return;
    const next: DeviceKnown = { touchedAt: patch.last_used_at ? now : known.touchedAt, token: 'push_token' in patch ? (patch.push_token ?? null) : known.token };
    storage.set(key(deviceId), JSON.stringify(next));
  })()
    .catch(() => undefined)
    .finally(() => {
      working = null;
    });
  return working;
}
