import { localDate } from '@scribe/shared/dates';
import * as Haptics from 'expo-haptics';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { LinearTransition, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { PrimaryButton } from '@/components/primary-button';
import { Label } from '@/components/save/parts';
import { SwipeRow } from '@/components/swipe-row';
import { addActionableRow, moveActionableRow, removeActionableRow, renameActionable, setSuggestion, tickActionable, toggleActionableReminder } from '@/lib/save';
import { actionablePill, reminderFor, splitDone, suggestionState, type Actionable, type SaveDetail } from '@/lib/save-logic';
import { layout, motion } from '@/lib/tokens';
import { useRemindersApi } from '@/providers/reminders';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const ROW_HEIGHT = 52;
const REMINDER_TOAST_MS = 5200;
const today = () => localDate(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');

function Tick({ on, onPress, label }: { on: boolean; onPress: () => void; label: string }) {
  const { colors } = useTheme();
  return (
    <Press
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityHint="Tick off"
      accessibilityState={{ checked: on }}
      style={{ width: layout.minTouch, minHeight: ROW_HEIGHT, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: layout.tick,
          height: layout.tick,
          borderRadius: layout.tick / 2,
          borderWidth: 1.6,
          borderColor: on ? colors.accent : colors.t3,
          backgroundColor: on ? colors.accent : 'transparent',
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        {on ? <Icon name="tick" small color={colors.ink} /> : null}
      </View>
    </Press>
  );
}

/** "Remind me" on one item; once set it shows the short time, and a tap takes the reminder away. */
function Pill({ pill, onPress, testID }: { pill: { set: boolean; label: string }; onPress: () => void; testID: string }) {
  const { colors } = useTheme();
  return (
    <Press
      onPress={onPress}
      hitSlop={{ top: 8, bottom: 8 }}
      accessibilityRole="button"
      accessibilityLabel={pill.set ? `Reminder set, ${pill.label}` : 'Remind me'}
      accessibilityHint={pill.set ? 'Removes the reminder' : undefined}
      testID={testID}
      style={{ height: 30, paddingHorizontal: 10, borderRadius: 15, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <Icon name={pill.set ? 'tick' : 'bell'} small color={pill.set ? colors.t3 : colors.t1} />
      <Text style={{ fontSize: 13.5, fontWeight: '600', color: pill.set ? colors.t3 : colors.t1 }}>{pill.label}</Text>
    </Press>
  );
}

function ViewRow({ detail, entry, shownDone, withDetail, onTick, index }: { detail: SaveDetail; entry: Actionable; shownDone: boolean; withDetail: boolean; onTick: () => void; index: number }) {
  const { colors, reduceMotion } = useTheme();
  const toast = useToast();
  const { added } = useRemindersApi();
  const pill = shownDone ? null : actionablePill(detail, entry.id, today());

  const remind = async () => {
    const result = await toggleActionableReminder(detail.item.id, entry.id);
    if (!result.ok) {
      toast.show({ text: 'Couldn’t change the reminder. Try again.' });
      return;
    }
    if (!result.set) return;
    if (process.env.EXPO_OS === 'ios') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const label = actionablePill({ ...detail, actionables: detail.actionables.map((row) => (row.id === entry.id ? { ...row, reminder_id: null } : row)) }, entry.id, today());
    const short = suggestionState(detail, today())?.short;
    toast.show({
      text: `Reminder set · ${short ?? label?.label ?? ''}`.replace(/ · $/, ''),
      durationMs: REMINDER_TOAST_MS,
      actions: [{ label: 'Undo', onPress: () => void toggleActionableReminder(detail.item.id, entry.id) }, added(reminderFor(detail, entry.id)?.due_date ?? null)],
    });
  };

  return (
    <Animated.View layout={reduceMotion ? undefined : LinearTransition.duration(motion.complete.leave)} style={{ flexDirection: 'row', alignItems: 'flex-start', minHeight: ROW_HEIGHT, paddingRight: 12 }}>
      <Tick on={shownDone} onPress={onTick} label={entry.text} />
      <View style={{ flex: 1, minWidth: 0, justifyContent: 'center', minHeight: ROW_HEIGHT, paddingVertical: 8, gap: 3 }}>
        <Text testID={`actionable-${index}`} style={{ fontSize: 16, lineHeight: 20.8, color: shownDone ? colors.t3 : colors.t1, textDecorationLine: shownDone ? 'line-through' : 'none' }}>
          {entry.text}
        </Text>
        {withDetail && entry.detail ? <Text style={{ fontSize: 13.5, lineHeight: 18, color: colors.t3 }}>{entry.detail}</Text> : null}
        {withDetail && entry.url ? (
          <Press
            onPress={() => void WebBrowser.openBrowserAsync(entry.url as string).catch(() => undefined)}
            hitSlop={{ top: 9, bottom: 9 }}
            accessibilityRole="link"
            accessibilityLabel="Open the link"
            style={{ alignSelf: 'flex-start', height: 26, paddingHorizontal: 9, borderRadius: 13, backgroundColor: colors.s3, flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 }}>
            <Icon name="link" size={13} color={colors.t2} />
            <Text numberOfLines={1} style={{ fontSize: 12, fontWeight: '500', color: colors.t2, maxWidth: 200 }}>
              {entry.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}
            </Text>
          </Press>
        ) : null}
      </View>
      {pill ? (
        <View style={{ minHeight: ROW_HEIGHT, justifyContent: 'center', marginLeft: 8 }}>
          <Pill pill={pill} onPress={() => void remind()} testID={`remind-${index}`} />
        </View>
      ) : null}
    </Animated.View>
  );
}

/** One item while the list is being edited: its words in a field, a handle to drag it, and a swipe to remove it. */
function EditRow({ itemId, entry, index, count }: { itemId: string; entry: Actionable; index: number; count: number }) {
  const { colors } = useTheme();
  const toast = useToast();
  const [text, setText] = useState(entry.text);
  const drag = useSharedValue(0);
  const lifted = useSharedValue(0);

  const move = (slots: number) => {
    if (slots !== 0) void moveActionableRow(itemId, entry.id, Math.max(0, Math.min(count - 1, index + slots)));
  };
  const pan = Gesture.Pan()
    .activeOffsetY([-6, 6])
    .onStart(() => {
      lifted.set(1);
    })
    .onUpdate((event) => {
      // The row stays inside the list.
      drag.set(Math.max(-index * ROW_HEIGHT, Math.min((count - 1 - index) * ROW_HEIGHT, event.translationY)));
    })
    .onEnd(() => {
      const slots = Math.round(drag.get() / ROW_HEIGHT);
      lifted.set(0);
      drag.set(slots === 0 ? withTiming(0, { duration: 160 }) : 0);
      scheduleOnRN(move, slots);
    });
  const style = useAnimatedStyle(() => ({
    transform: [{ translateY: drag.get() }],
    zIndex: lifted.get() ? 2 : 0,
    backgroundColor: lifted.get() ? colors.s3 : colors.s1,
  }));

  const remove = async () => {
    const result = await removeActionableRow(itemId, entry.id);
    if (!result.ok) {
      toast.show({ text: 'Couldn’t remove that. Try again.' });
      return;
    }
    toast.show({ text: 'Removed', actions: [{ label: 'Undo', onPress: () => void result.undo() }] });
  };

  return (
    <Animated.View style={style}>
      <SwipeRow label="Remove" surface={colors.s1} onAction={() => void remove()} testID={`edit-row-${index}`}>
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: ROW_HEIGHT, paddingLeft: 16, backgroundColor: 'transparent' }}>
          <TextInput
            value={text}
            onChangeText={setText}
            onEndEditing={() => {
              if (!text.trim()) setText(entry.text);
              else void renameActionable(itemId, entry.id, text);
            }}
            selectionColor={colors.accent}
            keyboardAppearance="dark"
            returnKeyType="done"
            accessibilityLabel="Edit item"
            testID={`edit-item-${index}`}
            style={{ flex: 1, minHeight: layout.minTouch, paddingVertical: 0, fontSize: 16, color: colors.t1 }}
          />
          <GestureDetector gesture={pan}>
            <View
              accessible
              accessibilityRole="adjustable"
              accessibilityLabel="Drag to reorder"
              accessibilityActions={[
                { name: 'increment', label: 'Move down' },
                { name: 'decrement', label: 'Move up' },
              ]}
              onAccessibilityAction={(event) => move(event.nativeEvent.actionName === 'increment' ? 1 : -1)}
              style={{ width: 48, minHeight: ROW_HEIGHT, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="grip" size={20} color={colors.t3} />
            </View>
          </GestureDetector>
        </View>
      </SwipeRow>
    </Animated.View>
  );
}

function AddRow({ itemId }: { itemId: string }) {
  const { colors } = useTheme();
  const [text, setText] = useState('');
  const add = () => {
    if (!text.trim()) return;
    void addActionableRow(itemId, text);
    setText('');
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: ROW_HEIGHT, paddingLeft: 14, paddingRight: 12, gap: 10 }}>
      <Icon name="plus" size={20} color={colors.t3} />
      <TextInput
        value={text}
        onChangeText={setText}
        onSubmitEditing={add}
        submitBehavior="submit"
        placeholder="Add an item"
        placeholderTextColor={colors.t3}
        selectionColor={colors.accent}
        keyboardAppearance="dark"
        returnKeyType="done"
        accessibilityLabel="Add an item"
        testID="add-item"
        style={{ flex: 1, minHeight: layout.minTouch, paddingVertical: 0, fontSize: 16, color: colors.t1 }}
      />
      {text.trim() ? (
        <Press onPress={add} hitSlop={{ top: 6, bottom: 6 }} accessibilityRole="button" accessibilityLabel="Add" testID="add-item-button" style={{ height: 32, paddingHorizontal: 13, borderRadius: 16, backgroundColor: colors.accent, justifyContent: 'center' }}>
          <Text style={{ fontSize: 14, fontWeight: '600', color: colors.ink }}>Add</Text>
        </Press>
      ) : null}
    </View>
  );
}

type ActionablesProps = {
  detail: SaveDetail;
  editing: boolean;
  /** The list view moves ticked items under "Done" and shows each item's detail; the article keeps them in place. */
  variant: 'article' | 'list';
};

/**
 * A save's actionables as a checklist (PRD 6.5 and 7.4). The article's section and the list view
 * are the same list: a tick or an edit in one shows in the other.
 */
export function Actionables({ detail, editing, variant }: ActionablesProps) {
  const { colors } = useTheme();
  const toast = useToast();
  const { added } = useRemindersApi();
  const itemId = detail.item.id;
  const sorted = [...detail.actionables].sort((a, b) => a.ord - b.ord);
  // A ticked row holds for a moment before it moves under "Done".
  const [held, setHeld] = useState<readonly string[]>([]);

  const tick = (entry: Actionable) => {
    if (process.env.EXPO_OS === 'ios') void Haptics.selectionAsync();
    if (variant === 'list' && !entry.done) {
      setHeld((ids) => [...ids, entry.id]);
      setTimeout(() => setHeld((ids) => ids.filter((id) => id !== entry.id)), motion.complete.hold + motion.complete.leave);
    }
    void tickActionable(itemId, entry.id).then((ok) => {
      if (!ok) toast.show({ text: 'Couldn’t save that tick. Try again.' });
    });
  };

  const suggestion = suggestionState(detail, today());
  const toggleSuggestion = async () => {
    if (!suggestion) return;
    const set = !suggestion.set;
    if (!(await setSuggestion(itemId, suggestion.reminderId, set))) {
      toast.show({ text: 'Couldn’t change the reminder. Try again.' });
      return;
    }
    if (!set) return;
    if (process.env.EXPO_OS === 'ios') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const due = detail.reminders.find((row) => row.id === suggestion.reminderId)?.due_date ?? null;
    toast.show({ text: suggestion.toast, durationMs: REMINDER_TOAST_MS, actions: [{ label: 'Undo', onPress: () => void setSuggestion(itemId, suggestion.reminderId, false) }, added(due)] });
  };

  const card = { backgroundColor: colors.s1, borderRadius: layout.card.radius, borderCurve: 'continuous' as const, paddingVertical: 4, overflow: 'hidden' as const };

  if (editing) {
    return (
      <View style={card} testID="actionables-edit">
        {sorted.map((entry, index) => (
          <EditRow key={entry.id} itemId={itemId} entry={entry} index={index} count={sorted.length} />
        ))}
        <AddRow itemId={itemId} />
      </View>
    );
  }

  const groups = variant === 'list' ? splitDone(sorted) : { open: sorted, done: [] as Actionable[] };
  const open = variant === 'list' ? sorted.filter((entry) => !entry.done || held.includes(entry.id)) : groups.open;
  const done = variant === 'list' ? groups.done.filter((entry) => !held.includes(entry.id)) : [];
  const indexOf = (entry: Actionable) => sorted.indexOf(entry);

  return (
    <View>
      <View style={card} testID="actionables">
        {open.map((entry) => (
          <ViewRow key={entry.id} detail={detail} entry={entry} shownDone={entry.done} withDetail={variant === 'list'} onTick={() => tick(entry)} index={indexOf(entry)} />
        ))}
        {done.length > 0 ? (
          <>
            <Label style={{ marginTop: 14, marginHorizontal: 16, marginBottom: 4 }}>Done</Label>
            {done.map((entry) => (
              <ViewRow key={entry.id} detail={detail} entry={entry} shownDone withDetail={false} onTick={() => tick(entry)} index={indexOf(entry)} />
            ))}
          </>
        ) : null}
      </View>
      {suggestion ? (
        <PrimaryButton
          label={suggestion.label}
          icon={suggestion.set ? 'tick' : 'bell'}
          tone={suggestion.set ? 'off' : 'primary'}
          onPress={() => void toggleSuggestion()}
          style={{ marginTop: 12 }}
          testID="remind-suggestion"
        />
      ) : null}
    </View>
  );
}
