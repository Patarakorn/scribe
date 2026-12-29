import { describe, expect, it } from 'vitest';

import { devicePatch, TOUCH_EVERY_MS } from '@/lib/push-logic';

// The phone's row in `devices`: it is marked as used about once a day, and holds the push token
// the alert for a suggested reminder is sent to.

const NOW = Date.parse('2026-12-29T20:00:00.000Z');
const TOKEN = 'ExponentPushToken[abc123]';

describe('what the phone tells the server about itself', () => {
  it('says it is in use and where to reach it the first time', () => {
    expect(devicePatch({ touchedAt: null, token: null }, TOKEN, NOW)).toEqual({ last_used_at: '2026-12-29T20:00:00.000Z', push_token: TOKEN });
  });

  it('says nothing when nothing changed today', () => {
    expect(devicePatch({ touchedAt: NOW - 60_000, token: TOKEN }, TOKEN, NOW)).toBeNull();
  });

  it('says it is in use again about a day later', () => {
    expect(devicePatch({ touchedAt: NOW - TOUCH_EVERY_MS, token: TOKEN }, TOKEN, NOW)).toEqual({ last_used_at: '2026-12-29T20:00:00.000Z' });
  });

  it('takes the token off when alerts were turned off', () => {
    expect(devicePatch({ touchedAt: NOW - 60_000, token: TOKEN }, null, NOW)).toEqual({ push_token: null });
  });

  it('never stores something that is not an Expo token', () => {
    expect(devicePatch({ touchedAt: NOW - 60_000, token: null }, 'apns-device-token', NOW)).toBeNull();
    expect(devicePatch({ touchedAt: NOW - 60_000, token: TOKEN }, 'apns-device-token', NOW)).toEqual({ push_token: null });
  });

  it('does not trust a clock that went backwards', () => {
    expect(devicePatch({ touchedAt: NOW + 60_000, token: TOKEN }, TOKEN, NOW)).toEqual({ last_used_at: '2026-12-29T20:00:00.000Z' });
  });
});
