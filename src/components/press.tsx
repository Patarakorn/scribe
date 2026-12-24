import * as Haptics from 'expo-haptics';
import { useState, type Ref } from 'react';
import { Pressable, type GestureResponderEvent, type PressableProps, type StyleProp, type View, type ViewStyle } from 'react-native';
import Animated, { cubicBezier } from 'react-native-reanimated';

import { motion } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
const PRESS_EASING = cubicBezier(...motion.press.bezier);

export type PressProps = Omit<PressableProps, 'style' | 'children' | 'ref'> & {
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
  /** A light tick under the finger, for toggles and chips (PRD section 9). */
  haptic?: boolean;
  /**
   * Brighten while pressed. Turn it off when the child is a glass surface:
   * a filter on an ancestor makes iOS flatten the layer, and the glass loses its backdrop.
   */
  brighten?: boolean;
  ref?: Ref<View>;
};

/**
 * The design's press feedback: scale to 0.955 and brighten, 160 ms with a small overshoot.
 * Feedback starts on touch down. With Reduce Motion the scale is dropped and only the brightening stays.
 */
export function Press({ style, children, haptic = false, brighten = true, onPressIn, onPressOut, onPress, disabled, ref, ...rest }: PressProps) {
  const { reduceMotion } = useTheme();
  const [pressed, setPressed] = useState(false);
  const active = pressed && !disabled;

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
        if (haptic && process.env.EXPO_OS === 'ios') Haptics.selectionAsync();
        onPress?.(event);
      }}
      style={[
        style,
        {
          transform: [{ scale: active && !reduceMotion ? motion.press.scale : 1 }],
          filter: active && brighten ? [{ brightness: 1.2 }] : undefined,
          transitionProperty: 'transform',
          transitionDuration: reduceMotion ? 0 : motion.press.duration,
          transitionTimingFunction: PRESS_EASING,
        },
      ]}
      {...rest}>
      {children}
    </AnimatedPressable>
  );
}
