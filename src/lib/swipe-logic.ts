// Rows that swipe left to a button (PRD 6.4). The row moves with the finger, so a swipe ends with
// the finger still inside the row, and the row's own press would count it as a tap.

export type SwipeState = {
  /** When a drag on any row began, until it lets go. */
  dragStartedAt: number | null;
  /** When the last swipe let go and the row began to settle open or shut. */
  settledAt: number;
  /** A row is showing its button. */
  open: boolean;
};

/** A press that arrives this soon after a swipe let go is the end of that swipe. */
const SETTLE_MS = 350;
/** A drag that never reported its end stops counting after this long. */
const DRAG_LIMIT_MS = 8_000;

/** What a press on a row means: open the save, close the row that is showing its button, or nothing. */
export function rowTap(state: SwipeState, now: number): 'open' | 'close' | 'ignore' {
  if (state.dragStartedAt !== null && now - state.dragStartedAt < DRAG_LIMIT_MS) return 'ignore';
  if (now - state.settledAt < SETTLE_MS) return 'ignore';
  return state.open ? 'close' : 'open';
}
