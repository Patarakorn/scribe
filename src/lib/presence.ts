import { useEffect, useState } from 'react';
import { Easing, ReduceMotion, useSharedValue, withTiming, type EasingFunction, type EasingFunctionFactory, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

type Timing = {
  in: number;
  out: number;
  easingIn?: EasingFunction | EasingFunctionFactory;
  /**
   * Where a finger left the surface on its way in (0 to 1), so opening carries on from there
   * instead of starting again from closed. Read and cleared when it opens.
   */
  from?: SharedValue<number>;
};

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

  const { in: inMs, out: outMs, easingIn = EASE_OUT, from } = timing;
  useEffect(() => {
    if (open) {
      const start = from?.get() ?? 0;
      if (start > progress.get()) progress.set(start);
      from?.set(0);
      progress.set(withTiming(1, { duration: inMs, easing: easingIn, reduceMotion: ReduceMotion.Never }));
      return;
    }
    progress.set(
      withTiming(0, { duration: outMs, easing: EASE_OUT, reduceMotion: ReduceMotion.Never }, (finished) => {
        if (finished) scheduleOnRN(setMounted, false);
      }),
    );
  }, [open, progress, inMs, outMs, easingIn, from]);

  return { mounted, progress };
}
