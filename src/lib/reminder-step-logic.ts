// The Reminder tile (M18): the person says a reminder (or types it), and it is set. Opening the
// step starts the phone's own dictation at once; once they stop talking, or tap Set reminder,
// what is in the field is sent, and the card shows what was set, with Edit and Undo. Everything
// that decides is here, so it is tested without a phone.
import { MAX_SPOKEN_CHARS, type SpokenReminder, type SpokenRemindersResponse } from '@scribe/shared/capture';
import { clock } from '@scribe/shared/reminder-labels';
import { dayLabel, repeatText, type ReminderRow } from '@scribe/shared/reminders';
import { limitMessage } from '@scribe/shared/usage';

import type { Sent } from '@/lib/capture-api';

export const REMINDER_STEP = {
  title: 'New reminder',
  placeholder: 'Remind me to…',
  set: 'Set reminder',
  setting: 'Setting…',
  listening: 'Listening…',
  /** The question before the system's, for the microphone and speech recognition. */
  why: 'To set reminders by saying them.',
} as const;
export const NONE_FOUND = 'Couldn’t find a reminder in that';
export const SET_FAILED = 'Couldn’t set the reminder. Try again.';
export const UNDO_FAILED = 'Couldn’t undo that. Try again.';
export const DICTATION_OFF = 'Dictation is off for Scribe. Turn on Microphone and Speech Recognition in Settings.';

/** What a test build "hears" on this step: a simulator has no microphone to speak into. */
export const E2E_REMINDER_PHRASE = 'gym every day except Sunday at 7am';

/**
 * How long a pause counts as having stopped talking. A test build waits longer, so a flow that
 * types instead can tap the field before what it "heard" is sent, even after an optional tap on
 * iOS's "Open in Scribe?" that waits several seconds when the question does not come.
 */
export function silenceFor(testBuild: boolean): number {
  return testBuild ? 15000 : 2000;
}

export function canSet(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_SPOKEN_CHARS;
}

/** What was in the field when listening started, then what has been heard since. */
export function joinHeard(before: string, heard: string): string {
  return [before.trim(), heard.trim()].filter(Boolean).join(' ');
}

/**
 * Why listening ended: `send` when the person stopped talking or tapped Set reminder, `pause`
 * when they tapped the mic or the field to fix words, null when the phone stopped by itself.
 */
export type EndIntent = 'send' | 'pause' | null;

/** What happens once listening is over: send the words, bring up the keyboard, or leave it be. */
export function endAction(intent: EndIntent, text: string): 'send' | 'focus' | 'stay' {
  if (intent === 'pause') return 'stay';
  return canSet(text) ? 'send' : 'focus';
}

export type SpokenOutcome = { kind: 'made'; reminders: SpokenReminder[] } | { kind: 'none' } | { kind: 'limit' } | { kind: 'failed' };

export function spokenOutcome(sent: Sent<SpokenRemindersResponse>): SpokenOutcome {
  if (!sent.ok) return sent.status === 429 && sent.limit === 'captures' ? { kind: 'limit' } : { kind: 'failed' };
  if (!sent.data || !Array.isArray(sent.data.reminders)) return { kind: 'failed' };
  return sent.data.reminders.length > 0 ? { kind: 'made', reminders: sent.data.reminders } : { kind: 'none' };
}

/**
 * The line under the field when nothing was set. It is drawn in the sheet, not as a toast: the
 * sheet is in front of the toasts, and the words stay for the person to fix.
 */
export function outcomeNote(outcome: SpokenOutcome): string | null {
  if (outcome.kind === 'made') return null;
  if (outcome.kind === 'none') return NONE_FOUND;
  if (outcome.kind === 'limit') {
    const limit = limitMessage('captures');
    return `${limit.text} ${limit.sub}`;
  }
  return SET_FAILED;
}

export function cardTitle(count: number): string {
  return count === 1 ? 'Reminder set' : `${count} reminders set`;
}

export function removedToast(count: number): string {
  return count === 1 ? 'Reminder removed' : `${count} reminders removed`;
}

/** "Tomorrow, 7:00 AM · Weekly on Mon, Tue, Wed, Thu, Fri, Sat" */
export function reminderLine(reminder: Pick<SpokenReminder, 'due_date' | 'due_time' | 'repeat_rule'>, today: string): string {
  const time = reminder.due_time ? `, ${clock(reminder.due_time.slice(0, 5), true)}` : '';
  return `${dayLabel(reminder.due_date, today)}${time}${repeatText(reminder.repeat_rule)}`;
}

/** The reminders as the Reminders list holds them, so they are there at once. */
export function asRows(made: readonly SpokenReminder[], createdAt: string): ReminderRow[] {
  return made.map((reminder) => ({
    ...reminder,
    flagged: false,
    status: 'open',
    source_item_id: null,
    created_via: 'spoken',
    completed_at: null,
    snoozed_until: null,
    created_at: createdAt,
    area_ids: [],
    goal_id: null,
  }));
}

/** What the card shows: each reminder as it is in the list now, so a change made with Edit shows. */
export function cardReminders(made: readonly SpokenReminder[], rows: readonly ReminderRow[]): SpokenReminder[] {
  return made.map((reminder) => {
    const row = rows.find((entry) => entry.id === reminder.id);
    if (!row || !row.due_date || !row.due_time) return reminder;
    return { id: reminder.id, title: row.title, due_date: row.due_date, due_time: row.due_time.slice(0, 5), repeat_rule: row.repeat_rule };
  });
}
