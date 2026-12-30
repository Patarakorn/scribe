import { Pressable, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { Glass } from '@/components/glass';
import { Hairline, MenuRow } from '@/components/save/parts';
import { useFrame } from '@/lib/frame';
import { FADE_IN, FADE_OUT, RISE } from '@/lib/motion';
import type { MenuEntry, MenuId } from '@/lib/save-bar-logic';
import { useTheme } from '@/providers/theme';

type SaveMenuProps = {
  /** What this save offers on the view that is on screen (`menuEntries`). */
  entries: readonly MenuEntry[];
  onPick: (id: MenuId) => void;
  onClose: () => void;
};

/**
 * The menu under "…" on an opened save (M12): open what was saved, add or edit its context, edit
 * its words, make the view on screen the default, rewrite from the original, delete. It draws
 * whatever list it is given, so a new entry is one line in `MENU` (save-bar-logic.ts).
 */
export function SaveMenu({ entries, onPick, onClose }: SaveMenuProps) {
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  return (
    <View accessibilityViewIsModal onAccessibilityEscape={onClose} style={StyleSheet.absoluteFill}>
      <Animated.View
        entering={reduceMotion ? undefined : FADE_IN}
        exiting={reduceMotion ? undefined : FADE_OUT}
        style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.4)' }]}>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close menu" testID="save-menu-close" style={StyleSheet.absoluteFill} />
      </Animated.View>
      <Animated.View entering={reduceMotion ? undefined : RISE} style={{ position: 'absolute', right: 16, top: frame.top(106), width: 272 }}>
        <Glass variant="dark" radius={22} testID="save-menu" style={{ paddingVertical: 6, paddingHorizontal: 8 }}>
          {entries.map((entry) => (
            <View key={entry.id}>
              {/* What cannot be taken back in the menu itself sits apart, in red. */}
              {entry.destructive ? <Hairline /> : null}
              <MenuRow label={entry.label} icon={entry.icon} color={entry.destructive ? colors.red : undefined} onPress={() => onPick(entry.id)} testID={`save-menu-${entry.id}`} />
            </View>
          ))}
        </Glass>
      </Animated.View>
    </View>
  );
}
