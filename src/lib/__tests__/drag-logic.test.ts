import { describe, expect, it } from 'vitest';

import { followDrag, rubberband, shouldDismiss, shouldOpenDrawer } from '@/lib/drag-logic';

describe('drag to close', () => {
  it('closes past the distance, or on a quick flick that has started to move', () => {
    expect(shouldDismiss(111, 0)).toBe(true);
    expect(shouldDismiss(109, 0)).toBe(false);
    expect(shouldDismiss(30, 900)).toBe(true);
    expect(shouldDismiss(4, 900)).toBe(false);
  });

  it('never closes on a drag or flick the other way', () => {
    expect(shouldDismiss(-200, 0)).toBe(false);
    expect(shouldDismiss(0, -900)).toBe(false);
    expect(shouldDismiss(40, -900)).toBe(false);
  });

  it('takes its own distance and flick speed: the drawer and a toast close sooner than a sheet', () => {
    expect(shouldDismiss(61, 0, { closeAt: 60 })).toBe(true);
    expect(shouldDismiss(59, 0, { closeAt: 60 })).toBe(false);
    expect(shouldDismiss(20, 520, { flick: 500 })).toBe(true);
    expect(shouldDismiss(20, 480, { flick: 500 })).toBe(false);
  });
});

describe('following the finger', () => {
  it('follows 1:1 towards closing', () => {
    expect(followDrag(0)).toBe(0);
    expect(followDrag(42)).toBe(42);
    expect(followDrag(300)).toBe(300);
  });

  it('resists the other way, more the further it goes, and never passes the limit', () => {
    const a = followDrag(-20);
    const b = followDrag(-200);
    expect(a).toBeLessThan(0);
    expect(Math.abs(a)).toBeLessThan(20);
    expect(Math.abs(b)).toBeLessThan(200);
    expect(Math.abs(b) - Math.abs(a)).toBeLessThan(180);
    expect(Math.abs(followDrag(-100_000))).toBeLessThan(400);
  });

  it('rubber-bands symmetrically', () => {
    expect(rubberband(50)).toBeCloseTo(-rubberband(-50));
  });
});

describe('pulling the drawer out from Ask', () => {
  const width = 316;
  it('opens past about a third of its width, or on a flick to the right', () => {
    expect(shouldOpenDrawer(120, 0, width)).toBe(true);
    expect(shouldOpenDrawer(90, 0, width)).toBe(false);
    expect(shouldOpenDrawer(30, 700, width)).toBe(true);
  });

  it('stays shut on a flick back to the left', () => {
    expect(shouldOpenDrawer(150, -700, width)).toBe(false);
    expect(shouldOpenDrawer(-40, 0, width)).toBe(false);
  });
});
