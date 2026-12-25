import { reminderLine, reminderTimeOptions, type ReminderCard as ReminderCardData } from '@scribe/shared/ask';
import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';

import { CardShell } from '@/components/ask/cards/shell';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { setReminderDone, setReminderRemoved, setReminderTitle, setReminderWhen, useReminder, type LiveReminder } from '@/lib/ask';
import { layout } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

/**
 * A reminder Scribe set while answering. It is the reminder itself, read as it is now: its title
 * can be corrected, the chip steps through other times, the circle completes it and Undo takes it
 * away again.
 */
export function ReminderCard({ card }: { card: ReminderCardData }) {
  const { colors } = useTheme();
  const toast = useToast();
  const query = useReminder(card.reminder_id);
  const seed: LiveReminder = { id: card.reminder_id, title: card.title, due_date: card.due_date, due_time: card.due_time, status: 'open', deleted_at: null };
  // A reminder that no longer exists is shown as removed, without a way back.
  const gone = query.isSuccess && query.data === null;
  const reminder = query.data ?? seed;
  const removed = gone || reminder.deleted_at !== null;
  const done = reminder.status === 'done';
  const [draft, setDraft] = useState<string | null>(null);

  const failed = () => toast.show({ text: 'Couldn’t change the reminder. Try again.' });
  const attempt = async (change: Promise<boolean>) => {
    if (!(await change)) failed();
  };

  const nextTime = () => {
    if (!card.due_date || !reminder.due_date) return;
    const options = reminderTimeOptions({ due_date: card.due_date, due_time: card.due_time });
    const at = options.findIndex((option) => option.due_date === reminder.due_date && option.due_time === (reminder.due_time ? reminder.due_time.slice(0, 5) : null));
    void attempt(setReminderWhen(reminder, options[(at + 1) % options.length]));
  };

  const commitTitle = () => {
    const clean = (draft ?? '').replace(/\s+/g, ' ').trim();
    setDraft(null);
    if (draft !== null && clean && clean !== reminder.title) void attempt(setReminderTitle(reminder, clean));
  };

  if (removed) {
    return (
      <CardShell testID="card-reminder" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 16, paddingRight: 8, minHeight: 52 }}>
        <Text style={{ fontSize: 14.5, color: colors.t3 }}>Reminder removed.</Text>
        {gone ? null : (
          <Press
            onPress={() => void attempt(setReminderRemoved(reminder, false))}
            accessibilityRole="button"
            accessibilityLabel="Restore"
            testID="reminder-restore"
            style={{ minHeight: layout.minTouch, paddingHorizontal: 8, justifyContent: 'center' }}>
            <Text style={{ fontSize: 14.5, fontWeight: '600', color: colors.t1 }}>Restore</Text>
          </Press>
        )}
      </CardShell>
    );
  }

  return (
    <CardShell testID="card-reminder" style={{ flexDirection: 'row', alignItems: 'flex-start', paddingTop: 6, paddingRight: 10, paddingBottom: 2, paddingLeft: 4 }}>
      <Press
        haptic
        onPress={() => void attempt(setReminderDone(reminder, !done))}
        accessibilityRole="checkbox"
        accessibilityLabel="Complete reminder"
        accessibilityState={{ checked: done }}
        style={{ width: layout.minTouch, height: layout.minTouch, alignItems: 'center', justifyContent: 'center' }}>
        <View
          style={{
            width: layout.tick,
            height: layout.tick,
            borderRadius: layout.tick / 2,
            borderWidth: 1.6,
            borderColor: done ? colors.accent : colors.t3,
            backgroundColor: done ? colors.accent : 'transparent',
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          {done ? <Icon name="tick" small color={colors.ink} /> : null}
        </View>
      </Press>
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <TextInput
          value={draft ?? reminder.title}
          onChangeText={setDraft}
          onBlur={commitTitle}
          onSubmitEditing={commitTitle}
          submitBehavior="blurAndSubmit"
          returnKeyType="done"
          maxLength={200}
          selectionColor={colors.accent}
          keyboardAppearance="dark"
          accessibilityHint="Reminder title"
          style={{ height: layout.minTouch, fontSize: 16.5, fontWeight: '600', color: done ? colors.t3 : colors.t1, paddingVertical: 0, textDecorationLine: done ? 'line-through' : 'none' }}
        />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {reminder.due_date ? (
            <Press
              haptic
              onPress={nextTime}
              hitSlop={{ top: 6, bottom: 6 }}
              accessibilityRole="button"
              accessibilityLabel={reminderLine(reminder.due_date, reminder.due_time)}
              accessibilityHint="Changes the time"
              testID="reminder-time"
              style={{ height: 32, paddingLeft: 9, paddingRight: 12, borderRadius: 16, backgroundColor: colors.s3, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Icon name="calendar" small color={colors.t2} />
              <Text style={{ fontSize: 13.5, fontWeight: '500', color: colors.t1 }}>{reminderLine(reminder.due_date, reminder.due_time)}</Text>
            </Press>
          ) : null}
          {card.areas.map((area) => (
            <View key={area.id} style={{ height: 32, paddingHorizontal: 12, borderRadius: 16, backgroundColor: colors.s3, justifyContent: 'center' }}>
              <Text style={{ fontSize: 13.5, fontWeight: '500', color: colors.t2 }}>{`${area.emoji} ${area.name}`.trim()}</Text>
            </View>
          ))}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ fontSize: 13, color: colors.t3 }}>Saved to Reminders</Text>
          <Press
            onPress={() => void attempt(setReminderRemoved(reminder, true))}
            accessibilityRole="button"
            accessibilityLabel="Undo"
            accessibilityHint="Removes the reminder"
            testID="reminder-undo"
            style={{ minHeight: layout.minTouch, paddingHorizontal: 6, justifyContent: 'center' }}>
            <Text style={{ fontSize: 14.5, fontWeight: '600', color: colors.t1 }}>Undo</Text>
          </Press>
        </View>
      </View>
    </CardShell>
  );
}
