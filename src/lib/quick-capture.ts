// The capture link on its way from the router to the capture provider (M15).
//
// A link arrives in `src/app/+native-intent.tsx`, before any screen: possibly before the session
// has been read, and always outside React. It waits here until the capture provider, which only
// exists while someone is signed in, takes it. What it then opens is decided in
// quick-capture-logic.ts.
import { freshRequest, type QuickRequest } from '@/lib/quick-capture-logic';

let pending: { request: QuickRequest; at: number } | null = null;
const listeners = new Set<() => void>();

export const quickCapture = {
  /** A capture link was opened. The newest one wins: two taps open one sheet. */
  push(request: QuickRequest) {
    pending = { request, at: Date.now() };
    for (const listener of [...listeners]) listener();
  },

  /** The link that is waiting, once. Null when there is none, or it waited too long to still be meant. */
  take(): QuickRequest | null {
    const request = freshRequest(pending, Date.now());
    pending = null;
    return request;
  },

  /** Signed out: a link opened now opens nothing, now or after signing in. */
  clear() {
    pending = null;
  },

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
