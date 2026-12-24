import { TabTrigger, type TabTriggerSlotProps } from 'expo-router/ui';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import { useEffect } from 'react';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { Glass, useGlassMode } from '@/components/glass';
import { Icon, type IconName } from '@/components/icon';
import { Press } from '@/components/press';
import { useFrame } from '@/lib/frame';
import { layout, motion } from '@/lib/tokens';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';

export const TABS = [
  { name: 'ask', href: '/', label: 'Ask', icon: 'search' },
  { name: 'areas', href: '/areas', label: 'Areas', icon: 'areas' },
  { name: 'reminders', href: '/reminders', label: 'Reminders', icon: 'check' },
  { name: 'profile', href: '/profile', label: 'Profile', icon: 'person' },
] as const satisfies readonly { name: string; href: string; label: string; icon: IconName }[];

type TabButtonProps = TabTriggerSlotProps & { label: string; icon: IconName; testID: string };

function TabButton({ label, icon, isFocused = false, testID, style: _style, children: _children, href: _href, ...rest }: TabButtonProps) {
  const { colors } = useTheme();
  return (
    <Press
      {...rest}
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected: isFocused }}
      testID={testID}
      style={{
        flex: 1,
        borderRadius: layout.tabBar.tabRadius,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: isFocused ? colors.tabActive : 'transparent',
      }}>
      <Icon name={icon} size={layout.tabBar.icon} color={isFocused ? colors.accent : colors.t2} />
    </Press>
  );
}

/**
 * The floating bar: a glass pill with four icon tabs, and the separate Capture circle to its right.
 * It rides down with the keyboard and comes back when the keyboard leaves (PRD 6.1), and steps
 * back while the capture sheet is open.
 */
export function TabBar() {
  const { sheetOpen, openSheet } = useCapture();
  const frame = useFrame();
  const { colors } = useTheme();
  const { progress } = useReanimatedKeyboardAnimation();
  // Liquid Glass must not have its opacity animated; sliding it off screen is enough there.
  const fades = useGlassMode() !== 'liquid';
  const { height, side, bottom, gap, padding, radius, hideOffset } = layout.tabBar;

  const away = useSharedValue(0);
  useEffect(() => {
    away.set(withTiming(sheetOpen ? 1 : 0, { duration: motion.barFade.duration, reduceMotion: ReduceMotion.Never }));
  }, [sheetOpen, away]);

  const hide = useAnimatedStyle(() => ({
    transform: [{ translateY: (progress.get() + (fades ? 0 : away.get())) * hideOffset }],
    opacity: fades ? (1 - progress.get()) * (1 - away.get()) : 1,
  }));

  return (
    <Animated.View
      pointerEvents={sheetOpen ? 'none' : 'box-none'}
      accessibilityElementsHidden={sheetOpen}
      importantForAccessibility={sheetOpen ? 'no-hide-descendants' : 'auto'}
      style={[{ position: 'absolute', left: side, right: side, bottom: frame.bottom(bottom), height, flexDirection: 'row', gap }, hide]}>
      <Glass radius={radius} accessibilityRole="tablist" style={{ flex: 1, flexDirection: 'row', padding }}>
        {TABS.map((tab) => (
          <TabTrigger key={tab.name} name={tab.name} asChild>
            <TabButton label={tab.label} icon={tab.icon} testID={`tab-${tab.name}`} />
          </TabTrigger>
        ))}
      </Glass>
      <Press onPress={openSheet} brighten={false} accessibilityRole="button" accessibilityLabel="Capture" testID="capture-button">
        <Glass
          radius={layout.capture.size / 2}
          interactive
          style={{ width: layout.capture.size, height: layout.capture.size, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="plus" size={layout.capture.icon} color={colors.t1} />
        </Glass>
      </Press>
    </Animated.View>
  );
}
