// The calls behind the selection bar in an Area (M17). Each does the lot and hands back one Undo
// for all of it, so the toast can offer one. What they decide is in select-logic.ts.
import type { CombineResponse } from '@scribe/shared/capture';
import * as Crypto from 'expo-crypto';

import { callCapture } from '@/lib/capture-api';
import { deleteArea, fileItem, readLibrary, refetchLibrary } from '@/lib/library';
import { undoCombine } from '@/lib/relations';
import { deleteSave } from '@/lib/save';
import { movePlan, undoMovePlan, type MoveStep } from '@/lib/select-logic';

export type Done = { ok: boolean; undo: () => Promise<boolean> };

const failed: Done = { ok: false, undo: async () => false };

async function apply(userId: string, plan: readonly MoveStep[]): Promise<boolean> {
  const results = await Promise.all(plan.map((step) => fileItem(userId, step.itemId, step.after, 'user')));
  return results.every(Boolean);
}

/** Out of this Area and into another, keeping every other Area each save is in. */
export async function moveSaves(userId: string, itemIds: readonly string[], from: string, to: string): Promise<Done> {
  const plan = movePlan(readLibrary(userId), itemIds, from, to);
  const ok = await apply(userId, plan);
  if (!ok) {
    // Some went and some did not: the ones that went are put back, so nothing is half moved.
    await apply(userId, undoMovePlan(plan));
    return failed;
  }
  return { ok, undo: () => apply(userId, undoMovePlan(plan)) };
}

/**
 * Into an Area just made (or one of that name that was there). Undo puts the saves back and, when
 * the Area was made for them, takes it away again.
 */
export async function moveIntoNewArea(userId: string, itemIds: readonly string[], from: string, to: string, existed: boolean): Promise<Done> {
  const moved = await moveSaves(userId, itemIds, from, to);
  if (!moved.ok) {
    if (!existed) await deleteArea(userId, to);
    return failed;
  }
  return {
    ok: true,
    undo: async () => {
      const back = await moved.undo();
      if (back && !existed) return deleteArea(userId, to);
      return back;
    },
  };
}

/** Each save goes, as a swipe would take it; Undo brings every one back. */
export async function deleteSaves(userId: string, itemIds: readonly string[]): Promise<Done> {
  const results = await Promise.all(itemIds.map((id) => deleteSave(userId, id)));
  const undoAll = async () => (await Promise.all(results.filter((result) => result.ok).map((result) => result.undo()))).every(Boolean);
  if (!results.every((result) => result.ok)) {
    await undoAll();
    return failed;
  }
  return { ok: true, undo: undoAll };
}

/** One new save made of these, as photos saved together are (M13). Undo makes them saves of their own again. */
export async function combineSaves(userId: string, itemIds: readonly string[]): Promise<Done & { guideId?: string }> {
  const guideId = Crypto.randomUUID();
  const sent = await callCapture<CombineResponse>({ action: 'combine', id: guideId, item_ids: [...itemIds] });
  await refetchLibrary(userId);
  if (!sent.ok || !sent.data.guide_id) return failed;
  return { ok: true, guideId, undo: () => undoCombine(userId, guideId) };
}
