// moved (M13): the person moved a save that was already filed, and its reminders follow it.
//
//   * A reminder added from the save was given the save's Areas when it was added. If it still
//     has exactly those, it takes the save's new ones. One the person filed elsewhere stays.
//   * A reminder that is still only suggested was suggested for the save as Scribe first filed
//     it. It is asked for again, now that the model is told where the person put the save, and
//     changed where it is, or dropped when nothing fits: a screenshot Scribe took for a
//     restaurant, moved to the person's app notes, loses its "book a table". When Scribe cannot
//     be asked, the suggestion is left as it is. A save that
//     has not been read yet keeps its suggestion here: the worker decides it when it reads the
//     save, knowing where the person put it.
//
// Everything here is read and written as the caller, so row-level security keeps it to their own
// saves and reminders. Nothing the person saved is logged.
import type { CaptureMoved, CaptureReminder } from '../_shared/shared/capture.ts';
import { localDate } from '../_shared/shared/dates.ts';
import { languageOf } from '../_shared/shared/language.ts';
import type { ItemType } from '../_shared/shared/items.ts';
import { remindersThatFollow } from '../_shared/shared/moved.ts';
import { draftToRow } from '../_shared/shared/reminder-draft.ts';
import { AREA_REF, areaRef, type Context, KNOWN_REMINDERS, reminderTitles, type Triage, unlessKnown } from './handler.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const list = (ids: readonly string[]) => `in.(${ids.join(',')})`;
/** How much of what the save says is shown again: its title and summary line carry most of it. */
const TEXT_CHARS = 3000;

export async function moved(context: Context, input: CaptureMoved, triage: Triage): Promise<Response> {
  const { user, userId, deps } = context;
  const id = input.id;
  const [found, filed, reminders] = await Promise.all([
    user.select(`items?select=id,type,status,title,dek,raw_text,context_note,original_width,original_height&id=eq.${id}&deleted_at=is.null`),
    user.select(`item_areas?select=area_id&item_id=eq.${id}`),
    user.select(`reminders?select=id,status,created_via&source_item_id=eq.${id}&deleted_at=is.null`),
  ]);
  const item = found.rows[0];
  if (!item) return json({ error: 'not found' }, 404);
  const now = filed.rows.map((row) => String(row.area_id));

  // ---- added reminders follow
  let followed = 0;
  const added = reminders.rows.filter((row) => row.status !== 'suggested').map((row) => String(row.id));
  if (added.length > 0 && input.was_area_ids.length > 0 && now.length > 0) {
    const links = await user.select(`reminder_areas?select=reminder_id,area_id&reminder_id=${list(added)}`);
    const follow = remindersThatFollow({
      was: input.was_area_ids,
      now,
      reminders: added.map((reminderId) => ({ id: reminderId, area_ids: links.rows.filter((row) => row.reminder_id === reminderId).map((row) => String(row.area_id)) })),
    });
    if (follow.length > 0) {
      const put = await user.insert('reminder_areas', follow.flatMap((reminder_id) => now.map((area_id) => ({ reminder_id, area_id, user_id: userId }))), { ignoreDuplicates: 'reminder_id,area_id' });
      // The new Areas first, the old ones only once those are in: a reminder is never left with none.
      const gone = put.ok ? await user.remove(`reminder_areas?reminder_id=${list(follow)}&area_id=${list(input.was_area_ids.filter((areaId) => !now.includes(areaId)))}`) : put;
      if (!gone.ok) console.error('could not move the reminders with the save', { item_id: id, status: gone.status });
      else followed = follow.length;
    }
  }

  // ---- a suggestion is made again
  const suggested = reminders.rows.filter((row) => row.status === 'suggested' && row.created_via === 'suggestion').map((row) => String(row.id));
  // A save that has not been written up yet has nothing to ask about. Its suggestion is left for
  // the read, which is told where the person put the save (personMoved in the worker).
  const written = item.status === 'ready' || item.status === 'embedding';
  if (suggested.length === 0 || !written || now.length === 0) return json({ id, followed, suggestion: suggested.length > 0 ? 'kept' : 'none', reminder: null });

  const [areasResult, profileResult, remindersResult] = await Promise.all([
    user.select(`areas?select=${AREA_REF}&deleted_at=is.null&order=sort.asc,created_at.asc`),
    user.select(`profiles?select=timezone,settings&id=eq.${userId}`),
    user.select(KNOWN_REMINDERS),
  ]);
  const profile = profileResult.rows[0] as { timezone?: string; settings?: { suggestions_on?: boolean; language?: unknown } } | undefined;
  if (profile?.settings?.suggestions_on === false) return json({ id, followed, suggestion: 'kept', reminder: null });
  const areas = areasResult.rows.map(areaRef);
  // The person's other reminders (M18): the suggestion made again is none of them. Its own, about to be changed, is left out.
  const known = remindersResult.ok ? reminderTitles(remindersResult.rows, id) : [];
  const zone = profile?.timezone ?? 'UTC';
  const text = [item.title, item.dek, typeof item.raw_text === 'string' ? item.raw_text.slice(0, TEXT_CHARS) : null].filter((part) => typeof part === 'string' && part.trim()).join('\n');
  const outcome = await triage(
    {
      id,
      type: item.type as ItemType,
      text: text || undefined,
      original: typeof item.original_width === 'number' && typeof item.original_height === 'number' ? { name: 'saved', mime: 'image/jpeg', bytes: 1, width: item.original_width, height: item.original_height } : undefined,
      note: typeof item.context_note === 'string' ? item.context_note : null,
      filed: areas.filter((area) => now.includes(area.id)),
    },
    { areas, goals: [], corrections: [], facts: [], today: localDate(deps.now(), zone), link: null, language: languageOf(profile?.settings), reminders: known },
  );
  // Scribe could not be asked: what was suggested stays, rather than vanish for no reason the person can see.
  if (!outcome.result) return json({ id, followed, suggestion: 'kept', reminder: null });

  const proposed = unlessKnown(outcome.result, known)?.reminder ?? null;
  if (!proposed) {
    // Nothing fits where the save is now. One the person added meanwhile is no longer `suggested`, and stays.
    const dropped = await user.remove(`reminders?id=${list(suggested)}&status=eq.suggested`);
    if (!dropped.ok) {
      console.error('could not drop the suggestion', { item_id: id, status: dropped.status });
      return json({ id, followed, suggestion: 'kept', reminder: null });
    }
    return json({ id, followed, suggestion: 'dropped', reminder: null });
  }
  // The suggestion is changed where it is, in one statement that asks for it to be a suggestion
  // still. So a second request, or Add pressed while the model answered, can never leave two: the
  // row is there once, and one the person has added is theirs and is not written over. The card
  // that shows it keeps the same reminder under the same id.
  const [keep, ...extra] = suggested;
  // Always a day and a time, and the repeat the save asks for (M18).
  const row = draftToRow(proposed, deps.now(), zone);
  const changed = await user.update(`reminders?id=eq.${keep}&status=eq.suggested&deleted_at=is.null`, row, true);
  if (!changed.ok) {
    console.error('could not suggest the reminder again', { item_id: id, status: changed.status });
    return json({ id, followed, suggestion: 'kept', reminder: null });
  }
  if (extra.length > 0) await user.remove(`reminders?id=${list(extra)}&status=eq.suggested`);
  // Added, dismissed or removed while Scribe was asked: there is no suggestion any more, and none is made beside it.
  if (changed.rows.length === 0) return json({ id, followed, suggestion: 'none', reminder: null });
  const reminder: CaptureReminder = { id: keep, ...row };
  return json({ id, followed, suggestion: 'replaced', reminder });
}
