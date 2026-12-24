import MaskedViewBase from '@react-native-masked-view/masked-view';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import type { ComponentType, ReactElement, ReactNode } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

import { useTheme } from '@/providers/theme';

const MaskedView = MaskedViewBase as unknown as ComponentType<ViewProps & { maskElement: ReactElement; children: ReactNode }>;

/** Where the board's mask is solid, as a share of the fade's height from its outer edge. */
const SOLID = { top: 0.68, bottom: 0.45 };

function withAlpha(hex: string, alpha: number) {
  return `${hex}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`;
}

/**
 * Content fades into the background at the top and bottom of a screen instead of meeting a hard edge.
 * The stops reproduce the board's gradient multiplied by its mask, over a light blur of what scrolls underneath.
 */
export function EdgeFade({ edge, height }: { edge: 'top' | 'bottom'; height: number }) {
  const { colors, reduceTransparency } = useTheme();
  const bg = colors.bg;
  const top = edge === 'top';
  const stops = top
    ? ([
        [0, 1],
        [0.6, 1],
        [0.68, 0.8],
        [0.84, 0.2],
        [1, 0],
      ] as const)
    : ([
        [0, 0],
        [0.3, 0.12],
        [0.55, 0.55],
        [0.82, 1],
        [1, 1],
      ] as const);
  const place = { position: 'absolute', left: 0, right: 0, height, ...(top ? { top: 0 } : { bottom: 0 }) } as const;
  const solid = SOLID[edge];
  return (
    <View pointerEvents="none" style={place}>
      {reduceTransparency ? null : (
        <MaskedView
          style={StyleSheet.absoluteFill}
          maskElement={
            <LinearGradient
              colors={top ? ['#000', '#000', 'transparent'] : ['transparent', '#000', '#000']}
              locations={top ? [0, solid, 1] : [0, 1 - solid, 1]}
              style={StyleSheet.absoluteFill}
            />
          }>
          <BlurView tint="dark" intensity={10} style={StyleSheet.absoluteFill} />
        </MaskedView>
      )}
      <LinearGradient
        colors={stops.map(([, alpha]) => withAlpha(bg, alpha)) as [string, string, ...string[]]}
        locations={stops.map(([at]) => at) as [number, number, ...number[]]}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}
