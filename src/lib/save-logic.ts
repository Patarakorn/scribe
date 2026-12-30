// What one save's screen shows and how it changes (PRD 6.5 to 6.7): which views it can open in,
// its actionables, and the reminder Scribe suggested for it. Pure, so it is tested without a phone.
import { shortDate } from '@scribe/shared/dates';
import { isVideoType, type ItemType, typeLabel } from '@scribe/shared/items';
import { reminderLabels } from '@scribe/shared/reminder-labels';
import type { SlidesData } from '@scribe/shared/slides';
import { type Article, DeckData, EventData, FollowAlongData, ThreadData, TranscriptData } from '@scribe/shared/understand';

import type { MapPlace } from '@/lib/map-logic';
import type { Clip } from '@/lib/replay-logic';
import type { TranscriptNote } from '@/lib/transcript-logic';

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
  /** The person edited the summary line or the article's words: a rewrite keeps them (M12). */
  text_edited: boolean;
  dek: string | null;
  view: string | null;
  view_data: unknown;
  article: Article | null;
  context_note: string | null;
  rewriting: boolean;
  source_line: string | null;
  source_url: string | null;
  source_platform: string | null;
  source_author: string | null;
  duration_seconds: number | null;
  original_path: string | null;
  original_name: string | null;
  original_mime: string | null;
  thumb_path: string | null;
  raw_text: string | null;
  captured_at: string;
  calendar_added_at: string | null;
  /** A recording's audio is kept until this day (PRD 8.4), and this says when it was deleted. */
  audio_delete_after: string | null;
  audio_deleted_at: string | null;
  /** Set on a recording that was cut short and saved up to here. */
  recovered_seconds: number | null;
};

/** `segments` and `notes` are a recording's audio and what was typed during it; empty for every other save. */
export type SaveDetail = { item: SaveItem; actionables: Actionable[]; reminders: SaveReminder[]; places: MapPlace[]; segments: Clip[]; notes: TranscriptNote[] };

// ---------------------------------------------------------------- views

export const SAVE_VIEWS = ['article', 'list', 'thread', 'event', 'media_only', 'transcript', 'map', 'follow_along', 'deck'] as const;
export type SaveView = (typeof SAVE_VIEWS)[number];

const VIEW_LABELS: Record<SaveView, string> = { article: 'Article', list: 'List', thread: 'Thread', event: 'Event', media_only: 'Photo', transcript: 'Transcript', map: 'Map', follow_along: 'Steps', deck: 'Slides' };
export const viewLabel = (view: SaveView): string => VIEW_LABELS[view];

export const threadOf = (detail: SaveDetail): ThreadData | null => {
  const parsed = ThreadData.safeParse(detail.item.view_data);
  return parsed.success ? parsed.data : null;
};

export const eventOf = (detail: SaveDetail): EventData | null => {
  const parsed = EventData.safeParse(detail.item.view_data);
  return parsed.success ? parsed.data : null;
};

/** The summary, key points and chapters of a video. Only something with a running time has them. */
export const transcriptOf = (detail: SaveDetail): TranscriptData | null => {
  if (!isVideoType(detail.item.type) && detail.item.type !== 'recording') return null;
  const parsed = TranscriptData.safeParse(detail.item.view_data);
  return parsed.success ? parsed.data : null;
};

/** A workout's movements or a recipe's steps, to follow one at a time (PRD 7.3). */
export const followOf = (detail: SaveDetail): FollowAlongData | null => {
  const parsed = FollowAlongData.safeParse(detail.item.view_data);
  return parsed.success ? parsed.data : null;
};

/** Lecture slides with a note on each (PRD 7.4). A deck is shown once it has pages to show. */
export const deckOf = (detail: SaveDetail): DeckData | null => {
  const parsed = DeckData.safeParse(detail.item.view_data);
  return parsed.success && parsed.data.pages.length > 0 ? parsed.data : null;
};

/**
 * A lecture recorded with its slides attached (M14): the deck it was given, and which slide was
 * up when. The deck's pages are the deck's own (a save of its own); the recording keeps the times.
 */
export const lectureSlidesOf = (detail: SaveDetail): SlidesData | null => (detail.item.type === 'recording' ? (transcriptOf(detail)?.slides ?? null) : null);

/**
 * The views this save has something to show in ("Show as…"): its special view first, a map when
 * it names places, a list when it has actionables, and always the article. A plain photo has only itself.
 */
export function availableViews(detail: SaveDetail): SaveView[] {
  if (!detail.item.article) return ['media_only'];
  const views: SaveView[] = [];
  if (threadOf(detail)) views.push('thread');
  if (eventOf(detail)) views.push('event');
  if (transcriptOf(detail)) views.push('transcript');
  if (followOf(detail)) views.push('follow_along');
  if (deckOf(detail) || lectureSlidesOf(detail)) views.push('deck');
  if (detail.places.length > 0) views.push('map');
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

// ---------------------------------------------------------------- a place's reminder

export type PlaceReminder = { set: boolean; reminderId: string | null; label: string; title: string; due_date: string | null; due_time: string | null };

/**
 * "Remind me" on a place's card: a reminder to go there, at the time Scribe suggested for the save
 * when it has one. Once set, the button shows that time and takes the reminder away again.
 */
export function placeReminder(detail: SaveDetail, placeName: string, today: string): PlaceReminder {
  const title = `Go to ${placeName}`;
  const own = detail.reminders.find((reminder) => reminder.created_via === 'manual' && reminder.status === 'open' && reminder.title === title);
  if (own) {
    const label = own.due_date ? reminderLabels({ due_date: own.due_date, due_time: own.due_time }, today).short : 'Reminder set';
    return { set: true, reminderId: own.id, label, title, due_date: own.due_date, due_time: own.due_time };
  }
  const time = suggested(detail);
  return { set: false, reminderId: null, label: 'Remind me', title, due_date: time?.due_date ?? null, due_time: time?.due_time ?? null };
}

// ---------------------------------------------------------------- delete (M14)

/**
 * What Delete removes with a save: the save, and the things it is made of (the pages of a save
 * that was combined, what was added to a recording). Each once, the save first.
 */
export function withPages(id: string, rows: readonly { child_item_id: string }[]): string[] {
  return [...new Set([id, ...rows.map((row) => row.child_item_id)])];
}

/**
 * What saves that were removed still list as pages, and did not take with them. Undo on the card
 * of a recording, and a recording too short to keep, remove the recording only: what was
 * attached to it is the person's own photo or PDF, so each is given back as a save of its own.
 */
export function pagesLeft(removed: readonly string[], rows: readonly { child_item_id: string }[]): string[] {
  return [...new Set(rows.map((row) => row.child_item_id))].filter((id) => !removed.includes(id));
}

/** What is said when a save was removed and `released` things attached to it became saves of their own. */
export function removedWithPages(text: string, released: number): { text: string; sub?: string } {
  if (released <= 0) return { text };
  return { text, sub: released === 1 ? 'What you attached is its own save' : 'Each thing you attached is its own save' };
}

/**
 * What follows "Removed" once the removal has been answered. A removal is not queued: with no
 * connection it fails and the save comes back where it was, so the toast that said "Removed"
 * is taken back. Nothing more is said when it went and nothing was given back.
 */
export function afterRemoval(text: string, ok: boolean, released: number): { text: string; sub?: string } | null {
  if (!ok) return { text: 'Couldn’t remove that. Try again.' };
  return released > 0 ? removedWithPages(text, released) : null;
}

/**
 * What "Transcribe again" was answered. `busy`: the recording is being written for another
 * reason right now (something was added to it), so nothing was started; it can be asked again.
 */
export function retranscribeOutcome(sent: { ok: boolean; status?: number | null; code?: string }): 'started' | 'busy' | 'failed' {
  if (sent.ok) return 'started';
  return sent.status === 409 && sent.code === 'busy' ? 'busy' : 'failed';
}
