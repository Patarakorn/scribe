// The reminders as they are held on the phone, and how each action changes them before the
// server has answered (PRD 3.3: every change shows at once). Pure, so it is tested without a phone.
import { advanceDate, suggestionAddedToast, suggestionText, type ReminderRow } from '@scribe/shared/reminders';

import type { ReminderPayload } from '@/lib/reminder-sheet-logic';

export function createRow(rows: readonly ReminderRow[], input: ReminderPayload & { id: string; created_via?: string }, now: string): ReminderRow[] {
  const { created_via: via, ...rest } = input;
  return [...rows, { ...rest, status: 'open', created_via: via ?? 'manual', completed_at: null, snoozed_until: null, created_at: now }];
}

export function patchRow(rows: readonly ReminderRow[], id: string, patch: Partial<ReminderRow>): ReminderRow[] {
  return rows.map((row) => (row.id === id ? { ...row, ...patch } : row));
}

export function removeRow(rows: readonly ReminderRow[], id: string): ReminderRow[] {
  return rows.filter((row) => row.id !== id);
}

/** Set when a repeat was completed: where it went, and the id of the finished occurrence that was kept. */
export type Advance = { next: string; completionId: string };

/**
 * Completing. A one-off is marked done. A repeat moves on to its next day and leaves a finished
 * copy of the occurrence behind, which is what the Completed list shows (PRD 6.10).
 */
export function completeRow(rows: readonly ReminderRow[], id: string, at: { now: string; today: string; completionId: string }): { rows: ReminderRow[]; advanced: Advance | null } {
  const row = rows.find((entry) => entry.id === id);
  if (!row) return { rows: rows as ReminderRow[], advanced: null };
  const next = row.due_date ? advanceDate(row.repeat_rule, row.due_date, at.today) : null;
  if (!next) return { rows: patchRow(rows, id, { status: 'done', completed_at: at.now, snoozed_until: null }), advanced: null };
  const finished: ReminderRow = { ...row, id: at.completionId, status: 'done', completed_at: at.now, repeat_rule: null, snoozed_until: null, area_ids: [...row.area_ids] };
  return { rows: [...patchRow(rows, id, { due_date: next, snoozed_until: null }), finished], advanced: { next, completionId: at.completionId } };
}

/** Undo for completeRow: the reminder as it was, and no finished copy. */
export function undoComplete(rows: readonly ReminderRow[], before: ReminderRow, advanced: Advance | null): ReminderRow[] {
  const kept = advanced ? rows.filter((row) => row.id !== advanced.completionId) : (rows as ReminderRow[]);
  return kept.map((row) => (row.id === before.id ? before : row));
}

export function reopenRow(rows: readonly ReminderRow[], id: string): ReminderRow[] {
  return patchRow(rows, id, { status: 'open', completed_at: null });
}

// ------------------------------------------------------------------ sources and suggestions

const NOUNS: Record<string, string> = { reel: 'reel', video: 'video', screenshot: 'screenshot', photo: 'photo', document: 'document', chat: 'chat', recording: 'recording', note: 'note', article: 'article' };

/** How a save is named in a sentence: "from your screenshot". */
export const sourceNoun = (type: string): string => NOUNS[type] ?? 'save';

export type SuggestionCard = { id: string; itemId: string | null; text: string; meta: string; toast: string };

export type SuggestionStack = { first: SuggestionCard; more: number; moreLabel: string | null };

/**
 * Reminders shows one suggestion, however many wait: the rest are a line on the same card that
 * opens them all, so the lists below do not move down with every suggestion.
 */
export function suggestionStack(cards: readonly SuggestionCard[]): SuggestionStack | null {
  const [first] = cards;
  if (!first) return null;
  const more = cards.length - 1;
  return { first, more, moreLabel: more === 0 ? null : `${more} more ${more === 1 ? 'suggestion' : 'suggestions'}` };
}

/** The toast after Add all: one line for the lot. */
export function addedAllToast(count: number): string {
  return count === 1 ? '1 reminder added' : `${count} reminders added`;
}

/** The toast after Dismiss all (M17): one line for the lot. */
export function dismissedAllToast(count: number): string {
  return count === 1 ? '1 suggestion dismissed' : `${count} suggestions dismissed`;
}

/** Day, then time (none last), then when it was made: one fixed order for the cards. */
const soonest = (row: ReminderRow) => `${row.due_date ?? '9999'} ${row.due_time ?? '99'} ${row.created_at} ${row.id}`;

/** The cards on Reminders home: what Scribe suggested and nobody has answered yet, soonest first. */
export function suggestionCards(rows: readonly ReminderRow[], items: Readonly<Record<string, { type: string; title: string | null } | undefined>>, today: string): SuggestionCard[] {
  return rows
    // A suggestion for a day that has gone by is no longer offered.
    .filter((row) => row.status === 'suggested' && (row.source_item_id === null || items[row.source_item_id]) && !(row.due_date && row.due_date < today))
    .sort((a, b) => (soonest(a) < soonest(b) ? -1 : soonest(a) > soonest(b) ? 1 : 0))
    .map((row) => {
      const item = row.source_item_id ? items[row.source_item_id] : undefined;
      return {
        id: row.id,
        itemId: row.source_item_id,
        text: suggestionText(row.title, item ? sourceNoun(item.type) : null, row.due_date, today),
        meta: item?.title ? `From “${item.title}”` : '',
        toast: suggestionAddedToast(row.due_date, row.due_time, today),
      };
    });
}

/**
 * Runs the jobs one after another. A job that fails gives `undefined` and the next still runs.
 * For changes that each read a shared set and write it back (the alert buttons iOS holds for the
 * app): started together, each would write the set with only its own change in it.
 */
export async function inTurn<T>(jobs: readonly (() => Promise<T>)[]): Promise<(T | undefined)[]> {
  const done: (T | undefined)[] = [];
  for (const job of jobs) {
    try {
      done.push(await job());
    } catch {
      done.push(undefined);
    }
  }
  return done;
}
