import { View } from 'react-native';
import Animated from 'react-native-reanimated';

/** The dot beside "Live", on the pill and on the row: it breathes while recording and is still when paused. */
const PULSE = { '50%': { opacity: 0.35 } } as const;

export function RecordingDot({ size, color, pulsing }: { size: number; color: string; pulsing: boolean }) {
  return (
    <Animated.View
      style={[
        { width: size, height: size, borderRadius: size / 2, backgroundColor: color },
        pulsing ? { animationName: PULSE, animationDuration: 1200, animationTimingFunction: 'ease-in-out', animationIterationCount: 'infinite' } : null,
      ]}
    />
  );
}

/**
 * The microphone's loudness as bars, newest on the right. Each bar is one reading, so the picture
 * moves with the voice and stands still when the recording is paused.
 */
export function Waveform({ levels, height, bar, gap, color, floor = 0.1 }: { levels: readonly number[]; height: number; bar: number; gap: number; color: string; floor?: number }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap, height }}>
      {levels.map((level, index) => (
        <View key={index} style={{ width: bar, height: Math.max(floor, Math.min(1, level)) * height, borderRadius: bar / 2, backgroundColor: color }} />
      ))}
    </View>
  );
}
