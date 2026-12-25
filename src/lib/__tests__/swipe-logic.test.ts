import { describe, expect, it } from 'vitest';

import { rowTap, type SwipeState } from '../swipe-logic';

const still: SwipeState = { dragStartedAt: null, settledAt: 0, open: false };

describe('a tap on a row that can be swiped', () => {
  it('opens the row when nothing was swiped', () => {
    expect(rowTap(still, 10_000)).toBe('open');
  });

  it('is not a tap while the row is being dragged: the finger lifts inside the row it moved', () => {
    expect(rowTap({ ...still, dragStartedAt: 9_400 }, 10_000)).toBe('ignore');
  });

  it('is not a tap just after a swipe has let go', () => {
    expect(rowTap({ ...still, settledAt: 9_800 }, 10_000)).toBe('ignore');
    expect(rowTap({ ...still, settledAt: 9_000 }, 10_000)).toBe('open');
  });

  it('closes an open row instead of opening the save', () => {
    expect(rowTap({ ...still, open: true, settledAt: 2_000 }, 10_000)).toBe('close');
  });

  it('does not block taps for good when a drag never reported its end', () => {
    expect(rowTap({ ...still, dragStartedAt: 1_000 }, 60_000)).toBe('open');
  });
});
