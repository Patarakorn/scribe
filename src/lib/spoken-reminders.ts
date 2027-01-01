import type { SpokenRemindersResponse } from '@scribe/shared/capture';
import type { ReminderRow } from '@scribe/shared/reminders';

import { callCapture } from '@/lib/capture-api';
import { queryClient } from '@/lib/query';
import { asRows, spokenOutcome, type SpokenOutcome } from '@/lib/reminder-step-logic';
import { deleteReminder, refetchReminders, remindersKey, type Undoable } from '@/lib/reminders';

// The Reminder tile (M18): what was said goes to `capture`, which makes every reminder in it. They
// are put in the Reminders list at once, and the live feed keeps them current from there.

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export async function setSpokenReminders(userId: string, text: string): Promise<SpokenOutcome> {
  const sent = await callCapture<SpokenRemindersResponse>({ action: 'reminder_spoken', text: text.trim(), timezone: zone() });
  const outcome = spokenOutcome(sent);
  if (outcome.kind !== 'made') return outcome;
  const made = new Set(outcome.reminders.map((reminder) => reminder.id));
  queryClient.setQueryData<ReminderRow[]>(remindersKey(userId), (rows) => [...(rows ?? []).filter((row) => !made.has(row.id)), ...asRows(outcome.reminders, new Date().toISOString())]);
  void refetchReminders(userId);
  // As with a reminder typed by hand: Scribe looks for the goal each one helps (PRD 11).
  for (const id of made) void callCapture({ action: 'tag_reminder', id });
  return outcome;
}

/** Undo on the card: every reminder it set is deleted. `undo` brings them all back. */
export async function removeSpokenReminders(userId: string, ids: readonly string[]): Promise<Undoable> {
  const results = await Promise.all(ids.map((id) => deleteReminder(userId, id)));
  return {
    ok: results.every((result) => result.ok),
    undo: async () => (await Promise.all(results.filter((result) => result.ok).map((result) => result.undo()))).every(Boolean),
  };
}
