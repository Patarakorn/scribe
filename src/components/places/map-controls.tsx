import type { ReactNode } from 'react';
import { Text } from 'react-native';

import { Glass, useGlassMode } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import type { Segment } from '@/components/segmented';
import { glass, layout } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

// The controls that float over an Area's map and over Places (PRD 7.9). They sit on the map, so
// each is a glass surface of its own, 44 pt high where it is pressed.

const HEIGHT = layout.circleButton;

/** The List / Gallery / Map switch as it is drawn over the map: the same switch as on the Area's page, on glass. */
export function MapSegments<T extends string>({ segments, value, onChange }: { segments: readonly Segment<T>[]; value: T; onChange: (next: T) => void }) {
  const { colors } = useTheme();
  return (
    <Glass radius={HEIGHT / 2} accessibilityRole="tablist" style={{ height: HEIGHT, flexDirection: 'row', gap: 2, padding: 3 }}>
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
            style={{ flex: 1, minHeight: 38, borderRadius: 19, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: on ? 'rgba(255,255,255,0.18)' : 'transparent' }}>
            <Icon name={segment.icon} small color={on ? colors.t1 : colors.t2} />
            <Text style={{ fontSize: 14, fontWeight: '600', color: on ? colors.t1 : colors.t2 }}>{segment.label}</Text>
          </Press>
        );
      })}
    </Glass>
  );
}

/** The name of the screen, beside its back button. */
export function MapTitle({ children }: { children: string }) {
  const { colors } = useTheme();
  return (
    <Glass radius={HEIGHT / 2} style={{ height: HEIGHT, paddingHorizontal: 18, justifyContent: 'center' }}>
      <Text accessibilityRole="header" style={{ fontSize: 15, fontWeight: '600', color: colors.t1 }}>
        {children}
      </Text>
    </Glass>
  );
}

/** "Near me": on, the list is ordered by distance and the map is centred on the person. */
export function NearMeButton({ on, busy, onPress }: { on: boolean; busy: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  // Liquid Glass answers a touch itself; the drawn glass of earlier iOS gets the app's flash.
  const liquid = useGlassMode() === 'liquid';
  const color = on ? colors.accent : colors.t1;
  return (
    <Press
      haptic
      onPress={onPress}
      flashRadius={HEIGHT / 2}
      ownFeedback={liquid}
      accessibilityRole="button"
      accessibilityLabel="Near me"
      accessibilityHint={on ? 'Shows all places again' : 'Sorts the places by how far they are from you'}
      accessibilityState={{ selected: on, busy }}
      testID="places-near-me">
      <Glass radius={HEIGHT / 2} interactive style={{ height: HEIGHT, paddingLeft: 13, paddingRight: 16, flexDirection: 'row', alignItems: 'center', gap: 7 }}>
        <Icon name="loc" small color={color} />
        <Text style={{ fontSize: 14.5, fontWeight: '600', color }}>Near me</Text>
      </Glass>
    </Press>
  );
}

type MapChipProps = {
  /** What the chip shows: an Area with its emoji. */
  label: string;
  /** What it is read as, when that is not what it shows. */
  name?: string;
  on: boolean;
  onPress: () => void;
  testID: string;
};

/** A filter chip over the map. It is shorter than a finger needs; the touch area reaches 44 pt. */
export function MapChip({ label, name, on, onPress, testID }: MapChipProps) {
  const { colors } = useTheme();
  const height = 34;
  return (
    <Press
      haptic
      onPress={onPress}
      hitSlop={{ top: (layout.minTouch - height) / 2, bottom: (layout.minTouch - height) / 2 }}
      accessibilityRole="button"
      accessibilityLabel={name ?? label}
      accessibilityState={{ selected: on }}
      testID={testID}
      style={{
        height,
        paddingHorizontal: layout.chip.paddingX,
        borderRadius: height / 2,
        justifyContent: 'center',
        backgroundColor: on ? colors.soft : colors.s2,
        // It lies on the map, not on a page: the rim of glass and a short shadow lift it off.
        boxShadow: `inset 0 1px 0 ${glass.highlight}, inset 0 0 0 0.5px ${glass.border}, 0 4px 10px rgba(0,0,0,0.3)`,
      }}>
      <Text numberOfLines={1} style={{ fontSize: 14, fontWeight: '500', color: on ? colors.accent : colors.t1 }}>
        {label}
      </Text>
    </Press>
  );
}

/** A few words in the middle of the map when it has nothing to show, with a way on when there is one. */
export function MapNote({ children, action, testID }: { children: string; action?: ReactNode; testID?: string }) {
  const { colors } = useTheme();
  return (
    <Glass radius={22} style={{ paddingVertical: 18, paddingHorizontal: 20, alignItems: 'center', gap: 14 }} testID={testID}>
      <Text style={{ fontSize: 15.5, lineHeight: 21, color: colors.t2, textAlign: 'center' }}>{children}</Text>
      {action}
    </Glass>
  );
}
