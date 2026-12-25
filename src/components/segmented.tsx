import { Text, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { Press } from '@/components/press';
import { useTheme } from '@/providers/theme';

export type Segment<T extends string> = { key: T; label: string; icon: IconName; /** Drawn, but not built yet in this milestone. */ inert?: boolean };

/** The switch between ways of looking at one thing: List, Gallery, Map. */
export function Segmented<T extends string>({ segments, value, onChange }: { segments: readonly Segment<T>[]; value: T; onChange: (next: T) => void }) {
  const { colors } = useTheme();
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', gap: 2, padding: 3, borderRadius: 22, backgroundColor: colors.s2 }}>
      {segments.map((segment) => {
        const on = segment.key === value;
        return (
          <Press
            key={segment.key}
            haptic
            onPress={() => onChange(segment.key)}
            disabled={segment.inert}
            hitSlop={{ top: 3, bottom: 3 }}
            accessibilityRole="tab"
            accessibilityLabel={segment.label}
            accessibilityState={{ selected: on, disabled: segment.inert }}
            testID={`segment-${segment.key}`}
            style={{ flex: 1, minHeight: 38, borderRadius: 19, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: on ? colors.s3 : 'transparent' }}>
            <Icon name={segment.icon} small color={on ? colors.t1 : colors.t2} />
            <Text style={{ fontSize: 14, fontWeight: '600', color: on ? colors.t1 : colors.t2 }}>{segment.label}</Text>
          </Press>
        );
      })}
    </View>
  );
}
