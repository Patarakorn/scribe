import { Text, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, { Easing, FadeInDown, FadeOut, useAnimatedStyle } from 'react-native-reanimated';

import { Glass } from '@/components/glass';
import { Press } from '@/components/press';
import { useDragToDismiss } from '@/lib/drag-dismiss';
import { useFrame } from '@/lib/frame';
import { layout, motion } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const RISE = FadeInDown.duration(motion.rise.duration)
  .easing(Easing.bezier(...motion.rise.bezier))
  .withInitialValues({ opacity: 0, transform: [{ translateY: motion.rise.distance }] });
const LEAVE = FadeOut.duration(motion.fade.duration);

/** A toast is small: a short swipe down, or a flick, sends it away. */
const SWIPE_AWAY = 36;

/**
 * The dark glass bar above the tab bar (PRD 6.1): one line of text, an optional quiet second line,
 * and up to two actions. `lift` is its distance from the bottom edge on the boards. A swipe down dismisses it.
 */
export function ToastHost({ lift = layout.toast.lift }: { lift?: number }) {
  const { current, dismiss } = useToast();
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const id = current?.id;
  const swipe = useDragToDismiss({ direction: 'down', open: id !== undefined, onClose: () => id !== undefined && dismiss(id), closeAt: SWIPE_AWAY });
  const follow = useAnimatedStyle(() => ({ transform: [{ translateY: swipe.drag.get() }] }));
  if (!current) return null;

  return (
    <GestureDetector gesture={swipe.gesture}>
      <Animated.View
        key={current.id}
        entering={reduceMotion ? undefined : RISE}
        exiting={reduceMotion ? undefined : LEAVE}
        pointerEvents="box-none"
        style={{ position: 'absolute', left: layout.toast.side, right: layout.toast.side, bottom: frame.bottom(lift) }}>
        <Animated.View style={follow}>
          <Glass
            variant="dark"
            radius={layout.toast.radius}
            accessibilityRole="alert"
            testID="toast"
            style={{ flexDirection: 'row', alignItems: 'center', minHeight: layout.toast.minHeight + 4, paddingVertical: 2, paddingLeft: 18, paddingRight: 6 }}>
            <View style={{ flex: 1, minWidth: 0, paddingVertical: 6 }}>
              <Text numberOfLines={1} style={{ fontSize: 15, fontWeight: '500', color: colors.t1 }}>
                {current.text}
              </Text>
              {current.sub ? (
                <Text numberOfLines={current.subReads ? 2 : 1} style={current.subReads ? { fontSize: 14, lineHeight: 18, color: colors.t2 } : { fontSize: 12.5, color: colors.t3 }}>
                  {current.sub}
                </Text>
              ) : null}
            </View>
            {current.actions.map((action) => (
              <Press
                key={action.label}
                accessibilityRole="button"
                onPress={() => {
                  action.onPress();
                  dismiss(current.id);
                }}
                style={{ minHeight: layout.minTouch, paddingHorizontal: 10, justifyContent: 'center' }}>
                <Text numberOfLines={1} style={{ fontSize: 14.5, fontWeight: '600', color: colors.t1 }}>
                  {action.label}
                </Text>
              </Press>
            ))}
          </Glass>
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}
