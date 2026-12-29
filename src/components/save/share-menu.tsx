import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, FadeIn, FadeInDown, FadeOut } from 'react-native-reanimated';

import { Glass } from '@/components/glass';
import { Icon, type IconName } from '@/components/icon';
import { Press } from '@/components/press';
import { Hairline, MenuRow } from '@/components/save/parts';
import { useFrame } from '@/lib/frame';
import { viewLabel, type SaveView } from '@/lib/save-logic';
import { motion } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

const VIEW_ICONS: Record<SaveView, IconName> = { article: 'doc', list: 'list', thread: 'chat', event: 'calendar', media_only: 'photo', transcript: 'note', map: 'map', follow_along: 'steps', deck: 'slides' };

const RISE = FadeInDown.duration(motion.rise.duration)
  .easing(Easing.bezier(...motion.rise.bezier))
  .withInitialValues({ opacity: 0, transform: [{ translateY: motion.rise.distance }] });

type ShareMenuProps = {
  views: readonly SaveView[];
  current: SaveView;
  onShare: () => void;
  onOpenOriginal: () => void;
  onShowAs: (view: SaveView) => void;
  onClose: () => void;
};

/** The menu under the Share button (PRD 6.5): share the save, open what was saved, or show it another way. */
export function ShareMenu({ views, current, onShare, onOpenOriginal, onShowAs, onClose }: ShareMenuProps) {
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  return (
    <View accessibilityViewIsModal onAccessibilityEscape={onClose} style={StyleSheet.absoluteFill}>
      <Animated.View
        entering={reduceMotion ? undefined : FadeIn.duration(motion.fade.duration)}
        exiting={reduceMotion ? undefined : FadeOut.duration(motion.fade.duration)}
        style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.4)' }]}>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close menu" testID="share-menu-close" style={StyleSheet.absoluteFill} />
      </Animated.View>
      <Animated.View entering={reduceMotion ? undefined : RISE} style={{ position: 'absolute', right: 16, top: frame.top(106), width: 264 }}>
        <Glass variant="dark" radius={22} testID="share-menu" style={{ paddingTop: 6, paddingHorizontal: 8, paddingBottom: 10 }}>
          <MenuRow label="Share" icon="share" onPress={onShare} testID="share-menu-share" />
          <MenuRow label="Open original" icon="out" onPress={onOpenOriginal} testID="share-menu-original" />
          <Hairline />
          <Text style={{ fontSize: 13, color: colors.t3, paddingHorizontal: 10, paddingTop: 4, paddingBottom: 8 }}>Show as…</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 6 }}>
            {views.map((view) => {
              const on = view === current;
              return (
                <Press
                  key={view}
                  haptic
                  onPress={() => onShowAs(view)}
                  hitSlop={{ top: 4, bottom: 4 }}
                  accessibilityRole="button"
                  accessibilityLabel={`Show as ${viewLabel(view)}`}
                  accessibilityState={{ selected: on }}
                  testID={`show-as-${view}`}
                  style={{ height: 36, paddingLeft: 10, paddingRight: 13, borderRadius: 18, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: on ? colors.soft : colors.field }}>
                  <Icon name={VIEW_ICONS[view]} small color={on ? colors.accent : colors.t2} />
                  <Text style={{ fontSize: 14, fontWeight: '500', color: on ? colors.accent : colors.t2 }}>{viewLabel(view)}</Text>
                </Press>
              );
            })}
          </View>
        </Glass>
      </Animated.View>
    </View>
  );
}
