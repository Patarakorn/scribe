import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';

import { EdgeFade } from '@/components/edge-fade';
import { useFrame } from '@/lib/frame';
import { layout } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

/**
 * A scrolling tab screen: board padding, and content fading out under the status bar and the tab bar.
 * `keyboard`: the screen has fields to type in, so it scrolls the one in use clear of the keyboard.
 */
export function Screen({ children, overlay, keyboard = false }: { children: ReactNode; overlay?: ReactNode; keyboard?: boolean }) {
  const { colors } = useTheme();
  const frame = useFrame();
  const padding = {
    paddingTop: frame.top(layout.screen.top),
    paddingHorizontal: layout.screen.side,
    paddingBottom: frame.bottom(layout.screen.bottom),
  };
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {keyboard ? (
        <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" showsVerticalScrollIndicator={false} contentContainerStyle={padding}>
          {children}
        </KeyboardAwareScrollView>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={padding}>
          {children}
        </ScrollView>
      )}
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
