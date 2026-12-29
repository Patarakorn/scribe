import { buildRule, weekdayOf } from '@scribe/shared/reminders';
import { FollowAlongData } from '@scribe/shared/understand';

import { againTitle, toggleIngredient, type AgainOffer } from '@/lib/follow-logic';
import { saveKey } from '@/lib/library';
import { queryClient } from '@/lib/query';
import { createReminder, type Undoable } from '@/lib/reminders';
import type { SaveDetail } from '@/lib/save-logic';
import { supabase } from '@/lib/supabase';

// What a follow-along writes (PRD 7.3): the person's ticks on a recipe's ingredients, kept with
// the save, and the reminder to do it again. A change shows at once and goes back if it is refused.

const read = (itemId: string) => queryClient.getQueryData<SaveDetail | null>(saveKey(itemId)) ?? null;

const followIn = (detail: SaveDetail | null): FollowAlongData | null => {
  const parsed = FollowAlongData.safeParse(detail?.item.view_data);
  return parsed.success ? parsed.data : null;
};

/** Flips one tick in the save as it is held on the phone. False when the save, or that ingredient, is not there. */
function flip(itemId: string, index: number, text: string): boolean {
  const detail = read(itemId);
  const data = followIn(detail);
  // The row is found by its place and checked by its words: a rewrite may have changed the list meanwhile.
  if (!detail || !data || data.ingredients[index]?.text !== text) return false;
  queryClient.setQueryData<SaveDetail | null>(saveKey(itemId), { ...detail, item: { ...detail.item, view_data: toggleIngredient(data, index) } });
  return true;
}

/** Ticks are sent one after another, so a quick run of taps cannot land out of order. */
let sending: Promise<unknown> = Promise.resolve();

/**
 * A tick on an ingredient, or taking it back. It is the person's own, and it is kept with the
 * save (`view_data.ingredients[i].done`): the worker carries it across a rewrite, matched by text.
 */
export function tickIngredient(itemId: string, index: number): Promise<boolean> {
  const text = followIn(read(itemId))?.ingredients[index]?.text;
  if (text === undefined) return Promise.resolve(false);
  // A read that is on its way would put the old ticks back for a moment.
  void queryClient.cancelQueries({ queryKey: saveKey(itemId) });
  if (!flip(itemId, index, text)) return Promise.resolve(false);

  const send = async (): Promise<boolean> => {
    // Whatever is ticked by now goes: this write then also carries the taps made while it waited.
    const data = followIn(read(itemId));
    if (!data) return false;
    try {
      const sent = await supabase.from('items').update({ view_data: data }).eq('id', itemId);
      return !sent.error;
    } catch {
      return false;
    }
  };
  const result = sending.then(send).then((ok) => {
    if (!ok) {
      flip(itemId, index, text);
      void queryClient.invalidateQueries({ queryKey: saveKey(itemId) });
    }
    return ok;
  });
  sending = result;
  return result;
}

/**
 * "Add" on the last page: a reminder to do this again, named after the save and filed under the
 * save's Areas, as every reminder made from a save is. A workout's repeats every week on that day.
 */
export async function addAgainReminder(userId: string, item: { id: string; title: string | null }, areaIds: readonly string[], offer: AgainOffer): Promise<Undoable> {
  const result = await createReminder(userId, {
    title: againTitle(item.title),
    due_date: offer.due_date,
    due_time: offer.due_time,
    repeat_rule: offer.repeats === 'weekly' ? buildRule({ freq: 'weekly', weekdays: [weekdayOf(offer.due_date)] }) : null,
    flagged: false,
    area_ids: [...areaIds],
    source_item_id: item.id,
  });
  // The save lists its reminders too; that is how the card knows the offer was taken.
  void queryClient.invalidateQueries({ queryKey: saveKey(item.id) });
  const undo = async () => {
    const back = await result.undo();
    void queryClient.invalidateQueries({ queryKey: saveKey(item.id) });
    return back;
  };
  return { ok: result.ok, undo };
}
