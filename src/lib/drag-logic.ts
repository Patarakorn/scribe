/**
 * The numbers behind dragging a surface away: sheets and toasts down, the drawer to the left,
 * and pulling the drawer out from Ask. Pure, so they run on the UI thread and in tests.
 */

/** A sheet closes once dragged this far, as on the board. */
export const DISMISS_DRAG = 110;
const FLICK_VELOCITY = 600;
/** A flick still has to have started to move, so a tap that jitters does not close anything. */
const FLICK_MIN_DRAG = 12;

type Thresholds = { closeAt?: number; flick?: number };

/**
 * `distance` and `velocity` are measured towards closing (down for a sheet, left for the drawer).
 * Past the distance, or a quick flick that way: a flick should not have to travel the whole way.
 */
export function shouldDismiss(distance: number, velocity: number, { closeAt = DISMISS_DRAG, flick = FLICK_VELOCITY }: Thresholds = {}): boolean {
  'worklet';
  if (velocity < 0 && distance < closeAt * 2) return false;
  if (distance > closeAt) return true;
  return distance >= FLICK_MIN_DRAG && velocity >= flick;
}

/** Past an edge, the surface follows less the further it goes, and never more than `dimension`. */
export function rubberband(overshoot: number, dimension = 400, constant = 0.55): number {
  'worklet';
  const amount = Math.abs(overshoot);
  return (Math.sign(overshoot) * (amount * dimension * constant)) / (dimension + constant * amount);
}

/** 1:1 towards closing; the other way it resists. */
export function followDrag(translation: number): number {
  'worklet';
  return translation >= 0 ? translation : rubberband(translation);
}

const OPEN_SHARE = 0.33;
const OPEN_FLICK = 500;

/** Pulled from Ask: the drawer opens past a third of its width, or on a flick to the right. */
export function shouldOpenDrawer(dx: number, vx: number, width: number): boolean {
  'worklet';
  if (vx <= -OPEN_FLICK / 2) return false;
  if (dx > width * OPEN_SHARE) return true;
  return dx >= FLICK_MIN_DRAG && vx >= OPEN_FLICK;
}
