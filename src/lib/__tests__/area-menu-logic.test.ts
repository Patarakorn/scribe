import { describe, expect, it } from 'vitest';

import { MENU_HEIGHT, MENU_WIDTH, menuPlace } from '@/lib/area-menu-logic';

// iPhone SE, 16, 16 Pro, 16 Plus, 16 Pro Max: the window and the top the menu may not pass.
const SCREENS = [
  { width: 375, height: 667, topLimit: 31, keyboard: 260 },
  { width: 393, height: 852, topLimit: 70, keyboard: 336 },
  { width: 402, height: 874, topLimit: 73, keyboard: 336 },
  { width: 430, height: 932, topLimit: 70, keyboard: 346 },
  { width: 440, height: 956, topLimit: 73, keyboard: 346 },
];

const inside = (point: { x: number; y: number }, box: { left: number; top: number; width: number; height: number }) =>
  point.x >= box.left && point.x <= box.left + box.width && point.y >= box.top && point.y <= box.top + box.height;

describe('where the Area menu sits, and where a tap closes it', () => {
  it('keeps the panel on the screen and below the top it may not pass', () => {
    for (const screen of SCREENS) {
      for (let x = 0; x <= screen.width; x += 13) {
        for (let y = 0; y <= screen.height; y += 37) {
          const place = menuPlace({ x, y }, screen, screen.topLimit);
          expect(place.left).toBeGreaterThanOrEqual(12);
          expect(place.left + MENU_WIDTH).toBeLessThanOrEqual(screen.width - 12);
          expect(place.top).toBeGreaterThanOrEqual(screen.topLimit);
          // With the keyboard up the panel rises to the top it may not pass, never further.
          expect(place.top + place.rise).toBe(screen.topLimit);
        }
      }
    }
  });

  it('has a close target whose middle is outside the panel, keyboard down and up, wherever the menu opened', () => {
    for (const screen of SCREENS) {
      for (let x = 0; x <= screen.width; x += 13) {
        for (let y = 0; y <= screen.height; y += 37) {
          const place = menuPlace({ x, y }, screen, screen.topLimit);
          const middle = { x: place.close.left + place.close.width / 2, y: place.close.top + place.close.height / 2 };
          // The panel may be shorter than the room kept for it, never taller: the whole room counts as panel.
          const resting = { left: place.left, top: place.top, width: MENU_WIDTH, height: MENU_HEIGHT };
          const lifted = { ...resting, top: place.top + place.rise };
          expect(inside(middle, resting)).toBe(false);
          expect(inside(middle, lifted)).toBe(false);
          // Not under the keyboard either, and wide enough to be a touch target of its own.
          expect(middle.y).toBeLessThan(screen.height - screen.keyboard);
          expect(place.close.width).toBeGreaterThanOrEqual(44);
          expect(place.close.left).toBeGreaterThanOrEqual(0);
          expect(place.close.left + place.close.width).toBeLessThanOrEqual(screen.width);
        }
      }
    }
  });

  it('puts the close target on the wider side of the panel', () => {
    const screen = SCREENS[2];
    // A card in the left column: the panel hugs the left edge, the room is on the right.
    const leftCard = menuPlace({ x: 16, y: 200 }, screen, screen.topLimit);
    expect(leftCard.left).toBe(12);
    expect(leftCard.close.left).toBe(12 + MENU_WIDTH);
    // A card in the right column: the panel is pushed to the right edge, the room is on the left.
    const rightCard = menuPlace({ x: 209, y: 200 }, screen, screen.topLimit);
    expect(rightCard.left).toBe(screen.width - MENU_WIDTH - 12);
    expect(rightCard.close.left).toBe(0);
    expect(rightCard.close.width).toBe(rightCard.left);
    // On the Area's own page the menu hangs from the top left.
    const page = menuPlace({ x: 16, y: 57 }, screen, screen.topLimit);
    expect(page.close.left).toBe(12 + MENU_WIDTH);
  });
});
