import { conversationGroups, type ConversationRow } from '@scribe/shared/ask';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { Label } from '@/components/save/parts';
import { Backdrop } from '@/components/sheet';
import { closeOpenRow, rowPress, SwipeRow } from '@/components/swipe-row';
import { deleteConversation, useConversations } from '@/lib/ask';
import { useFrame } from '@/lib/frame';
import { usePresence } from '@/lib/presence';
import { glass, layout, motion } from '@/lib/tokens';
import { useAsk } from '@/providers/ask';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const WIDTH = 316;
const RADIUS = 34;
/** Dragged further left than this, or flicked, the drawer closes. */
const CLOSE_DRAG = 60;
const CLOSE_FLICK = 500;
const EASING = Easing.bezier(...motion.rise.bezier);
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
/** Rows cover their Delete button until swiped, so the panel is one flat colour, not the glass gradient. */
const SURFACE = glass.solid.dark;

function ConversationLine({ row, active, onOpen }: { row: ConversationRow; active: boolean; onOpen: () => void }) {
  const { colors } = useTheme();
  const title = row.title?.trim() || 'New conversation';
  return (
    <Press
      onPress={rowPress(onOpen)}
      accessibilityRole="button"
      accessibilityLabel={[title, row.summary].filter(Boolean).join(', ')}
      accessibilityState={{ selected: active }}
      testID={`conversation-${row.id}`}
      style={{ minHeight: 54, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 16, borderCurve: 'continuous', justifyContent: 'center', gap: 2, backgroundColor: active ? colors.field : 'transparent' }}>
      <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: '500', color: colors.t1 }}>
        {title}
      </Text>
      {row.summary ? (
        <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3 }}>
          {row.summary}
        </Text>
      ) : null}
    </Press>
  );
}

/**
 * Past conversations, from the left edge: newest first under Today, This week and Earlier.
 * A tap opens one, a swipe deletes it, the pencil starts a new one.
 */
export function Drawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const toast = useToast();
  const { store, state, userId } = useAsk();
  const list = useConversations(userId);
  const { mounted, progress } = usePresence(open, { in: motion.drawer.duration, out: motion.drawer.duration, easingIn: EASING });
  const drag = useSharedValue(0);

  const panel = useAnimatedStyle(() => ({
    opacity: reduceMotion ? progress.get() : 1,
    transform: [{ translateX: (reduceMotion ? 0 : (progress.get() - 1) * WIDTH) + drag.get() }],
  }));

  // The drawer follows a finger that pulls it back towards the edge it came from.
  const pull = () =>
    Gesture.Pan()
      .activeOffsetX(-12)
      .failOffsetY([-14, 14])
      .onUpdate((event) => {
        drag.set(Math.min(0, event.translationX));
      })
      .onEnd((event) => {
        const closing = event.translationX < -CLOSE_DRAG || event.velocityX < -CLOSE_FLICK;
        drag.set(withSpring(0, { duration: 300, dampingRatio: 1 }));
        if (closing) scheduleOnRN(onClose);
      });
  const pullHeader = pull();
  const pullOutside = pull();

  if (!mounted) return null;

  const groups = conversationGroups(list.data ?? [], new Date(), zone());
  const openRow = (row: ConversationRow) => {
    onClose();
    void store.open({ id: row.id, title: row.title });
  };
  const remove = async (row: ConversationRow) => {
    if (!userId) return;
    const result = await deleteConversation(userId, row.id);
    if (!result.ok) {
      toast.show({ text: 'Couldn’t delete that. Try again.' });
      return;
    }
    store.forget(row.id);
    toast.show({ text: 'Deleted', actions: [{ label: 'Undo', onPress: () => void result.undo() }] });
  };

  return (
    // While "Deleted · Undo" is up the drawer stops being the only thing VoiceOver can reach, so Undo is.
    <View pointerEvents={open ? 'auto' : 'none'} accessibilityViewIsModal={!toast.current} onAccessibilityEscape={onClose} style={StyleSheet.absoluteFill}>
      <GestureDetector gesture={pullOutside}>
        <View style={StyleSheet.absoluteFill}>
          <Backdrop progress={progress} dim={0.5} onPress={onClose} />
        </View>
      </GestureDetector>
      <Animated.View
        testID="drawer"
        style={[
          {
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: 0,
            width: WIDTH,
            backgroundColor: SURFACE,
            borderTopRightRadius: RADIUS,
            borderBottomRightRadius: RADIUS,
            borderCurve: 'continuous',
            overflow: 'hidden',
            boxShadow: `inset -1px 0 0 ${glass.border}, 14px 0 40px rgba(0,0,0,0.4)`,
            paddingTop: frame.top(58),
            paddingBottom: frame.bottom(30),
          },
          panel,
        ]}>
        <GestureDetector gesture={pullHeader}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 22, paddingRight: 16, paddingBottom: 6 }}>
            <Text accessibilityRole="header" style={{ fontSize: 22, fontWeight: '700', letterSpacing: -0.3, color: colors.t1 }}>
              Conversations
            </Text>
            <Press
              onPress={() => {
                onClose();
                store.clear();
              }}
              flashRadius={22}
              accessibilityRole="button"
              accessibilityLabel="New conversation"
              testID="drawer-new"
              style={{ width: layout.circleButton, height: layout.circleButton, borderRadius: layout.circleButton / 2, backgroundColor: colors.control, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="pencil" size={20} color={colors.t1} />
            </Press>
          </View>
        </GestureDetector>
        <ScrollView onScrollBeginDrag={closeOpenRow} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 12 }}>
          {list.isPending ? null : groups.length === 0 ? (
            <Text style={{ fontSize: 14.5, color: colors.t3, paddingVertical: 26, paddingHorizontal: 10 }}>Your questions will be kept here.</Text>
          ) : (
            groups.map((group) => (
              <View key={group.title}>
                <Label style={{ marginTop: 18, marginHorizontal: 10, marginBottom: 4 }}>{group.title}</Label>
                {group.rows.map((row) => (
                  <View key={row.id} style={{ borderRadius: 16, borderCurve: 'continuous', overflow: 'hidden' }}>
                    <SwipeRow label="Delete" surface={SURFACE} onAction={() => void remove(row)} testID={`swipe-conversation-${row.id}`}>
                      <ConversationLine row={row} active={row.id === state.conversationId && state.messages.length > 0} onOpen={() => openRow(row)} />
                    </SwipeRow>
                  </View>
                ))}
              </View>
            ))
          )}
        </ScrollView>
      </Animated.View>
    </View>
  );
}
