import { Text, View, type ColorValue } from 'react-native';
import Animated from 'react-native-reanimated';

import { Glass } from '@/components/glass';
import { Icon, type IconName } from '@/components/icon';
import { Press } from '@/components/press';
import { FADE_IN, FADE_OUT } from '@/lib/motion';
import { useTheme } from '@/providers/theme';

type Props = {
  count: number;
  /** Why Combine cannot be done with what is picked: it is drawn faint, and a tap says why. */
  combineBlocked: boolean;
  onMove: () => void;
  onNew: () => void;
  onCombine: () => void;
  onDelete: () => void;
  bottom: number;
};

/**
 * What can be done with the saves picked in an Area (M17), in the place of the Ask pill: a toolbar
 * as Mail and Photos have while choosing, with how many are picked above it. Nothing picked, nothing to do.
 */
export function SelectBar({ count, combineBlocked, onMove, onNew, onCombine, onDelete, bottom }: Props) {
  const { colors, reduceMotion } = useTheme();
  const none = count === 0;
  const actions: { key: string; label: string; icon: IconName; color: ColorValue; faint: boolean; onPress: () => void }[] = [
    { key: 'move', label: 'Move', icon: 'out', color: colors.t1, faint: false, onPress: onMove },
    { key: 'new', label: 'New Area', icon: 'plus', color: colors.t1, faint: false, onPress: onNew },
    { key: 'combine', label: 'Combine', icon: 'copy', color: colors.t1, faint: combineBlocked, onPress: onCombine },
    { key: 'delete', label: 'Delete', icon: 'trash', color: colors.red, faint: false, onPress: onDelete },
  ];
  return (
    <Animated.View
      entering={reduceMotion ? undefined : FADE_IN}
      exiting={reduceMotion ? undefined : FADE_OUT}
      pointerEvents="box-none"
      style={{ position: 'absolute', left: 16, right: 16, bottom }}>
      <Glass radius={26} style={{ paddingTop: 10, paddingBottom: 4, paddingHorizontal: 6 }}>
        <Text accessibilityLiveRegion="polite" testID="bulk-count" style={{ textAlign: 'center', fontSize: 13, fontWeight: '600', color: colors.t2 }}>
          {none ? 'Select saves' : `${count} selected`}
        </Text>
        <View style={{ flexDirection: 'row' }}>
          {actions.map((action) => (
            <Press
              key={action.key}
              haptic
              disabled={none}
              onPress={action.onPress}
              accessibilityRole="button"
              accessibilityLabel={action.label}
              accessibilityState={{ disabled: none }}
              testID={`bulk-${action.key}`}
              style={{ flex: 1, minHeight: 54, alignItems: 'center', justifyContent: 'center', gap: 3, opacity: none || action.faint ? 0.38 : 1 }}>
              <Icon name={action.icon} size={21} color={action.color} />
              <Text style={{ fontSize: 12, fontWeight: '500', color: action.color }}>{action.label}</Text>
            </Press>
          ))}
        </View>
      </Glass>
    </Animated.View>
  );
}
