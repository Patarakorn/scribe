// Choosing several saves in an Area (M17): which can be picked, what Move does to each save's
// Areas, when Combine is offered, and what the toast says. The calls that store it are in select.ts.
import { MAX_COMBINE_ITEMS } from '@scribe/shared/capture';

import { itemAreaIds, type Library, type SaveRow } from '@/lib/library-logic';

/** As many as the server combines into one save in one go. */
export const MAX_SELECTED_COMBINE = MAX_COMBINE_ITEMS;

/** Picks a save, or lets it go. The order they were picked in is kept. */
export function toggleSelected(selected: readonly string[], id: string): string[] {
  return selected.includes(id) ? selected.filter((entry) => entry !== id) : [...selected, id];
}

/**
 * A save the server has can be picked. One still on this phone has no row to move yet, and one
 * being recorded belongs to the recorder until it stops.
 */
export function selectable(row: SaveRow): boolean {
  return row.kind !== 'queued' && row.kind !== 'recording';
}

export type MoveStep = { itemId: string; before: string[]; after: string[] };

/** Out of `from` and into `to`, keeping every other Area each save is in. Saves that would not change are left out. */
export function movePlan(library: Library, itemIds: readonly string[], from: string, to: string): MoveStep[] {
  if (from === to) return [];
  return itemIds.flatMap((itemId) => {
    const before = [...itemAreaIds(library, itemId)].sort();
    const after = [...new Set([...before.filter((id) => id !== from), to])].sort();
    const same = before.length === after.length && before.every((id, index) => id === after[index]);
    return same ? [] : [{ itemId, before, after }];
  });
}

/** What Undo does: every save back where it was. */
export function undoMovePlan(plan: readonly MoveStep[]): MoveStep[] {
  return plan.map((step) => ({ itemId: step.itemId, before: step.after, after: step.before }));
}

/** A save made of others, as the server counts one: it lists saves it combined. It is never combined again. */
function isCombined(library: Library, id: string): boolean {
  return (library.relations ?? []).some((row) => row.kind === 'combined' && row.status === 'accepted' && row.parent_item_id === id);
}

/** Why Combine cannot be done with these saves, in the words the person is shown, or null when it can. */
export function combineBlock(library: Library, itemIds: readonly string[]): string | null {
  if (itemIds.length < 2) return 'Pick two or more to combine';
  if (itemIds.length > MAX_SELECTED_COMBINE) return `Up to ${MAX_SELECTED_COMBINE} at a time`;
  if (itemIds.some((id) => isCombined(library, id))) return 'A combined save can’t be combined again';
  const items = itemIds.map((id) => library.items.find((item) => item.id === id));
  if (items.some((item) => !item || item.status !== 'ready')) return 'Wait until Scribe has read them';
  return null;
}

export type BulkDone =
  | { kind: 'move'; count: number; areaName: string }
  | { kind: 'new'; count: number; areaName: string }
  | { kind: 'combine'; count: number }
  | { kind: 'delete'; count: number };

const saves = (count: number) => `${count} ${count === 1 ? 'save' : 'saves'}`;

/** The one line the toast says for the lot. */
export function bulkToast(done: BulkDone): string {
  switch (done.kind) {
    case 'move':
      return `Moved ${saves(done.count)} to ${done.areaName}`;
    case 'new':
      return `Made ${done.areaName} with ${saves(done.count)}`;
    case 'combine':
      return `Combining ${saves(done.count)}`;
    case 'delete':
      return `Deleted ${saves(done.count)}`;
  }
}
