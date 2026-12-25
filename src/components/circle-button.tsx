import type { ColorValue } from 'react-native';

import { Glass, useGlassMode } from '@/components/glass';
import { Icon, type IconName } from '@/components/icon';
import { Press } from '@/components/press';
import { layout } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

type CircleButtonProps = {
  icon: IconName;
  label: string;
  onPress?: () => void;
  color?: ColorValue;
  testID?: string;
};

/** The 44 pt glass circle used at the top of every tab. Without `onPress` it is drawn but not yet active. */
export function CircleButton({ icon, label, onPress, color, testID }: CircleButtonProps) {
  const { colors } = useTheme();
  const side = layout.circleButton;
  // Liquid Glass answers a touch itself; the drawn glass of earlier iOS gets the app's flash.
  const liquid = useGlassMode() === 'liquid';
  return (
    <Press
      onPress={onPress}
      disabled={!onPress}
      flashRadius={side / 2}
      ownFeedback={liquid && Boolean(onPress)}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !onPress }}
      testID={testID}>
      <Glass radius={side / 2} interactive={Boolean(onPress)} style={{ width: side, height: side, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} color={color ?? colors.t1} />
      </Glass>
    </Press>
  );
}
