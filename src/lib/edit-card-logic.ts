// The Edited card (M18): Ask changed a save from what the person said, at once, with Undo. Pure,
// so it is tested without a phone; the card and its reads are in components/ask/cards/edit-card.tsx
// and lib/ask.ts.
import type { EditCard } from '@scribe/shared/ask';

import type { Sent } from '@/lib/capture-api';
import type { ToastInput } from '@/lib/toast-logic';

/** What the revision row says now, when it could be read: null when it could not. */
export type RevisionState = { undone_at: string | null } | null | undefined;

/**
 * Whether the card reads "Undone". The stored card is how it was when Ask made it; whether it was
 * undone since is read from its revision, so it holds when the conversation is opened again.
 */
export function editCardUndone(card: EditCard, revision: RevisionState): boolean {
  return card.undone || Boolean(revision?.undone_at);
}

export type UndoOutcome = 'undone' | 'changed' | 'busy' | 'gone' | 'failed';

/** What became of Undo, from the capture function's answer. */
export function undoOutcome(sent: Sent<{ id: string; status: 'undone' }>): UndoOutcome {
  if (sent.ok) return 'undone';
  if (sent.status === 409) return sent.code === 'busy' ? 'busy' : 'changed';
  if (sent.status === 404) return 'gone';
  return 'failed';
}

/** What the person is told when Undo did not go through. Nothing when it did. */
export function undoToast(outcome: UndoOutcome): ToastInput | null {
  switch (outcome) {
    case 'undone':
      return null;
    case 'changed':
      return { text: 'This save changed since. Undo is off.' };
    case 'busy':
      return { text: 'Scribe is writing this save again.', sub: 'Try Undo when it’s done.' };
    case 'gone':
      return { text: 'This save is gone.' };
    case 'failed':
      return { text: 'Couldn’t undo. Try again.' };
  }
}

/** Undo stays on the card while the edit stands. After "changed since", there is nothing it could put back. */
export const undoOffered = (undone: boolean, refused: UndoOutcome | null): boolean => !undone && refused !== 'changed' && refused !== 'gone';
