import { describe, expect, it } from 'vitest';

import { DELETED_TOAST, leavingPhase, parseLeaving, serializeLeaving, shouldKeepOnSignIn, UNDO_LABEL, UNDO_MS, undoLeft, type Leaving } from '@/lib/account-logic';

// Delete account and data (Profile · Account): the sign-in screen with "Account and data deleted"
// and an Undo for seven seconds. What is on the phone is only cleared once the Undo is gone.

const USER = 'a0000001-0000-4000-8000-000000000000';
const STARTED = Date.parse('2026-12-29T20:00:00.000Z');
const marker: Leaving = { userId: USER, requestedAt: '2026-12-29T20:00:00.000Z', startedAt: STARTED };

describe('the words on the board', () => {
  it('says it, and offers the way back, for seven seconds', () => {
    expect(DELETED_TOAST).toBe('Account and data deleted');
    expect(UNDO_LABEL).toBe('Undo');
    expect(UNDO_MS).toBe(7000);
  });
});

describe('leaving', () => {
  it('can be undone while the toast is up', () => {
    expect(leavingPhase(marker, STARTED)).toBe('undo');
    expect(leavingPhase(marker, STARTED + 6999)).toBe('undo');
    expect(undoLeft(marker, STARTED + 2000)).toBe(5000);
  });

  it('is final once the toast has gone', () => {
    expect(leavingPhase(marker, STARTED + 7000)).toBe('final');
    expect(leavingPhase(marker, STARTED + 60_000)).toBe('final');
    expect(undoLeft(marker, STARTED + 60_000)).toBe(0);
  });

  it('is final when the clock makes no sense, so nothing is kept by mistake', () => {
    expect(leavingPhase(marker, STARTED - 5000)).toBe('final');
  });
});

describe('the note left on the phone', () => {
  it('comes back as it was written', () => {
    expect(parseLeaving(serializeLeaving(marker))).toEqual(marker);
  });

  it('is nothing when it is missing or damaged', () => {
    expect(parseLeaving(null)).toBeNull();
    expect(parseLeaving('')).toBeNull();
    expect(parseLeaving('{')).toBeNull();
    expect(parseLeaving(JSON.stringify({ userId: USER }))).toBeNull();
    expect(parseLeaving(JSON.stringify({ ...marker, startedAt: 'soon' }))).toBeNull();
  });

  it('holds no token and no password', () => {
    expect(Object.keys(JSON.parse(serializeLeaving(marker))).sort()).toEqual(['requestedAt', 'startedAt', 'userId']);
  });
});

describe('signing in again before the account was removed', () => {
  it('keeps the account', () => {
    expect(shouldKeepOnSignIn('2026-12-29T20:00:00.000Z')).toBe(true);
  });

  it('does nothing for an account that never asked to leave', () => {
    expect(shouldKeepOnSignIn(null)).toBe(false);
    expect(shouldKeepOnSignIn(undefined)).toBe(false);
  });
});
