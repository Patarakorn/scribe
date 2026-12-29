import { FACT_MAX, type MemoryKind } from '@scribe/shared/memory';
import { useState } from 'react';
import { Keyboard, Text, TextInput, View } from 'react-native';

import { Chip } from '@/components/chip';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { rowOpens, SwipeRow } from '@/components/swipe-row';
import { SectionTitle } from '@/components/text';
import { ZoomLink } from '@/components/zoom-link';
import { goalCount, type MemoryLine } from '@/lib/goals-logic';
import { addMemory, editMemory, removeMemory, useFacts, useGoals } from '@/lib/memory';
import { useReminders } from '@/lib/reminders';
import { layout } from '@/lib/tokens';
import { useAuth } from '@/providers/auth';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const ROW = { flexDirection: 'row' as const, alignItems: 'center' as const, minHeight: 50 };
const LINE = { fontSize: 15.5 };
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

/** One thing Scribe knows: a tap edits it where it is, and × removes it. */
function FactRow({ fact, onEdit, onRemove }: { fact: MemoryLine; onEdit: (text: string) => void; onRemove: () => void }) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState<string | null>(null);
  const finish = (typed: string) => {
    if (draft !== null) onEdit(typed);
    setDraft(null);
  };
  return (
    <View style={ROW}>
      <Text accessibilityElementsHidden importantForAccessibility="no" style={EMOJI}>
        {fact.emoji}
      </Text>
      {draft === null ? (
        <Press
          onPress={() => setDraft(fact.text)}
          flashRadius={10}
          accessibilityRole="button"
          accessibilityLabel={fact.text}
          accessibilityHint="Edit this line"
          testID={`fact-input-${fact.id}`}
          style={{ flex: 1, minHeight: layout.minTouch, paddingLeft: 6, justifyContent: 'center' }}>
          <Text numberOfLines={1} style={[LINE, { color: colors.t1 }]}>
            {fact.text}
          </Text>
        </Press>
      ) : (
        <TextInput
          value={draft}
          onChangeText={setDraft}
          onEndEditing={(event) => finish(event.nativeEvent.text)}
          autoFocus
          maxLength={FACT_MAX}
          returnKeyType="done"
          submitBehavior="blurAndSubmit"
          selectionColor={colors.accent}
          keyboardAppearance="dark"
          accessibilityLabel="Edit this line"
          testID={`fact-input-${fact.id}`}
          style={[LINE, { flex: 1, height: layout.minTouch, paddingVertical: 0, paddingLeft: 6, color: colors.t1 }]}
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
  if (!userId) return null;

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
          <FactRow key={fact.id} fact={fact} onEdit={(text) => edit(fact.id, text)} onRemove={() => remove(fact.id)} />
        ))}
        <AddRow kind="fact" placeholder="Add something Scribe should know" onAdd={add} />
      </View>
    </>
  );
}

/**
 * Goals (PRD 6.11, 11): what the person is working toward. Each row counts the saves and
 * reminders Scribe linked to it and opens them; a swipe deletes the goal, with Undo.
 */
export function Goals() {
  const { colors } = useTheme();
  const userId = useAuth().session?.user.id;
  const goals = useGoals(userId);
  const reminders = useReminders(userId).data ?? [];
  const { library, libraryReady } = useCapture();
  const toast = useToast();
  if (!userId) return null;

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
      <SectionTitle>Goals</SectionTitle>
      <View style={{ backgroundColor: colors.s1, borderRadius: layout.card.radius, borderCurve: 'continuous', paddingVertical: 2, overflow: 'hidden' }} testID="goals">
        {(goals.data ?? []).map((goal) => {
          const count = goalCount(library, reminders, goal.id);
          return (
            <SwipeRow key={goal.id} label="Delete" surface={colors.s1} onAction={() => remove(goal.id)} testID={`swipe-${goal.id}`}>
              <ZoomLink href={{ pathname: '/profile/goal/[id]', params: { id: goal.id } }} when={rowOpens}>
                <Press
                  flashRadius={0}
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
        <View style={{ paddingLeft: 10 }}>
          <AddRow kind="goal" placeholder="Add something you want to achieve" onAdd={add} />
        </View>
      </View>
    </>
  );
}
