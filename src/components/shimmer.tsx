import MaskedViewBase from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import type { ComponentType, ReactElement, ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewProps, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { motion } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

// The package's class type predates React 19's; at run time it is an ordinary native view.
const MaskedView = MaskedViewBase as unknown as ComponentType<ViewProps & { maskElement: ReactElement; children: ReactNode }>;

// The band of light travels one full tile to the right, then starts again, as on the boards.
const SWEEP = { from: { transform: [{ translateX: '-50%' }] }, to: { transform: [{ translateX: '0%' }] } } as const;
const STOPS = [0, 0.3, 0.5, 0.7, 1] as const;

function Sweep({ base, light }: { base: string; light: string }) {
  const colors = [base, base, light, base, base] as const;
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 0,
        width: '400%',
        flexDirection: 'row',
        animationName: SWEEP,
        animationDuration: motion.shimmer.duration,
        animationTimingFunction: 'linear',
        animationIterationCount: 'infinite',
      }}>
      <LinearGradient colors={colors} locations={STOPS} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={{ flex: 1 }} />
      <LinearGradient colors={colors} locations={STOPS} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={{ flex: 1 }} />
    </Animated.View>
  );
}

/** A placeholder block for something still being read. Still with Reduce Motion. */
export function Shimmer({ style }: { style?: StyleProp<ViewStyle> }) {
  const { colors, reduceMotion } = useTheme();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[{ backgroundColor: colors.s2, overflow: 'hidden' }, style]}>
      {reduceMotion ? null : <Sweep base={colors.s2} light={colors.s3} />}
    </View>
  );
}

/** Text with the same light passing through it. With Reduce Motion it is plain secondary text. */
export function ShimmerText({ children, style }: { children: string; style?: StyleProp<TextStyle> }) {
  const { colors, reduceMotion } = useTheme();
  if (reduceMotion) return <Text style={[style, { color: colors.t2 }]}>{children}</Text>;
  return (
    // Sized by its text and nothing else; the row it sits in decides how it lines up.
    <MaskedView accessible accessibilityLabel={children} maskElement={<Text style={[style, { color: '#000' }]}>{children}</Text>}>
      {/* Sizes the box; the colour comes from the gradient behind the mask. */}
      <Text style={[style, { opacity: 0 }]}>{children}</Text>
      <View style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}>
        <Sweep base={colors.t3} light={colors.t1} />
      </View>
    </MaskedView>
  );
}
