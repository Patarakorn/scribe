import { MenuView } from '@expo/ui/community/menu';
import { conversationGroups, type ConversationRow } from '@scribe/shared/ask';
import { StyleSheet, Text, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useDerivedValue, type SharedValue } from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { Label } from '@/components/save/parts';
import { Backdrop } from '@/components/sheet';
import { deleteConversation, useConversations } from '@/lib/ask';
import { DismissScroll, DismissScrollView, useDragToDismiss } from '@/lib/drag-dismiss';
import { useFrame } from '@/lib/frame';
import { RISE_EASING } from '@/lib/motion';
import { usePresence } from '@/lib/presence';
import { glass, layout, motion } from '@/lib/tokens';
import { useAsk } from '@/providers/ask';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

export const DRAWER_WIDTH = 316;
const WIDTH = DRAWER_WIDTH;
const RADIUS = 34;
/** Dragged further left than this, or flicked, the drawer closes. */
const CLOSE_DRAG = 60;
const CLOSE_FLICK = 500;
const LIST_INSET = 12;
/** The menu around a row sizes itself to the row, so the row says how wide it is: the list's full width. */
const ROW_WIDTH = DRAWER_WIDTH - LIST_INSET * 2;
const DELETE = [{ id: 'delete', title: 'Delete', image: 'trash' as const, attributes: { destructive: true } }];
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
/** One flat colour, not the glass gradient: the menu's lifted preview of a row sits on it. */
const SURFACE = glass.solid.dark;

type LineProps = { row: ConversationRow; active: boolean; onOpen: () => void; onDelete: () => void };

/** A tap opens the conversation. Holding it opens the iOS menu with Delete; VoiceOver has Delete in its actions. */
function ConversationLine({ row, active, onOpen, onDelete }: LineProps) {
  const { colors } = useTheme();
  const title = row.title?.trim() || 'New conversation';
  return (
    <MenuView shouldOpenOnLongPress actions={DELETE} onPressAction={(event) => event.nativeEvent.event === 'delete' && onDelete()} testID={`conversation-menu-${row.id}`}>
      <Press
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={[title, row.summary].filter(Boolean).join(', ')}
        accessibilityState={{ selected: active }}
        accessibilityActions={[{ name: 'delete', label: 'Delete' }]}
        onAccessibilityAction={(event) => event.nativeEvent.actionName === 'delete' && onDelete()}
        testID={`conversation-${row.id}`}
        style={{
          width: ROW_WIDTH,
          minHeight: 54,
          paddingVertical: 6,
          paddingHorizontal: 10,
          borderRadius: 16,
          borderCurve: 'continuous',
          justifyContent: 'center',
          gap: 2,
          backgroundColor: active ? colors.field : 'transparent',
        }}>
        <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: '500', color: colors.t1 }}>
          {title}
        </Text>
        {row.summary ? (
          <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3 }}>
            {row.summary}
          </Text>
        ) : null}
      </Press>
    </MenuView>
  );
}

type DrawerProps = {
  open: boolean;
  onClose: () => void;
  /** While a finger pulls the drawer out from Ask: how far, 0 to 1. */
  reveal: SharedValue<number>;
  /** A finger is pulling it out, so it is drawn before it is open. */
  pulling: boolean;
};

/**
 * Past conversations, from the left edge: newest first under Today, This week and Earlier.
 * A tap opens one, holding it offers Delete, the pencil starts a new one. A swipe left anywhere closes it.
 */
export function Drawer({ open, onClose, reveal, pulling }: DrawerProps) {
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const toast = useToast();
  const { store, state, userId } = useAsk();
  const list = useConversations(userId);
  const { mounted, progress } = usePresence(open, { in: motion.drawer.duration, out: motion.drawer.duration, easingIn: RISE_EASING, from: reveal }, reduceMotion);
  // The drawer follows a finger that pushes it back towards the edge it came from, anywhere on it.
  const dismiss = useDragToDismiss({ direction: 'left', open, onClose, enabled: open, closeAt: CLOSE_DRAG, flick: CLOSE_FLICK });
  const shown = useDerivedValue(() => Math.max(progress.get(), reveal.get()));

  const panel = useAnimatedStyle(() => ({ opacity: reduceMotion ? shown.get() : 1, transform: [{ translateX: (reduceMotion ? 0 : (shown.get() - 1) * WIDTH) + dismiss.drag.get() }] }));

  if (!mounted && !pulling) return null;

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
    <GestureDetector gesture={dismiss.gesture}>
      <View pointerEvents={open ? 'auto' : 'none'} accessibilityViewIsModal={!toast.current} onAccessibilityEscape={onClose} style={StyleSheet.absoluteFill}>
        <Backdrop progress={shown} dim={0.5} onPress={onClose} />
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
          <DismissScroll value={dismiss.scroll}>
            <DismissScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: LIST_INSET, paddingBottom: 12 }}>
              {list.isPending ? null : groups.length === 0 ? (
                <Text style={{ fontSize: 14.5, color: colors.t3, paddingVertical: 26, paddingHorizontal: 10 }}>Your questions will be kept here.</Text>
              ) : (
                groups.map((group) => (
                  <View key={group.title}>
                    <Label style={{ marginTop: 18, marginHorizontal: 10, marginBottom: 4 }}>{group.title}</Label>
                    {group.rows.map((row) => (
                      <ConversationLine key={row.id} row={row} active={row.id === state.conversationId && state.messages.length > 0} onOpen={() => openRow(row)} onDelete={() => void remove(row)} />
                    ))}
                  </View>
                ))
              )}
            </DismissScrollView>
          </DismissScroll>
        </Animated.View>
      </View>
    </GestureDetector>
  );
}
