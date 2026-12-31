import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Glass } from '@/components/glass';
import { Press } from '@/components/press';
import { DismissScroll, useDragToDismiss } from '@/lib/drag-dismiss';
import { RISE_EASING } from '@/lib/motion';
import { usePresence } from '@/lib/presence';
import { layout, motion } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

/** Sheets sit 8 pt from the screen's edges, so their corners follow the phone's. */
export const SHEET_INSET = 8;
export const SHEET_RADIUS = 38;

/** The dimmed layer behind a sheet. A tap on it closes the sheet. */
export function Backdrop({ progress, dim, onPress, testID }: { progress: SharedValue<number>; dim: number; onPress: () => void; testID?: string }) {
  const style = useAnimatedStyle(() => ({ opacity: Math.min(1, Math.max(0, progress.get())) }));
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: `rgba(0,0,0,${dim})` }, style]}>
      {/* Not a control for VoiceOver: the sheet has its own way out, and the escape gesture. */}
      <Pressable accessible={false} onPress={onPress} testID={testID} style={StyleSheet.absoluteFill} />
    </Animated.View>
  );
}

type SheetProps = {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  /** How dark the layer behind is. */
  dim?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  /**
   * The sheet does not follow the finger. For a step that holds a system wheel or calendar: those
   * are dragged up and down themselves, and the sheet's own drag would take the finger from them.
   */
  still?: boolean;
  /** What a tap on the dimmed layer does, when that is not to close: a sheet with words in it is not thrown away by a stray tap. */
  onBackdropPress?: () => void;
};

/**
 * A dark glass sheet that rises from the bottom edge and stays above the keyboard. A swipe down
 * anywhere on it closes it; a list inside it (`DismissScrollView`) hands over at its top.
 * The capture sheet has its own, because it grows from the + button instead.
 */
export function Sheet({ open, onClose, children, dim = 0.5, style, testID, still = false, onBackdropPress }: SheetProps) {
  const { reduceMotion } = useTheme();
  const { mounted, progress } = usePresence(open, { in: motion.rise.duration, out: motion.fade.duration, easingIn: RISE_EASING }, reduceMotion);
  const { height } = useReanimatedKeyboardAnimation();
  const dismiss = useDragToDismiss({ direction: 'down', open, onClose, enabled: open && !still });

  // A sheet taller than the room above the keyboard rises only until its top reaches the status
  // bar; the keyboard then covers its lower part, which comes back when the keyboard goes.
  const room = useWindowDimensions().height - useSafeAreaInsets().top - 2 * SHEET_INSET;
  const tall = useSharedValue(0);

  const panel = useAnimatedStyle(() => {
    const most = tall.get() > 0 ? Math.max(0, room - tall.get()) : -height.get();
    return {
      opacity: progress.get(),
      transform: [{ translateY: Math.max(height.get(), -most) + dismiss.drag.get() + (reduceMotion ? 0 : (1 - progress.get()) * motion.rise.distance) }],
    };
  });

  if (!mounted) return null;
  return (
    <View pointerEvents={open ? 'auto' : 'none'} accessibilityViewIsModal onAccessibilityEscape={onClose} style={StyleSheet.absoluteFill}>
      <Backdrop progress={progress} dim={dim} onPress={onBackdropPress ?? onClose} />
      <GestureDetector gesture={dismiss.gesture}>
        <Animated.View onLayout={(event) => tall.set(event.nativeEvent.layout.height)} style={[{ position: 'absolute', left: SHEET_INSET, right: SHEET_INSET, bottom: SHEET_INSET }, panel]}>
          <Glass variant="dark" radius={SHEET_RADIUS} testID={testID} style={style}>
            <DismissScroll value={dismiss.scroll}>{children}</DismissScroll>
          </Glass>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

/** The 20 pt bold line at the top of a sheet. */
export function SheetTitle({ children }: { children: string }) {
  const { colors } = useTheme();
  return (
    <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '700', letterSpacing: -0.2, color: colors.t1, paddingHorizontal: 4, paddingBottom: 14 }}>
      {children}
    </Text>
  );
}

/** The grey button beside a sheet's main action: Back, Cancel, Not now. */
export function SheetButton({ label, onPress, width, testID }: { label: string; onPress: () => void; width: number; testID?: string }) {
  const { colors } = useTheme();
  const height = layout.primaryButton.height;
  return (
    <Press
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      style={{ width, height, borderRadius: height / 2, backgroundColor: colors.control, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontSize: 16, fontWeight: '600', color: colors.t1 }}>{label}</Text>
    </Press>
  );
}
