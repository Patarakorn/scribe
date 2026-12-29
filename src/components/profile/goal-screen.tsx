import { FACT_MAX } from '@scribe/shared/memory';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';

import { SaveRow } from '@/components/areas/save-row';
import { CircleButton } from '@/components/circle-button';
import { EdgeFade } from '@/components/edge-fade';
import { EmojiKeyboard, type EmojiKeyboardRef } from '@/components/emoji-keyboard';
import { Press } from '@/components/press';
import { PrimaryButton } from '@/components/primary-button';
import { ReminderRow } from '@/components/reminders/reminder-row';
import { Label } from '@/components/save/parts';
import { closeOpenRow, rowOpens } from '@/components/swipe-row';
import { useFrame } from '@/lib/frame';
import { goalReminders, goalSaves, goalSubline } from '@/lib/goals-logic';
import { editMemory, setMemoryEmoji, useGoals } from '@/lib/memory';
import { useReminders } from '@/lib/reminders';
import { useAuth } from '@/providers/auth';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const SIDE = 20;
const TITLE = { fontSize: 28, fontWeight: '700' as const, letterSpacing: -0.56, lineHeight: 32.2 };
const back = () => (router.canGoBack() ? router.back() : router.replace('/profile'));

/**
 * One goal (PRD 6.11): its emoji and its words, which can be changed here, then the saves and the reminders
 * Scribe linked to it. A save opens on top and comes back here.
 */
export function GoalScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const frame = useFrame();
  const userId = useAuth().session?.user.id;
  const goals = useGoals(userId);
  const reminders = useReminders(userId).data ?? [];
  const { library, libraryReady } = useCapture();
  const toast = useToast();
  const [draft, setDraft] = useState<string | null>(null);
  const emojiKeyboard = useRef<EmojiKeyboardRef>(null);

  const goal = goals.data?.find((entry) => entry.id === id);
  const saves = goalSaves(library, id);
  const steps = goalReminders(reminders, id);

  const finish = (typed: string) => {
    const text = draft === null ? null : typed.replace(/\n/g, ' ');
    setDraft(null);
    if (!userId || text === null) return;
    void editMemory(userId, 'goal', id, text).then((ok) => {
      if (!ok) toast.show({ text: 'Couldn’t save that. Try again.' });
    });
  };

  const setEmoji = (emoji: string) => {
    if (!userId) return;
    void setMemoryEmoji(userId, 'goal', id, emoji).then((ok) => {
      if (!ok) toast.show({ text: 'Couldn’t save that. Try again.' });
    });
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }} testID="goal-view">
      {goal ? (
        <ScrollView
          onScrollBeginDrag={closeOpenRow}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingTop: frame.top(112), paddingHorizontal: SIDE, paddingBottom: frame.bottom(130) }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
            <Press onPress={() => void emojiKeyboard.current?.open()} hitSlop={{ top: 6, bottom: 6, left: 8, right: 4 }} accessibilityRole="button" accessibilityLabel={`Emoji ${goal.emoji}`} accessibilityHint="Change the emoji" testID="goal-emoji">
              <Text style={{ fontSize: 30, lineHeight: 37.5 }}>{goal.emoji}</Text>
            </Press>
            {draft === null ? (
              <Press onPress={() => setDraft(goal.text)} accessibilityRole="header" accessibilityLabel={goal.text} accessibilityHint="Edit the goal" testID="goal-title" style={{ flex: 1 }}>
                <Text style={[TITLE, { color: colors.t1 }]}>{goal.text}</Text>
              </Press>
            ) : (
              <TextInput
                value={draft}
                onChangeText={(text) => setDraft(text.replace(/\n/g, ' '))}
                onEndEditing={(event) => finish(event.nativeEvent.text)}
                multiline
                autoFocus
                maxLength={FACT_MAX}
                submitBehavior="blurAndSubmit"
                returnKeyType="done"
                selectionColor={colors.accent}
                keyboardAppearance="dark"
                accessibilityLabel="Goal"
                testID="goal-title"
                style={[TITLE, { flex: 1, padding: 0, color: colors.t1, textAlignVertical: 'top' }]}
              />
            )}
          </View>
          <Text style={{ fontSize: 14, color: colors.t3, marginTop: 4 }} testID="goal-sub">
            {libraryReady ? goalSubline(saves.length, steps.length) : ' '}
          </Text>

          {libraryReady && saves.length === 0 && steps.length === 0 ? <Text style={{ fontSize: 14.5, color: colors.t3, paddingVertical: 34 }}>Nothing linked to this goal yet.</Text> : null}

          {saves.length > 0 ? (
            <>
              <Label style={{ marginTop: 24, marginBottom: 2 }}>Saves</Label>
              {saves.map((item) => (
                <SaveRow key={item.id} row={{ item, kind: 'ready' }} onRetry={() => undefined} open={{ id: item.id, when: rowOpens }} />
              ))}
            </>
          ) : null}

          {steps.length > 0 ? (
            <>
              <Label style={{ marginTop: 24, marginBottom: 2 }}>Reminders</Label>
              {/* The reminder rows bring their own side padding, as they do in the Reminders lists. */}
              <View style={{ marginHorizontal: -SIDE }}>
                {steps.map((row) => (
                  <ReminderRow key={row.id} row={row} />
                ))}
              </View>
            </>
          ) : null}
        </ScrollView>
      ) : goals.isPending ? null : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, paddingHorizontal: 40 }}>
          <Text style={{ fontSize: 17, color: colors.t3, textAlign: 'center' }}>This goal is no longer here.</Text>
          <PrimaryButton label="Back" tone="quiet" onPress={back} />
        </View>
      )}
      <EmojiKeyboard ref={emojiKeyboard} onPick={setEmoji} />
      <EdgeFade edge="top" height={frame.top(112)} />
      <EdgeFade edge="bottom" height={frame.bottom(120)} />
      <View style={{ position: 'absolute', top: frame.top(54), left: 16 }}>
        <CircleButton icon="chevLeft" label="Back to Profile" onPress={back} testID="goal-back" />
      </View>
    </View>
  );
}
