import { useState, type Ref } from 'react';
import { Pressable, StyleSheet, type GestureResponderEvent, type PressableProps, type StyleProp, type View, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { haptic as feel, type HapticEvent } from '@/lib/haptics';
import { PRESS_EASING, transition } from '@/lib/motion';
import { motion } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
/** How far a pressed control dims. Enough to see on words alone, not so much that a card blinks. */
const PRESSED_OPACITY = 0.62;

export type PressProps = Omit<PressableProps, 'style' | 'children' | 'ref'> & {
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
  /**
   * What the finger feels on a tap (PRD section 9). `true` is the light tick of a tick or a chip;
   * a name from haptics-logic.ts says otherwise, such as `picked` for a choice among several.
   */
  haptic?: boolean | HapticEvent;
  /**
   * The control reacts to touch by itself, so the dim and the scale are left out. Only for
   * interactive Liquid Glass, which swells and lights up under the finger.
   */
  ownFeedback?: boolean;
  ref?: Ref<View>;
};

/**
 * The app's press feedback: the control dims and scales to 0.955, 160 ms with a small overshoot.
 * Feedback starts on touch down. With Reduce Motion the scale is dropped and the dim stays: a
 * change of brightness that says the touch was felt, with nothing moving.
 *
 * Until M10 this was a white flash laid over the control. On words alone and on wide cards it
 * showed as a pale block that was not part of the design, so it went (docs/DEVIATIONS.md, M10).
 */
export function Press({ style, children, haptic = false, ownFeedback = false, onPressIn, onPressOut, onPress, disabled, ref, ...rest }: PressProps) {
  const { reduceMotion } = useTheme();
  const [pressed, setPressed] = useState(false);
  const active = pressed && !disabled && !ownFeedback;
  // A control that is already faint (a button that is off) dims from there.
  const own = StyleSheet.flatten(style)?.opacity;
  const resting = typeof own === 'number' ? own : 1;

  return (
    <AnimatedPressable
      // Reanimated types the ref as its own wrapper; at run time it is the underlying view.
      ref={ref as never}
      disabled={disabled}
      pressRetentionOffset={12}
      onPressIn={(event: GestureResponderEvent) => {
        setPressed(true);
        onPressIn?.(event);
      }}
      onPressOut={(event: GestureResponderEvent) => {
        setPressed(false);
        onPressOut?.(event);
      }}
      onPress={(event: GestureResponderEvent) => {
        if (haptic) feel(haptic === true ? 'tick' : haptic);
        onPress?.(event);
      }}
      style={[
        style,
        {
          opacity: active ? resting * PRESSED_OPACITY : resting,
          transform: [{ scale: active && !reduceMotion ? motion.press.scale : 1 }],
          // The dim is feedback, not motion: it stays with Reduce Motion, and is at once then.
          ...transition(['transform', 'opacity'], motion.press.duration, reduceMotion, PRESS_EASING),
        },
      ]}
      {...rest}>
      {children}
    </AnimatedPressable>
  );
}
