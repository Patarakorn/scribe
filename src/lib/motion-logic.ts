// Reduce Motion (PRD section 9: "Honor Reduce Motion by removing animation"), the part that is
// plain arithmetic. With it on, a change still happens; it just takes no time.
import { motion } from '@/lib/tokens';

/** A duration as it is, or nothing with Reduce Motion on. */
export function timed(ms: number, reduce: boolean): number {
  return reduce ? 0 : ms;
}

/** How long a sheet, the drawer or their backdrop takes to come and to go. */
export function presenceTiming(timing: { in: number; out: number }, reduce: boolean): { in: number; out: number } {
  return { in: timed(timing.in, reduce), out: timed(timing.out, reduce) };
}

/**
 * Completing a reminder: it holds, ticked, then leaves. The hold stays with Reduce Motion (it is
 * a pause, not a movement, and gives a mistaken tap its moment to be undone); the leaving is at once.
 */
export function completeTiming(reduce: boolean): { hold: number; leave: number } {
  return { hold: motion.complete.hold, leave: timed(motion.complete.leave, reduce) };
}

/**
 * How a stack brings its next screen in. With Reduce Motion it is simply there: no slide, no
 * fade, and no zoom from the row that was pressed (ZoomLink leaves that out by itself).
 */
export function stackAnimation<Kind extends 'default' | 'fade'>(reduce: boolean, kind: Kind): Kind | 'none' {
  return reduce ? 'none' : kind;
}
