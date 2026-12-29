import Animated from 'react-native-reanimated';

import { Press } from '@/components/press';
import { KNOB_EASING, transition } from '@/lib/motion';
import { motion } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

type SwitchProps = { value: boolean; onChange: (next: boolean) => void; label: string; testID?: string };

/** The design's 51 x 31 switch: accent when on, a white knob that slides 20 pt. */
export function Switch({ value, onChange, label, testID }: SwitchProps) {
  const { colors, reduceMotion } = useTheme();
  return (
    <Press
      haptic="toggle"
      flashRadius={16}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value }}
      hitSlop={{ top: 7, bottom: 7, left: 4, right: 4 }}
      testID={testID}
      onPress={() => onChange(!value)}>
      <Animated.View
        style={{
          width: 51,
          height: 31,
          borderRadius: 16,
          backgroundColor: value ? colors.accent : colors.s3,
          ...transition('backgroundColor', motion.switch.track, reduceMotion),
        }}>
        <Animated.View
          style={{
            position: 'absolute',
            top: 2,
            left: 2,
            width: 27,
            height: 27,
            borderRadius: 14,
            backgroundColor: '#ffffff',
            transform: [{ translateX: value ? 20 : 0 }],
            ...transition('transform', motion.switch.knob, reduceMotion, KNOB_EASING),
          }}
        />
      </Animated.View>
    </Press>
  );
}
