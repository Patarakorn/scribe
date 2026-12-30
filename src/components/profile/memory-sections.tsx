import { FACT_MAX, type MemoryKind } from '@scribe/shared/memory';
import { useRef, useState } from 'react';
import { Keyboard, Text, TextInput, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Chip } from '@/components/chip';
import { EmojiKeyboard, type EmojiKeyboardRef } from '@/components/emoji-keyboard';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { rowOpens, SwipeRow } from '@/components/swipe-row';
import { SectionTitle } from '@/components/text';
import { ZoomLink } from '@/components/zoom-link';
import { dragTarget, goalCount, type MemoryLine } from '@/lib/goals-logic';
import { addMemory, editMemory, moveGoal, removeMemory, setMemoryEmoji, useFacts, useGoals } from '@/lib/memory';
import { DROP } from '@/lib/motion';
import { useReminders } from '@/lib/reminders';
import { layout } from '@/lib/tokens';
import { useAuth } from '@/providers/auth';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const ROW_HEIGHT = 50;
const ROW = { flexDirection: 'row' as const, alignItems: 'center' as const, minHeight: ROW_HEIGHT };
const LINE = { fontSize: 15.5 };
/** A line shown in full wraps, so it needs a height for each of its lines. */
const FULL = { lineHeight: 21 };
const EMOJI = { width: 32, fontSize: 19, textAlign: 'center' as const };

/** The last row of each list: type a line, then Add (or Return). */
function AddRow({ kind, placeholder, onAdd }: { kind: MemoryKind; placeholder: string; onAdd: (text: string) => void }) {
  const { colors } = useTheme();
  const [text, setText] = useState('');
  const ready = text.trim().length > 0;
  // Return hands over what is in the field itself: the state can be a letter behind a fast typist.
  const add = (typed: string = text) => {
    if (!typed.trim()) return;
    onAdd(typed);
    setText('');
  };
  return (
    <View style={ROW}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: 32, alignItems: 'center' }}>
        <Icon name="plus" small color={colors.t3} />
      </View>
      <TextInput
        value={text}
        onChangeText={setText}
        onSubmitEditing={(event) => add(event.nativeEvent.text)}
        placeholder={placeholder}
        placeholderTextColor={colors.t3}
        maxLength={FACT_MAX}
        returnKeyType="done"
        submitBehavior="blurAndSubmit"
        selectionColor={colors.accent}
        keyboardAppearance="dark"
        accessibilityLabel={kind === 'fact' ? 'Add a fact' : 'Add a goal'}
        testID={`${kind}-add-input`}
        style={[LINE, { flex: 1, height: layout.minTouch, paddingVertical: 0, paddingLeft: 6, paddingRight: 8, color: colors.t1 }]}
      />
      {ready ? (
        <View style={{ marginRight: 10 }}>
          <Chip label="Add" on onPress={() => add()} testID={`${kind}-add`} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * One thing Scribe knows, shown in full over as many lines as it needs (M12): a tap on the words
 * edits them where they are, a tap on the emoji changes it, and × removes the line.
 */
function FactRow({ fact, onEdit, onEmoji, onRemove }: { fact: MemoryLine; onEdit: (text: string) => void; onEmoji: () => void; onRemove: () => void }) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState<string | null>(null);
  const finish = (typed: string) => {
    if (draft !== null) onEdit(typed);
    setDraft(null);
  };
  return (
    <View style={ROW}>
      <Press onPress={onEmoji} hitSlop={{ top: 8, bottom: 8, left: 6, right: 2 }} accessibilityRole="button" accessibilityLabel={`Emoji ${fact.emoji}`} accessibilityHint="Change the emoji" testID={`fact-emoji-${fact.id}`} style={{ minHeight: layout.minTouch, justifyContent: 'center' }}>
        <Text style={EMOJI}>{fact.emoji}</Text>
      </Press>
      {draft === null ? (
        <Press
          onPress={() => setDraft(fact.text)}
          accessibilityRole="button"
          accessibilityLabel={fact.text}
          accessibilityHint="Edit this line"
          testID={`fact-input-${fact.id}`}
          style={{ flex: 1, minHeight: layout.minTouch, paddingLeft: 6, paddingVertical: 10, justifyContent: 'center' }}>
          <Text style={[LINE, FULL, { color: colors.t1 }]}>{fact.text}</Text>
        </Press>
      ) : (
        <TextInput
          value={draft}
          // A fact is one line of words however many lines it takes on screen: Return finishes.
          onChangeText={(text) => setDraft(text.replace(/\n/g, ' '))}
          onEndEditing={(event) => finish(event.nativeEvent.text.replace(/\n/g, ' '))}
          multiline
          autoFocus
          maxLength={FACT_MAX}
          returnKeyType="done"
          submitBehavior="blurAndSubmit"
          selectionColor={colors.accent}
          keyboardAppearance="dark"
          accessibilityLabel="Edit this line"
          testID={`fact-input-${fact.id}`}
          style={[LINE, FULL, { flex: 1, minHeight: layout.minTouch, paddingTop: 10, paddingBottom: 10, paddingLeft: 6, color: colors.t1, textAlignVertical: 'top' }]}
        />
      )}
      <Press onPress={onRemove} accessibilityRole="button" accessibilityLabel={`Remove: ${fact.text}`} testID={`fact-remove-${fact.id}`} style={{ width: layout.minTouch, height: layout.minTouch, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="x" small color={colors.t3} />
      </Press>
    </View>
  );
}

/**
 * "What Scribe knows about you" (PRD 6.11, 11): one line each, added, changed and removed here.
 * Scribe uses them to file saves, write them up and answer; a removed line stops being used at once.
 */
export function Facts() {
  const { colors } = useTheme();
  const userId = useAuth().session?.user.id;
  const facts = useFacts(userId);
  const toast = useToast();
  const emojiKeyboard = useRef<EmojiKeyboardRef>(null);
  /** The fact whose emoji is being chosen on the emoji keyboard. */
  const choosing = useRef<string | null>(null);
  if (!userId) return null;

  const chooseEmoji = (id: string) => {
    choosing.current = id;
    void emojiKeyboard.current?.open();
  };
  const setEmoji = (emoji: string) => {
    const id = choosing.current;
    choosing.current = null;
    if (!id) return;
    void setMemoryEmoji(userId, 'fact', id, emoji).then((ok) => {
      if (!ok) toast.show({ text: 'Couldn’t save that. Try again.' });
    });
  };
  const add = (text: string) =>
    void addMemory(userId, 'fact', text).then((added) => {
      if (!added.ok) toast.show({ text: 'Couldn’t add that. Try again.' });
    });
  const edit = (id: string, text: string) =>
    void editMemory(userId, 'fact', id, text).then((ok) => {
      if (!ok) toast.show({ text: 'Couldn’t save that. Try again.' });
    });
  // The keyboard may still be up from adding a line, and the toast with Undo would be behind it.
  const remove = (id: string) => {
    Keyboard.dismiss();
    void removeMemory(userId, 'fact', id).then((removed) => {
      if (!removed.ok) return toast.show({ text: 'Couldn’t remove that. Try again.' });
      toast.show({ text: 'Removed. Scribe will stop using it.', actions: [{ label: 'Undo', onPress: () => void removed.undo() }] });
    });
  };

  return (
    <>
      <SectionTitle>What Scribe knows about you</SectionTitle>
      <View style={{ backgroundColor: colors.s1, borderRadius: layout.card.radius, borderCurve: 'continuous', paddingVertical: 2, paddingLeft: 10 }} testID="facts">
        {(facts.data ?? []).map((fact) => (
          <FactRow key={fact.id} fact={fact} onEdit={(text) => edit(fact.id, text)} onEmoji={() => chooseEmoji(fact.id)} onRemove={() => remove(fact.id)} />
        ))}
        <AddRow kind="fact" placeholder="Add something Scribe should know" onAdd={add} />
      </View>
      <EmojiKeyboard ref={emojiKeyboard} onPick={setEmoji} />
    </>
  );
}

/** A goal while the list is being put in order (M12): its handle is dragged, or moved a place at a time with VoiceOver. */
function OrderRow({ goal, index, count, onMove }: { goal: MemoryLine; index: number; count: number; onMove: (toIndex: number) => void }) {
  const { colors } = useTheme();
  const drag = useSharedValue(0);
  const lifted = useSharedValue(0);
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
      const to = dragTarget(index, drag.get(), ROW_HEIGHT, count);
      lifted.set(0);
      drag.set(to === index ? withTiming(0, DROP) : 0);
      scheduleOnRN(onMove, to);
    });
  const style = useAnimatedStyle(() => ({
    transform: [{ translateY: drag.get() }],
    zIndex: lifted.get() ? 2 : 0,
    backgroundColor: lifted.get() ? colors.s3 : colors.s1,
  }));
  return (
    <Animated.View style={[ROW, { height: ROW_HEIGHT, gap: 6, paddingLeft: 10 }, style]} testID={`goal-order-${index}`}>
      <Text style={EMOJI}>{goal.emoji}</Text>
      {/* One line while ordering: every row is the same height, which is what the drag counts in. */}
      <Text numberOfLines={1} style={[LINE, { flex: 1, minWidth: 0, color: colors.t1 }]}>
        {goal.text}
      </Text>
      <GestureDetector gesture={pan}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={`${goal.text}, place ${index + 1} of ${count}`}
          accessibilityHint="Drag to reorder"
          accessibilityActions={[
            { name: 'increment', label: 'Move down' },
            { name: 'decrement', label: 'Move up' },
          ]}
          onAccessibilityAction={(event) => onMove(index + (event.nativeEvent.actionName === 'increment' ? 1 : -1))}
          testID={`goal-grip-${index}`}
          style={{ width: 48, height: ROW_HEIGHT, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="grip" size={20} color={colors.t3} />
        </View>
      </GestureDetector>
    </Animated.View>
  );
}

/**
 * Goals (PRD 6.11, 11): what the person is working toward. Each row counts the saves and
 * reminders Scribe linked to it and opens them; a swipe deletes the goal, with Undo. "Edit" puts
 * the goals in the person's own order by dragging (M12).
 */
export function Goals() {
  const { colors } = useTheme();
  const userId = useAuth().session?.user.id;
  const goals = useGoals(userId);
  const reminders = useReminders(userId).data ?? [];
  const { library, libraryReady } = useCapture();
  const toast = useToast();
  const [ordering, setOrdering] = useState(false);
  if (!userId) return null;

  const list = goals.data ?? [];
  const move = (id: string, toIndex: number) =>
    void moveGoal(userId, id, toIndex).then((ok) => {
      if (!ok) toast.show({ text: 'Couldn’t save the order. Try again.' });
    });
  const add = (text: string) =>
    void addMemory(userId, 'goal', text).then((added) => {
      if (!added.ok) toast.show({ text: 'Couldn’t add that. Try again.' });
    });
  const remove = (id: string) => {
    Keyboard.dismiss();
    void removeMemory(userId, 'goal', id).then((removed) => {
      if (!removed.ok) return toast.show({ text: 'Couldn’t remove that. Try again.' });
      toast.show({ text: 'Goal removed', actions: [{ label: 'Undo', onPress: () => void removed.undo() }] });
    });
  };

  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <SectionTitle>Goals</SectionTitle>
        {/* Nothing to put in order with fewer than two. */}
        {list.length > 1 || ordering ? (
          <Press
            onPress={() => {
              Keyboard.dismiss();
              setOrdering((on) => !on);
            }}
            hitSlop={{ top: 14, bottom: 14, left: 10, right: 10 }}
            accessibilityRole="button"
            accessibilityLabel={ordering ? 'Done' : 'Edit the order of your goals'}
            testID="goals-order-toggle"
            style={{ marginBottom: 12 }}>
            <Text style={{ fontSize: 14, fontWeight: '600', color: colors.t2 }}>{ordering ? 'Done' : 'Edit'}</Text>
          </Press>
        ) : null}
      </View>
      <View style={{ backgroundColor: colors.s1, borderRadius: layout.card.radius, borderCurve: 'continuous', paddingVertical: 2, overflow: 'hidden' }} testID="goals">
        {ordering ? list.map((goal, index) => <OrderRow key={goal.id} goal={goal} index={index} count={list.length} onMove={(toIndex) => move(goal.id, toIndex)} />) : null}
        {(ordering ? [] : list).map((goal) => {
          const count = goalCount(library, reminders, goal.id);
          return (
            <SwipeRow key={goal.id} label="Delete" surface={colors.s1} onAction={() => remove(goal.id)} testID={`swipe-${goal.id}`}>
              <ZoomLink href={{ pathname: '/profile/goal/[id]', params: { id: goal.id } }} when={rowOpens}>
                <Press
                  accessibilityRole="button"
                  accessibilityLabel={`${goal.text}, ${count} linked`}
                  testID={`goal-${goal.id}`}
                  style={[ROW, { gap: 6, paddingLeft: 10, paddingRight: 12 }]}>
                  <Text style={EMOJI}>{goal.emoji}</Text>
                  <Text numberOfLines={1} style={[LINE, { flex: 1, minWidth: 0, color: colors.t1 }]}>
                    {goal.text}
                  </Text>
                  <Text style={{ fontSize: 15, color: colors.t3, fontVariant: ['tabular-nums'] }}>{libraryReady ? count : ''}</Text>
                  <Icon name="chevRight" size={18} color={colors.t3} />
                </Press>
              </ZoomLink>
            </SwipeRow>
          );
        })}
        {ordering ? null : (
          <View style={{ paddingLeft: 10 }}>
            <AddRow kind="goal" placeholder="Add something you want to achieve" onAdd={add} />
          </View>
        )}
      </View>
    </>
  );
}
