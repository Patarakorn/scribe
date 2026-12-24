import { Text, type StyleProp, type ViewStyle } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { Press } from '@/components/press';
import { layout } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

type PrimaryButtonProps = {
  label: string;
  onPress?: () => void;
  /** `quiet` is the grey, content-width button used in empty states. */
  tone?: 'primary' | 'quiet';
  /** Looks unavailable and ignores taps. */
  dimmed?: boolean;
  /** Not built yet in this milestone: drawn as on the board, but does nothing. */
  inert?: boolean;
  icon?: IconName;
  height?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

export function PrimaryButton({
  label,
  onPress,
  tone = 'primary',
  dimmed = false,
  inert = false,
  icon,
  height = layout.primaryButton.height,
  style,
  testID,
}: PrimaryButtonProps) {
  const { colors } = useTheme();
  const quiet = tone === 'quiet';
  const background = dimmed ? colors.disabled : quiet ? colors.s2 : colors.t1;
  const foreground = dimmed ? colors.t3 : quiet ? colors.t1 : colors.bg;
  const off = dimmed || inert;
  return (
    <Press
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off }}
      testID={testID}
      style={[
        {
          height,
          borderRadius: height / 2,
          backgroundColor: background,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          paddingHorizontal: quiet ? 22 : 0,
          alignSelf: quiet ? 'center' : 'stretch',
        },
        style,
      ]}>
      {icon ? <Icon name={icon} small color={foreground} /> : null}
      <Text style={{ fontSize: 16, fontWeight: '600', color: foreground }}>{label}</Text>
    </Press>
  );
}
