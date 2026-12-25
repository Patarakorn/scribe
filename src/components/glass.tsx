import { BlurView } from 'expo-blur';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View, type ViewProps } from 'react-native';

import { glass } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

/** iOS 26 and later draw real Liquid Glass. Checked once: it cannot change while the app runs. */
const LIQUID_GLASS = process.env.EXPO_OS === 'ios' && isLiquidGlassAvailable() && isGlassEffectAPIAvailable();

const SHADOW = `0 ${glass.shadow.offsetY}px ${glass.shadow.radius * 2}px rgba(0,0,0,${glass.shadow.opacity})`;
const RIM = `inset 0 1px 0 ${glass.highlight}, inset 0 0 0 0.5px ${glass.border}`;

export type GlassMode = 'liquid' | 'blur' | 'solid';

/** Which drawing the surface uses. Exported so the gallery and the tab bar can react to it. */
export function useGlassMode(variant: 'regular' | 'dark' = 'regular', fades = false): GlassMode {
  const { contrast, reduceTransparency } = useTheme();
  if (reduceTransparency || contrast === 'increased') return 'solid';
  // The toast's dark glass is 90% opaque in the design, so it is always drawn with the gradient.
  return LIQUID_GLASS && variant === 'regular' && !fades ? 'liquid' : 'blur';
}

export type GlassProps = ViewProps & {
  /** `dark` is the toast surface. */
  variant?: 'regular' | 'dark';
  radius: number;
  /** Only for real controls on iOS 26: the glass reacts to touch. */
  interactive?: boolean;
  /** The surface fades in and out. A native glass view cannot be faded, so it is drawn with the blur and gradient. */
  fades?: boolean;
};

/**
 * The app's one glass surface (PRD section 9).
 * - iOS 26+: Liquid Glass.
 * - Earlier iOS: background blur, the design's gradient, a top highlight, a hairline and a soft shadow.
 * - Reduce Transparency or increased contrast: a solid surface with a 1.5 pt outline.
 */
export function Glass({ variant = 'regular', radius, interactive = false, fades = false, style, children, ...rest }: GlassProps) {
  const mode = useGlassMode(variant, fades);
  const shape = { borderRadius: radius };

  if (mode === 'liquid') {
    return (
      <GlassView glassEffectStyle="regular" colorScheme="dark" isInteractive={interactive} style={[shape, style]} {...rest}>
        {children}
      </GlassView>
    );
  }

  if (mode === 'solid') {
    return (
      <View style={[shape, { backgroundColor: glass.solid[variant], boxShadow: SHADOW }, style]} {...rest}>
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            shape,
            { borderWidth: glass.contrastOutline.width, borderColor: glass.contrastOutline.color },
          ]}
        />
        {children}
      </View>
    );
  }

  return (
    <View style={[shape, { boxShadow: SHADOW }, style]} {...rest}>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, shape, { overflow: 'hidden' }]}>
        <BlurView tint="dark" intensity={variant === 'dark' ? 30 : 40} style={StyleSheet.absoluteFill} />
        <LinearGradient colors={glass[variant].gradient} style={StyleSheet.absoluteFill} />
      </View>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, shape, { boxShadow: RIM }]} />
      {children}
    </View>
  );
}
