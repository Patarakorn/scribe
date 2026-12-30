// Where the Area menu sits on the screen, and where a tap closes it. No React and nothing native
// here, so it can be tested.
//
// The menu opens beside the card it belongs to and rises clear of the keyboard. Since it holds
// "What goes here" (M13) it is tall enough to cover the middle of the screen, so "a tap in the
// middle closes it" is no longer true: the close target is the strip beside the panel, on the
// side that has more room, and above where a keyboard can reach.

export const MENU_WIDTH = 284;
/** Room the panel needs below its top edge, with the cover choices and "What goes here" showing. */
export const MENU_HEIGHT = 510;
const SIDE = 12;
/** The close target ends this far down the screen. No keyboard reaches higher than half of it. */
const CLOSE_REACH = 0.6;

export type MenuPlace = {
  left: number;
  top: number;
  /** How far the panel moves (negative: up) once the keyboard is fully up. */
  rise: number;
  /** The strip beside the panel that closes the menu. Its middle is never over the panel or the keyboard. */
  close: { left: number; top: number; width: number; height: number };
};

/**
 * `anchor` is the top-left corner of the card (or, on the Area's page, of its title);
 * `topLimit` is the highest the panel's top edge may go.
 */
export function menuPlace(anchor: { x: number; y: number }, window: { width: number; height: number }, topLimit: number): MenuPlace {
  const left = Math.min(Math.max(anchor.x - 20, SIDE), window.width - MENU_WIDTH - SIDE);
  const top = Math.min(Math.max(anchor.y + 70, topLimit), Math.max(topLimit, window.height - MENU_HEIGHT));
  const right = window.width - (left + MENU_WIDTH);
  const close = left > right ? { left: 0, width: left } : { left: left + MENU_WIDTH, width: right };
  return { left, top, rise: topLimit - top, close: { ...close, top: 0, height: Math.round(window.height * CLOSE_REACH) } };
}
