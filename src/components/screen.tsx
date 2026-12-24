import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';

import { EdgeFade } from '@/components/edge-fade';
import { useFrame } from '@/lib/frame';
import { layout } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

/** A scrolling tab screen: board padding, and content fading out under the status bar and the tab bar. */
export function Screen({ children, overlay }: { children: ReactNode; overlay?: ReactNode }) {
  const { colors } = useTheme();
  const frame = useFrame();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingTop: frame.top(layout.screen.top),
          paddingHorizontal: layout.screen.side,
          paddingBottom: frame.bottom(layout.screen.bottom),
        }}>
        {children}
      </ScrollView>
      {overlay}
      <EdgeFade edge="top" height={frame.top(70)} />
      <EdgeFade edge="bottom" height={frame.bottom(120)} />
    </View>
  );
}

/** The title row at the top of a tab, with its glass buttons on the right. */
export function ScreenHeader({ title, actions }: { title: ReactNode; actions?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
      {title}
      {actions ? <View style={{ flexDirection: 'row', gap: 10 }}>{actions}</View> : null}
    </View>
  );
}
