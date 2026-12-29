// A save the person moved (M13). The server is told where it was, so a reminder added from the
// save follows it and a reminder still only suggested is made again (capture's `moved` action).
import type { CaptureRequest } from '@scribe/shared/capture';

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));

/** The request to send after a save was filed, or null when there is nothing to tell. */
export function movedRequest(itemId: string, was: readonly string[], now: readonly string[], assignedBy: 'ai' | 'user'): Extract<CaptureRequest, { action: 'moved' }> | null {
  // Filing by Scribe (the review card settling) is not a move, and a save that was nowhere had no Areas to inherit.
  if (assignedBy !== 'user' || was.length === 0 || now.length === 0 || sameSet(was, now)) return null;
  return { action: 'moved', id: itemId, was_area_ids: [...was] };
}
