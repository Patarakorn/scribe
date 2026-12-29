// Every curve, spring and appearing or leaving animation in the app (PRD section 9). Screens take
// them from here and write none of their own, so nothing falls back to a library's default curve
// (Reanimated's is ease-in-out) and no duration lives outside the tokens. A test reads the source
// to keep it so (src/lib/__tests__/motion-logic.test.ts).
//
// Reduce Motion: springs, timings and the presets below follow the system setting by themselves
// (Reanimated's default). CSS-style transitions do not, so they are built with `transition`,
// which takes the setting; the callers of the presets pass `undefined` instead when it is on.
import { cubicBezier, Easing, type EasingFunction, type EasingFunctionFactory, FadeIn, FadeInDown, FadeInLeft, FadeInRight, FadeOut, LinearTransition, ReduceMotion } from 'react-native-reanimated';

import { timed } from '@/lib/motion-logic';
import { motion } from '@/lib/tokens';

// ------------------------------------------------------------------ curves

/** The app's ease-out, for `withTiming` and the presets. */
export const EASE_OUT = Easing.bezier(...motion.ease.out);
/** The same curve for a CSS-style transition. */
export const CSS_EASE_OUT = cubicBezier(...motion.ease.out);
export const RISE_EASING = Easing.bezier(...motion.rise.bezier);
/** The capture sheet's way in: it lands a little past its size and comes back. */
export const SHEET_EASING = Easing.bezier(...motion.sheet.bezier);
export const PRESS_EASING = cubicBezier(...motion.press.bezier);
export const KNOB_EASING = cubicBezier(...motion.switch.bezier);

// ------------------------------------------------------------------ appearing, leaving, reordering

/** Toasts, chips, pills and cards: up 10 pt and in. */
export const RISE = FadeInDown.duration(motion.rise.duration)
  .easing(RISE_EASING)
  .withInitialValues({ opacity: 0, transform: [{ translateY: motion.rise.distance }] });
export const FADE_IN = FadeIn.duration(motion.fade.duration).easing(EASE_OUT);
export const FADE_OUT = FadeOut.duration(motion.fade.duration).easing(EASE_OUT);
/** The rest of a list closing up after a row has left. */
export const REFLOW = LinearTransition.duration(motion.complete.leave).easing(EASE_OUT);
/** The next step of a routine, from the side it is on. */
export const PUSH_NEXT = FadeInRight.duration(motion.push.duration)
  .easing(RISE_EASING)
  .withInitialValues({ opacity: 0, transform: [{ translateX: motion.push.distance }] });
export const PUSH_BACK = FadeInLeft.duration(motion.push.duration)
  .easing(RISE_EASING)
  .withInitialValues({ opacity: 0, transform: [{ translateX: -motion.push.distance }] });

// ------------------------------------------------------------------ springs and timings

/** A released gesture coming to rest, with no overshoot. */
export const SETTLE = motion.spring.settle;
/** Something that was thrown: a slight overshoot, which the finger's speed earns. */
export const SNAP = motion.spring.snap;
/** A strip or a thumb gliding to where it belongs. */
export const GLIDE = { duration: motion.fade.duration, easing: EASE_OUT } as const;
/** A dragged row let go where it was. */
export const DROP = { duration: motion.drop.duration, easing: EASE_OUT } as const;

/**
 * The white flash under a finger. It is the one thing kept with Reduce Motion: a change of
 * brightness that says the touch was felt, with nothing moving (docs/DEVIATIONS.md, M9).
 */
export const flashTiming = (ms: number) => ({ duration: ms, easing: EASE_OUT, reduceMotion: ReduceMotion.Never }) as const;

/** For a sheet's or the drawer's own progress, which the caller has already made instant with Reduce Motion. */
export const presenceEasing = (easing: EasingFunction | EasingFunctionFactory = EASE_OUT) => ({ easing, reduceMotion: ReduceMotion.Never }) as const;

type Property = 'transform' | 'opacity' | 'backgroundColor' | 'borderColor' | 'color';

/** A CSS-style transition for a change of state: ease-out unless told otherwise, and at once with Reduce Motion. */
export function transition(property: Property | Property[], ms: number, reduce: boolean, easing: ReturnType<typeof cubicBezier> | 'linear' = CSS_EASE_OUT) {
  return { transitionProperty: property, transitionDuration: timed(ms, reduce), transitionTimingFunction: easing } as const;
}

/** A loop (the recording dot, the listening bars). The boards draw these swelling and fading evenly, so they ease both ways. */
export function loop(name: Record<string, object>, ms: number, delayMs = 0) {
  return { animationName: name, animationDuration: ms, animationDelay: delayMs, animationTimingFunction: 'ease-in-out', animationIterationCount: 'infinite' } as const;
}

/** Something that plays once as it appears, ease-out. */
export function once(name: Record<string, object>, ms: number) {
  return { animationName: name, animationDuration: ms, animationTimingFunction: CSS_EASE_OUT, animationFillMode: 'both' } as const;
}
