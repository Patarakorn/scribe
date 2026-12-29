// What the phone's row in `devices` should be told, and when. Nothing native here.
import { EXPO_PUSH_TOKEN } from '@scribe/shared/push';

/** The phone says it is in use at most this often. The server forgets a phone nothing has used for 90 days. */
export const TOUCH_EVERY_MS = 20 * 60 * 60 * 1000;

export type DeviceKnown = {
  /** When this phone last said it is in use, or null. */
  touchedAt: number | null;
  /** The push token the server has for it, as far as this phone knows. */
  token: string | null;
};

export type DevicePatch = { last_used_at?: string; push_token?: string | null };

/**
 * What to write to the phone's row, or null when it is as it should be. `token` is what the
 * phone can be reached at now: null when alerts are not allowed or the build has no push.
 */
export function devicePatch(known: DeviceKnown, token: string | null, now: number): DevicePatch | null {
  const usable = token && EXPO_PUSH_TOKEN.test(token) ? token : null;
  const patch: DevicePatch = {};
  if (known.touchedAt === null || now - known.touchedAt >= TOUCH_EVERY_MS || now < known.touchedAt) patch.last_used_at = new Date(now).toISOString();
  if (usable !== known.token) patch.push_token = usable;
  return Object.keys(patch).length > 0 ? patch : null;
}
