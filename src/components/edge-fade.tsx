import { LinearGradient } from 'expo-linear-gradient';

import { useTheme } from '@/providers/theme';

function withAlpha(hex: string, alpha: number) {
  return `${hex}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`;
}

/**
 * Content fades into the background at the top and bottom of a screen instead of meeting a hard edge.
 * The stops reproduce the board's gradient multiplied by its mask.
 */
export function EdgeFade({ edge, height }: { edge: 'top' | 'bottom'; height: number }) {
  const { colors } = useTheme();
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
  return (
    <LinearGradient
      pointerEvents="none"
      colors={stops.map(([, alpha]) => withAlpha(bg, alpha)) as [string, string, ...string[]]}
      locations={stops.map(([at]) => at) as [number, number, ...number[]]}
      style={{ position: 'absolute', left: 0, right: 0, height, ...(top ? { top: 0 } : { bottom: 0 }) }}
    />
  );
}
