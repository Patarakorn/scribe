import * as Haptics from 'expo-haptics';
import { useState, type Ref } from 'react';
import { Pressable, StyleSheet, type GestureResponderEvent, type PressableProps, type StyleProp, type View, type ViewStyle } from 'react-native';
import Animated, { cubicBezier, ReduceMotion, useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';

import { motion } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
const PRESS_EASING = cubicBezier(...motion.press.bezier);
/** The flash of a control that draws no shape of its own, such as words alone. */
const PLAIN_RADIUS = 12;

export type PressProps = Omit<PressableProps, 'style' | 'children' | 'ref'> & {
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
  /** A light tick under the finger, for toggles and chips (PRD section 9). */
  haptic?: boolean;
  /**
   * The corner radius of the white flash. It follows the `borderRadius` in `style`;
   * set this when the shape comes from a child, such as a glass circle.
   */
  flashRadius?: number;
  /**
   * The control reacts to touch by itself, so the flash and the scale are left out. Only for
   * interactive Liquid Glass, which swells and lights up under the finger; a second flash on top
   * of it shows as a ring inside the glass.
   */
  ownFeedback?: boolean;
  ref?: Ref<View>;
};

/**
 * The app's press feedback: a white flash and a scale to 0.955, 160 ms with a small overshoot.
 * Feedback starts on touch down. With Reduce Motion the scale is dropped and the flash stays.
 *
 * The flash is a layer inside the control, not a filter on it: a filter on an ancestor makes iOS
 * flatten the layer, and a glass child would lose its backdrop.
 */
export function Press({ style, children, haptic = false, flashRadius, ownFeedback = false, onPressIn, onPressOut, onPress, disabled, ref, ...rest }: PressProps) {
  const { reduceMotion } = useTheme();
  const [pressed, setPressed] = useState(false);
  const active = pressed && !disabled && !ownFeedback;

  const flash = useSharedValue(0);
  const flashStyle = useAnimatedStyle(() => ({ opacity: flash.get() }));
  const shape = StyleSheet.flatten(style);
  const radius = flashRadius ?? (typeof shape?.borderRadius === 'number' ? shape.borderRadius : PLAIN_RADIUS);

  return (
    <AnimatedPressable
      // Reanimated types the ref as its own wrapper; at run time it is the underlying view.
      ref={ref as never}
      disabled={disabled}
      pressRetentionOffset={12}
      onPressIn={(event: GestureResponderEvent) => {
        setPressed(true);
        flash.set(withTiming(motion.flash.opacity, { duration: motion.flash.in, reduceMotion: ReduceMotion.Never }));
        onPressIn?.(event);
      }}
      onPressOut={(event: GestureResponderEvent) => {
        setPressed(false);
        // It reaches full strength first, so a tap shorter than the way up still shows.
        flash.set(
          withSequence(
            withTiming(motion.flash.opacity, { duration: motion.flash.in, reduceMotion: ReduceMotion.Never }),
            withTiming(0, { duration: motion.flash.out, reduceMotion: ReduceMotion.Never }),
          ),
        );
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
          transitionProperty: 'transform',
          transitionDuration: reduceMotion ? 0 : motion.press.duration,
          transitionTimingFunction: PRESS_EASING,
        },
      ]}
      {...rest}>
      {children}
      {ownFeedback ? null : (
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: '#ffffff', borderRadius: radius, borderCurve: shape?.borderCurve }, flashStyle]}
        />
      )}
    </AnimatedPressable>
  );
}
