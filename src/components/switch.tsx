import * as Haptics from 'expo-haptics';
import { Pressable } from 'react-native';
import Animated, { cubicBezier } from 'react-native-reanimated';

import { useTheme } from '@/providers/theme';

const KNOB_EASING = cubicBezier(0.2, 0.9, 0.3, 1.15);

type SwitchProps = { value: boolean; onChange: (next: boolean) => void; label: string; testID?: string };

/** The design's 51 x 31 switch: accent when on, a white knob that slides 20 pt. */
export function Switch({ value, onChange, label, testID }: SwitchProps) {
  const { colors, reduceMotion } = useTheme();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value }}
      hitSlop={{ top: 7, bottom: 7, left: 4, right: 4 }}
      testID={testID}
      onPress={() => {
        if (process.env.EXPO_OS === 'ios') Haptics.selectionAsync();
        onChange(!value);
      }}>
      <Animated.View
        style={{
          width: 51,
          height: 31,
          borderRadius: 16,
          backgroundColor: value ? colors.accent : colors.s3,
          transitionProperty: 'backgroundColor',
          transitionDuration: reduceMotion ? 0 : 140,
          transitionTimingFunction: 'ease-out',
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
            transitionProperty: 'transform',
            transitionDuration: reduceMotion ? 0 : 180,
            transitionTimingFunction: KNOB_EASING,
          }}
        />
      </Animated.View>
    </Pressable>
  );
}
