import { useEffect, useState } from 'react';
import { Easing, ReduceMotion, useSharedValue, withTiming, type EasingFunction, type EasingFunctionFactory, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

type Timing = { in: number; out: number; easingIn?: EasingFunction | EasingFunctionFactory };

const EASE_OUT = Easing.out(Easing.quad);

/**
 * For surfaces that animate in and out (sheets): `mounted` stays true until the leaving animation
 * has finished, and `progress` runs 0 → 1 on the way in and back on the way out.
 * Reduce Motion is left to the caller, which fades instead of moving.
 */
export function usePresence(open: boolean, timing: Timing): { mounted: boolean; progress: SharedValue<number> } {
  const [mounted, setMounted] = useState(open);
  const progress = useSharedValue(0);
  if (open && !mounted) setMounted(true);

  const { in: inMs, out: outMs, easingIn = EASE_OUT } = timing;
  useEffect(() => {
    if (open) {
      progress.set(withTiming(1, { duration: inMs, easing: easingIn, reduceMotion: ReduceMotion.Never }));
      return;
    }
    progress.set(
      withTiming(0, { duration: outMs, easing: EASE_OUT, reduceMotion: ReduceMotion.Never }, (finished) => {
        if (finished) scheduleOnRN(setMounted, false);
      }),
    );
  }, [open, progress, inMs, outMs, easingIn]);

  return { mounted, progress };
}
