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

// ------------------------------------------------------------------ sheets drawn above the capture sheet
//
// The capture sheet is not the front-most thing in the tabs: the reminder sheet, the question
// before the system asks about notifications, and the capture sheet's own questions about the
// camera and the microphone are drawn above it. A capture link that opened the sheet then would
// open it underneath, and `mode=record` would start a recording nobody sees. The capture
// provider cannot read those sheets' state (the reminders provider is nested inside it), so
// each of them says here while it is open. (The compose sheet and the New Area sheet are the
// capture provider's own, and it knows them without this.)

const above = new Set<string>();
const aboveListeners = new Set<() => void>();

export const sheetsAbove = {
  /** A sheet drawn above the capture sheet opened or closed. `name` is the sheet's own. */
  set(name: string, open: boolean) {
    if (above.has(name) === open) return;
    if (open) above.add(name);
    else above.delete(name);
    for (const listener of [...aboveListeners]) listener();
  },

  /** True while any of them is open. */
  any: (): boolean => above.size > 0,

  subscribe(listener: () => void): () => void {
    aboveListeners.add(listener);
    return () => {
      aboveListeners.delete(listener);
    };
  },
};
