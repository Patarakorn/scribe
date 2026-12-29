// "Delete account and data" (Profile · Account, PRD 14), the part with no React and nothing
// native in it. Tapping the row lands on sign-in with a toast and an Undo. While the toast is up
// the account can come back whole; once it has gone, what is on the phone is cleared, and the
// server removes the account a little later (workers/src/pipeline/account.ts).

export const DELETED_TOAST = 'Account and data deleted';
export const UNDO_LABEL = 'Undo';
/** How long the Undo is offered, as on the board. */
export const UNDO_MS = 7000;
// Not drawn on the boards (PRD 17): in the words of the app's other failures.
export const DELETE_FAILED = 'Couldn’t delete the account. Try again.';
export const UNDO_FAILED = 'Couldn’t undo that.';
/** After an Undo that could not reach the server, how long it stays on offer. The server waits longer than both together. */
export const UNDO_RETRY_MS = 5000;

/**
 * The note left on the phone while an account is leaving, so that an app killed mid-way still
 * clears the phone at its next launch. It names the person and the moment, and holds no secret.
 */
export type Leaving = { userId: string; requestedAt: string; startedAt: number };

/** `undo` while the toast is up. Anything else, a clock that went backwards included, is final. */
export function leavingPhase(marker: Leaving, now: number): 'undo' | 'final' {
  const since = now - marker.startedAt;
  return since >= 0 && since < UNDO_MS ? 'undo' : 'final';
}

/** Milliseconds of Undo left. */
export function undoLeft(marker: Leaving, now: number): number {
  return leavingPhase(marker, now) === 'undo' ? UNDO_MS - (now - marker.startedAt) : 0;
}

export function serializeLeaving(marker: Leaving): string {
  return JSON.stringify({ userId: marker.userId, requestedAt: marker.requestedAt, startedAt: marker.startedAt });
}

export function parseLeaving(text: string | null | undefined): Leaving | null {
  if (!text) return null;
  try {
    const value = JSON.parse(text) as Partial<Leaving> | null;
    if (!value || typeof value.userId !== 'string' || typeof value.requestedAt !== 'string' || typeof value.startedAt !== 'number' || !Number.isFinite(value.startedAt)) return null;
    return { userId: value.userId, requestedAt: value.requestedAt, startedAt: value.startedAt };
  } catch {
    return null;
  }
}

/** Signing in to an account that asked to leave and is still there means the person wants it: it is kept. */
export function shouldKeepOnSignIn(stamp: string | null | undefined): boolean {
  return typeof stamp === 'string' && stamp.length > 0;
}
