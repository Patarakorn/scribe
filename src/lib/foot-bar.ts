import { useEffect, useSyncExternalStore } from 'react';

// A save page can have a bar floating over its foot (the transcript's playback bar, a recording's
// audio bar). The toast, the cards and the recording pill are drawn by the tab layout, far from
// that page, so the page says here how much room its bar takes and they rise above it, as on the
// boards.

let height = 0;
const listeners = new Set<() => void>();

function set(next: number) {
  if (next === height) return;
  height = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** How far whatever floats above the tab bar should rise to clear the page's own bar. 0 when there is none. */
export function useFootBarLift(): number {
  return useSyncExternalStore(subscribe, () => height);
}

/** Claims the room for as long as the calling screen is mounted and has a bar. */
export function useFootBar(lift: number) {
  useEffect(() => {
    set(lift);
    return () => set(0);
  }, [lift]);
}
