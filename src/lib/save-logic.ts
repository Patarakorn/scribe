// What one save's screen shows and how it changes (PRD 6.5 to 6.7): which views it can open in,
// its actionables, and the reminder Scribe suggested for it. Pure, so it is tested without a phone.
import { shortDate } from '@scribe/shared/dates';
import { type ItemType, typeLabel } from '@scribe/shared/items';
import { reminderLabels } from '@scribe/shared/reminder-labels';
import { type Article, EventData, ThreadData } from '@scribe/shared/understand';

export type Actionable = {
  id: string;
  ord: number;
  text: string;
  detail: string | null;
  url: string | null;
  reminder_title: string | null;
  done: boolean;
  user_edited: boolean;
  reminder_id: string | null;
};

export type SaveReminder = { id: string; title: string; due_date: string | null; due_time: string | null; status: string; created_via: string };

export type SaveItem = {
  id: string;
  type: ItemType;
  status: string;
  title: string | null;
  title_edited: boolean;
  dek: string | null;
  view: string | null;
  view_data: unknown;
  article: Article | null;
  context_note: string | null;
  rewriting: boolean;
  source_line: string | null;
  source_url: string | null;
  original_path: string | null;
  original_name: string | null;
  original_mime: string | null;
  thumb_path: string | null;
  raw_text: string | null;
  captured_at: string;
  calendar_added_at: string | null;
};

export type SaveDetail = { item: SaveItem; actionables: Actionable[]; reminders: SaveReminder[] };

// ---------------------------------------------------------------- views

export const SAVE_VIEWS = ['article', 'list', 'thread', 'event', 'media_only'] as const;
export type SaveView = (typeof SAVE_VIEWS)[number];

const VIEW_LABELS: Record<SaveView, string> = { article: 'Article', list: 'List', thread: 'Thread', event: 'Event', media_only: 'Photo' };
export const viewLabel = (view: SaveView): string => VIEW_LABELS[view];

export const threadOf = (detail: SaveDetail): ThreadData | null => {
  const parsed = ThreadData.safeParse(detail.item.view_data);
  return parsed.success ? parsed.data : null;
};

export const eventOf = (detail: SaveDetail): EventData | null => {
  const parsed = EventData.safeParse(detail.item.view_data);
  return parsed.success ? parsed.data : null;
};

/**
 * The views this save has something to show in ("Show as…"): its special view first, a list when
 * it has actionables, and always the article. A plain photo has only itself.
 */
export function availableViews(detail: SaveDetail): SaveView[] {
  if (!detail.item.article) return ['media_only'];
  const views: SaveView[] = [];
  if (threadOf(detail)) views.push('thread');
  if (eventOf(detail)) views.push('event');
  if (detail.actionables.length > 0) views.push('list');
  views.push('article');
  return views;
}

/** The view the save opens in: the stored one when the save can be shown that way, else the article. */
export function openView(detail: SaveDetail): SaveView {
  const views = availableViews(detail);
  const stored = detail.item.view as SaveView | null;
  return stored && views.includes(stored) ? stored : views[views.length - 1];
}

/** "Fun · Screenshot · Saved Dec 18" */
export function kickerLine(areaNames: readonly string[], type: ItemType, capturedAt: string, timeZone: string): string {
  const parts = [typeLabel(type), `Saved ${shortDate(new Date(capturedAt), timeZone)}`];
  if (areaNames.length > 0) parts.unshift(areaNames.join(', '));
  return parts.join(' · ');
}

// ---------------------------------------------------------------- actionables

const inOrder = (list: readonly Actionable[]) => [...list].sort((a, b) => a.ord - b.ord);

export function splitDone(list: readonly Actionable[]): { open: Actionable[]; done: Actionable[] } {
  const sorted = inOrder(list);
  return { open: sorted.filter((entry) => !entry.done), done: sorted.filter((entry) => entry.done) };
}

export function toggleActionable(list: readonly Actionable[], id: string): Actionable[] {
  return list.map((entry) => (entry.id === id ? { ...entry, done: !entry.done } : entry));
}

/** Empty words change nothing: an item is removed by swiping it, not by clearing it. */
export function editActionable<T extends readonly Actionable[]>(list: T, id: string, text: string): T | Actionable[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return list;
  return list.map((entry) => (entry.id === id ? { ...entry, text: clean, user_edited: true } : entry));
}

export function addActionable<T extends readonly Actionable[]>(list: T, id: string, text: string): T | Actionable[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return list;
  const ord = list.reduce((max, entry) => Math.max(max, entry.ord), -1) + 1;
  return [...list, { id, ord, text: clean, detail: null, url: null, reminder_title: null, done: false, user_edited: true, reminder_id: null }];
}

export function removeActionable(list: readonly Actionable[], id: string): Actionable[] {
  return list.filter((entry) => entry.id !== id);
}

/** Moves an item to a place in the list and numbers the list again from 0. */
export function moveActionable(list: readonly Actionable[], id: string, toIndex: number): Actionable[] {
  const sorted = inOrder(list);
  const from = sorted.findIndex((entry) => entry.id === id);
  if (from < 0) return sorted;
  const [moved] = sorted.splice(from, 1);
  sorted.splice(Math.max(0, Math.min(toIndex, sorted.length)), 0, moved);
  return sorted.map((entry, ord) => (entry.ord === ord ? entry : { ...entry, ord }));
}

// ---------------------------------------------------------------- the suggested reminder

const suggested = (detail: SaveDetail) => detail.reminders.find((reminder) => reminder.created_via === 'suggestion' && reminder.due_date && (reminder.status === 'suggested' || reminder.status === 'open'));

export type SuggestionState = { reminderId: string; set: boolean; label: string; short: string; toast: string };

/** The full-width button under the actionables: Scribe's suggested time, offered or already set. */
export function suggestionState(detail: SaveDetail, today: string): SuggestionState | null {
  const reminder = suggested(detail);
  if (!reminder?.due_date) return null;
  const labels = reminderLabels({ due_date: reminder.due_date, due_time: reminder.due_time }, today);
  const set = reminder.status === 'open';
  return { reminderId: reminder.id, set, label: set ? labels.set : labels.ask, short: labels.short, toast: `Reminder set · ${labels.short}` };
}

/** The reminder a row's "Remind me" sets: the item's own words at Scribe's suggested time. No suggestion, no pill. */
export function reminderFor(detail: SaveDetail, actionableId: string): { title: string; due_date: string; due_time: string | null } | null {
  const reminder = suggested(detail);
  const entry = detail.actionables.find((row) => row.id === actionableId);
  if (!reminder?.due_date || !entry) return null;
  return { title: entry.reminder_title?.trim() || entry.text, due_date: reminder.due_date, due_time: reminder.due_time };
}

/** The pill on one row: its reminder's short time once set, "Remind me" when Scribe has a time to offer, else nothing. */
export function actionablePill(detail: SaveDetail, actionableId: string, today: string): { set: boolean; label: string } | null {
  const entry = detail.actionables.find((row) => row.id === actionableId);
  if (!entry) return null;
  const own = entry.reminder_id ? detail.reminders.find((reminder) => reminder.id === entry.reminder_id) : null;
  if (own?.due_date) return { set: true, label: reminderLabels({ due_date: own.due_date, due_time: own.due_time }, today).short };
  return reminderFor(detail, actionableId) ? { set: false, label: 'Remind me' } : null;
}

/** The event card's reminder: set once Scribe's suggestion for the save has been accepted. */
export function eventReminder(detail: SaveDetail): { set: boolean; due_date: string | null } {
  const reminder = detail.reminders.find((entry) => entry.created_via === 'suggestion' && entry.status === 'open' && entry.due_date);
  return { set: Boolean(reminder), due_date: reminder?.due_date ?? null };
}
