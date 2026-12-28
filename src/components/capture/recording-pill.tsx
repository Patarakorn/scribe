import { Text, View } from 'react-native';
import Animated, { Easing, FadeInDown, FadeOut } from 'react-native-reanimated';

import { RecordingDot, Waveform } from '@/components/capture/waveform';
import { Glass } from '@/components/glass';
import { Press } from '@/components/press';
import { useFrame } from '@/lib/frame';
import { pillLabel } from '@/lib/recorder/recorder-logic';
import { motion } from '@/lib/tokens';
import { useCapture } from '@/providers/capture';
import { useRecorder } from '@/providers/recorder';
import { useTheme } from '@/providers/theme';

/** How much higher the toast and the cards sit while the pill shows, as on the board. */
export const PILL_LIFT = 54;

const RISE = FadeInDown.duration(motion.rise.duration)
  .easing(Easing.bezier(...motion.rise.bezier))
  .withInitialValues({ opacity: 0, transform: [{ translateY: motion.rise.distance }] });
const LEAVE = FadeOut.duration(motion.fade.duration);

/**
 * The recording pill (PRD 8.1): shows on every tab while a recording runs with the recorder put
 * away. Dot, clock and a small waveform; "Paused 48:12" when paused. A tap opens the recorder.
 */
export function RecordingPill({ lift }: { lift: number }) {
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const { view } = useRecorder();
  const { sheetOpen, step, openRecorder } = useCapture();
  if (!view || (sheetOpen && step === 'record')) return null;
  const still = view.paused || view.interrupted;
  const label = pillLabel(still, view.clock);

  return (
    <Animated.View entering={reduceMotion ? undefined : RISE} exiting={reduceMotion ? undefined : LEAVE} pointerEvents="box-none" style={{ position: 'absolute', right: 16, bottom: frame.bottom(lift) }}>
      <Press
        onPress={openRecorder}
        flashRadius={22}
        accessibilityRole="button"
        accessibilityLabel={still ? label : `Recording ${label}`}
        accessibilityHint="Opens the recorder"
        testID="recording-pill">
        <Glass radius={22} style={{ height: 44, paddingLeft: 13, paddingRight: 14, flexDirection: 'row', alignItems: 'center', gap: 9 }}>
          <RecordingDot size={10} color={still ? colors.t3 : colors.red} pulsing={!still && !reduceMotion} />
          <Text style={{ fontSize: 14.5, fontWeight: '600', fontVariant: ['tabular-nums'], color: colors.t1 }}>{label}</Text>
          <View style={{ width: 22.5 }}>
            <Waveform levels={view.levels.slice(-5)} height={18} bar={2.5} gap={2.5} color={colors.t2} floor={0.2} />
          </View>
        </Glass>
      </Press>
    </Animated.View>
  );
}
