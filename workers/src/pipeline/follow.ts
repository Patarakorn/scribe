// Reminders follow the save they came from (M13). A reminder added from a save is given the
// save's Areas, and nothing records that they were inherited; so when the worker moves the save,
// a reminder whose Areas are still exactly the ones the save had takes the new ones, and one the
// person filed elsewhere stays (remindersThatFollow). When the person moves a save, the capture
// function does the same (supabase/functions/capture/moved.ts).
import { remindersThatFollow } from '@scribe/shared/moved';

import type { PipelineDeps } from './types';

type Job = { item_id: string; user_id: string };

/** `was` and `now` are the save's Areas before and after the move. Returns how many reminders moved. */
export async function followReminders(job: Job, deps: PipelineDeps, was: readonly string[], now: readonly string[]): Promise<number> {
  if (was.length === 0 || now.length === 0) return 0;
  const reminders = await deps.db.select<{ id: string; status: string }>('reminders', { user_id: job.user_id, source_item_id: job.item_id, deleted_at: null }, { columns: 'id,status' });
  // A suggestion has no Areas yet: it takes the save's when it is added.
  const added = reminders.filter((reminder) => reminder.status !== 'suggested').map((reminder) => reminder.id);
  if (added.length === 0) return 0;
  const links = await deps.db.select<{ reminder_id: string; area_id: string }>('reminder_areas', { user_id: job.user_id, reminder_id: added }, { columns: 'reminder_id,area_id' });
  const follow = remindersThatFollow({ was, now, reminders: added.map((id) => ({ id, area_ids: links.filter((link) => link.reminder_id === id).map((link) => link.area_id) })) });
  if (follow.length === 0) return 0;
  // The new Areas first, the old ones after: a reminder is never left with none.
  await deps.db.insert('reminder_areas', follow.flatMap((reminder_id) => now.map((area_id) => ({ reminder_id, area_id, user_id: job.user_id }))), { onConflict: 'reminder_id,area_id' });
  const left = was.filter((areaId) => !now.includes(areaId));
  if (left.length > 0) await deps.db.remove('reminder_areas', { user_id: job.user_id, reminder_id: follow, area_id: left });
  return follow.length;
}
