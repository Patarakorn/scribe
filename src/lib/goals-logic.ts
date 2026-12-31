// Goals and facts on Profile (PRD 6.11, 11): what a goal lists, how it counts, and how the two
// lists change before the server has answered. Pure: the screens and the cache call these.
import { FACT_MAX } from '@scribe/shared/memory';
import type { ReminderRow } from '@scribe/shared/reminders';

import type { ItemRow, Library } from '@/lib/library-logic';

/** A fact or a goal as Profile shows it. `sort` is a goal's place in the person's own order (`goals.sort`). */
export type MemoryLine = { id: string; emoji: string; text: string; sort?: number };

/** A goal's saves, newest first. A source that went into a guide is not listed (the guide is), nor is a save still being read. */
export function goalSaves(library: Library, goalId: string): ItemRow[] {
  const tagged = new Set((library.goalLinks ?? []).filter((link) => link.goal_id === goalId).map((link) => link.item_id));
  return library.items.filter((item) => tagged.has(item.id) && item.status === 'ready' && !item.hidden_in_areas).sort((a, b) => b.captured_at.localeCompare(a.captured_at));
}

/** A goal's reminders, open ones first. A suggestion nobody answered is not a reminder yet. */
export function goalReminders(reminders: readonly ReminderRow[], goalId: string): ReminderRow[] {
  const mine = reminders.filter((reminder) => reminder.goal_id === goalId && reminder.status !== 'suggested');
  return [...mine.filter((reminder) => reminder.status === 'open'), ...mine.filter((reminder) => reminder.status !== 'open')];
}

/** The number on the goal's row: everything it lists. */
export function goalCount(library: Library, reminders: readonly ReminderRow[], goalId: string): number {
  return goalSaves(library, goalId).length + goalReminders(reminders, goalId).length;
}

export const goalSubline = (saves: number, reminders: number) => `${saves} ${saves === 1 ? 'save' : 'saves'} · ${reminders} ${reminders === 1 ? 'reminder' : 'reminders'}`;

// ---------------------------------------------------------------- the lines on Profile

/** One line, no longer than a fact may be. */
export const cleanLine = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, FACT_MAX).trim();

/** A new line goes at the end, with a plain emoji until Scribe has picked one. */
export function addLine(lines: readonly MemoryLine[], line: { id: string; text: string }, emoji: string): MemoryLine[] {
  return lines.some((entry) => entry.id === line.id) ? [...lines] : [...lines, { id: line.id, emoji, text: line.text }];
}

export function putLine(lines: readonly MemoryLine[], line: MemoryLine): MemoryLine[] {
  return lines.some((entry) => entry.id === line.id) ? lines.map((entry) => (entry.id === line.id ? line : entry)) : [...lines, line];
}

export function editLine(lines: readonly MemoryLine[], id: string, text: string): MemoryLine[] {
  return lines.map((entry) => (entry.id === id ? { ...entry, text } : entry));
}

/** Takes a line out, and hands back how to put it where it was. */
export function removeLine(lines: readonly MemoryLine[], id: string): { lines: MemoryLine[]; undo: (now: readonly MemoryLine[]) => MemoryLine[] } {
  const at = lines.findIndex((entry) => entry.id === id);
  if (at < 0) return { lines: [...lines], undo: (now) => [...now] };
  const gone = lines[at];
  return {
    lines: lines.filter((entry) => entry.id !== id),
    undo: (now) => (now.some((entry) => entry.id === id) ? [...now] : [...now.slice(0, at), gone, ...now.slice(at)]),
  };
}

// ---------------------------------------------------------------- the order of the goals (M12)

/** Moves one line to a place in the list and numbers the list from 0 again. The place is kept inside the list. */
export function moveLine(lines: readonly MemoryLine[], id: string, toIndex: number): MemoryLine[] {
  const from = lines.findIndex((entry) => entry.id === id);
  const to = Math.max(0, Math.min(lines.length - 1, Math.round(toIndex)));
  if (from < 0 || from === to) return [...lines];
  const next = lines.filter((entry) => entry.id !== id);
  next.splice(to, 0, lines[from]);
  return next.map((entry, sort) => ({ ...entry, sort }));
}

/** The rows to write after a move: only the lines whose number is not the one stored. */
export function sortWrites(before: readonly MemoryLine[], after: readonly MemoryLine[]): { id: string; sort: number }[] {
  const stored = new Map(before.map((entry) => [entry.id, entry.sort]));
  return after.flatMap((entry) => (entry.sort !== undefined && stored.get(entry.id) !== entry.sort ? [{ id: entry.id, sort: entry.sort }] : []));
}

/** Where a row dragged `dy` points lands: half a row or more counts as the next place. */
export function dragTarget(index: number, dy: number, rowHeight: number, count: number): number {
  'worklet';
  return Math.max(0, Math.min(count - 1, index + Math.round(dy / rowHeight)));
}

export function setLineEmoji(lines: readonly MemoryLine[], id: string, emoji: string): MemoryLine[] {
  return lines.map((entry) => (entry.id === id ? { ...entry, emoji } : entry));
}
