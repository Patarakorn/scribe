import { Text } from 'react-native';

import { Press } from '@/components/press';
import { layout } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

type ChipProps = {
  label: string;
  /** Selected: the soft fill with accent text. */
  on?: boolean;
  /** The outlined "add" chip (New Area). */
  outlined?: boolean;
  /** `small` is the 30 pt chip on batch rows. */
  size?: 'regular' | 'small';
  onPress?: () => void;
  testID?: string;
};

/** A choice chip on a dark glass card. The touch area reaches 44 pt even though the chip is shorter. */
export function Chip({ label, on = false, outlined = false, size = 'regular', onPress, testID }: ChipProps) {
  const { colors } = useTheme();
  const small = size === 'small';
  const height = small ? 30 : layout.chip.height;
  return (
    <Press
      haptic="toggle"
      onPress={onPress}
      hitSlop={{ top: (layout.minTouch - height) / 2, bottom: (layout.minTouch - height) / 2 }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={outlined ? undefined : { selected: on }}
      testID={testID}
      style={{
        height,
        paddingHorizontal: small ? 10 : layout.chip.paddingX,
        borderRadius: height / 2,
        justifyContent: 'center',
        backgroundColor: outlined ? 'transparent' : on ? colors.soft : colors.field,
        boxShadow: outlined ? `inset 0 0 0 1.5px ${colors.line}` : undefined,
      }}>
      <Text numberOfLines={1} style={{ fontSize: small ? 13 : 14, fontWeight: '500', color: on ? colors.accent : colors.t2 }}>
        {label}
      </Text>
    </Press>
  );
}

/** The test id for an Area's chip: `chip-fun` for 🎈 Fun. */
export function chipTestID(areaName: string): string {
  return `chip-${areaName.trim().toLowerCase().replace(/\s+/g, '-')}`;
}
