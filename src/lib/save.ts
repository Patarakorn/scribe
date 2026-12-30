import type { EditResponse, RewriteResponse } from '@scribe/shared/capture';
import { editsFit, type TextEdits } from '@scribe/shared/edits';
import { dayBefore } from '@scribe/shared/reminder-labels';
import type { EventData } from '@scribe/shared/understand';
import { useQuery } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';

import { callCapture } from '@/lib/capture-api';
import { contextKept, headlineBack, withEdits, wordsBack, type ContextOutcome } from '@/lib/edit-logic';
import { changeLibrary, fileItem, onMoved, readLibrary, refetchLibrary, removeSaves, saveContext, saveKey } from '@/lib/library';
import { itemAreaIds, putItem, removeItems, setItemAreas } from '@/lib/library-logic';
import type { MapPlace } from '@/lib/map-logic';
import { deleteAudioFiles } from '@/lib/profile';
import type { Clip } from '@/lib/replay-logic';
import type { TranscriptNote } from '@/lib/transcript-logic';
import { queryClient } from '@/lib/query';
import { inheritAreas } from '@/lib/reminder-areas';
import {
  addActionable,
  editActionable,
  moveActionable,
  placeReminder,
  reminderFor,
  removeActionable,
  toggleActionable,
  type Actionable,
  type SaveDetail,
  type SaveItem,
  type SaveReminder,
  type SaveView,
  retranscribeOutcome,
  withPages,
} from '@/lib/save-logic';
import { supabase } from '@/lib/supabase';

// One opened save (PRD 6.5 to 6.8): what its screen reads, and every change the person can make on it.
// A change shows at once and goes back if the server refuses it.

const SAVE_COLUMNS =
  'id,type,status,title,title_edited,text_edited,dek,view,view_data,article,context_note,rewriting,source_line,source_url,source_platform,source_author,duration_seconds,original_path,original_name,original_mime,thumb_path,raw_text,captured_at,calendar_added_at,audio_delete_after,audio_deleted_at,recovered_seconds';
const ACTIONABLE_COLUMNS = 'id,ord,text,detail,url,reminder_title,done,user_edited,reminder_id';
const REMINDER_COLUMNS = 'id,title,due_date,due_time,status,created_via';
const PLACE_COLUMNS = 'id,ord,name,neighborhood,address,note,lat,lng,geocode_status,t_seconds,merge_id,user_edited';

type SegmentRow = { ord: number; t_start_seconds: number | null; t_end_seconds: number | null; overlap_seconds: number | null; audio_path: string | null };

/** A recording's audio, segment by segment, and the notes typed while it was made. */
async function fetchRecording(itemId: string): Promise<{ segments: Clip[]; notes: TranscriptNote[] }> {
  const [segments, notes] = await Promise.all([
    supabase.from('recording_segments').select('ord,t_start_seconds,t_end_seconds,overlap_seconds,audio_path').eq('item_id', itemId).order('ord'),
    supabase.from('recording_notes').select('id,t_seconds,text').eq('item_id', itemId).order('t_seconds'),
  ]);
  if (segments.error) throw segments.error;
  if (notes.error) throw notes.error;
  return {
    segments: (segments.data as SegmentRow[]).map((row) => ({ ord: row.ord, t_start: Number(row.t_start_seconds ?? 0), t_end: Number(row.t_end_seconds ?? 0), overlap: Number(row.overlap_seconds ?? 0), path: row.audio_path })),
    notes: (notes.data as TranscriptNote[]).map((note) => ({ id: note.id, t_seconds: Number(note.t_seconds), text: note.text })),
  };
}

/** Null when the save is gone (deleted here or on another phone). */
async function fetchSave(itemId: string): Promise<SaveDetail | null> {
  const [item, actionables, reminders, places] = await Promise.all([
    supabase.from('items').select(SAVE_COLUMNS).eq('id', itemId).is('deleted_at', null).maybeSingle(),
    supabase.from('actionables').select(ACTIONABLE_COLUMNS).eq('item_id', itemId).order('ord'),
    supabase.from('reminders').select(REMINDER_COLUMNS).eq('source_item_id', itemId).is('deleted_at', null),
    // A place the person took off the map is not part of the save's map or its count (M11).
    supabase.from('places').select(PLACE_COLUMNS).eq('item_id', itemId).is('removed_at', null).order('ord'),
  ]);
  if (item.error) throw item.error;
  if (actionables.error) throw actionables.error;
  if (reminders.error) throw reminders.error;
  if (places.error) throw places.error;
  if (!item.data) return null;
  const read = item.data as unknown as SaveItem;
  const recording = read.type === 'recording' ? await fetchRecording(itemId) : { segments: [], notes: [] };
  return { item: read, actionables: actionables.data as Actionable[], reminders: reminders.data as SaveReminder[], places: places.data as MapPlace[], ...recording };
}

export function useSave(itemId: string | undefined) {
  return useQuery({ queryKey: saveKey(itemId), enabled: Boolean(itemId), queryFn: () => fetchSave(itemId as string) });
}

const read = (itemId: string) => queryClient.getQueryData<SaveDetail | null>(saveKey(itemId)) ?? null;

/** Changes the opened save as it is held on the phone. Returns what it was, for putting back. */
function change(itemId: string, next: (detail: SaveDetail) => SaveDetail): SaveDetail | null {
  const before = read(itemId);
  if (before) queryClient.setQueryData<SaveDetail | null>(saveKey(itemId), next(before));
  return before;
}

type Answer = { error: unknown };
const fine = (...answers: Answer[]) => answers.every((answer) => !answer.error);

/**
 * Shows a change, sends it, and puts the old value back if it was refused. `back` puts back only
 * what this change touched, for a write that runs beside another one: the whole save as it was
 * would take the other write's result off the screen with it.
 */
async function attempt(itemId: string, next: (detail: SaveDetail) => SaveDetail, send: () => PromiseLike<boolean>, back?: (now: SaveDetail, before: SaveDetail) => SaveDetail): Promise<boolean> {
  const before = change(itemId, next);
  if (!before) return false;
  let ok = false;
  try {
    ok = await send();
  } catch {
    ok = false;
  }
  if (!ok) {
    if (back) change(itemId, (now) => back(now, before));
    else queryClient.setQueryData(saveKey(itemId), before);
  }
  return ok;
}

const withList = (list: (rows: Actionable[]) => Actionable[]) => (detail: SaveDetail): SaveDetail => ({ ...detail, actionables: list(detail.actionables) });
const withItem = (patch: Partial<SaveItem>) => (detail: SaveDetail): SaveDetail => ({ ...detail, item: { ...detail.item, ...patch } });

// ---------------------------------------------------------------- actionables

export function tickActionable(itemId: string, id: string): Promise<boolean> {
  const done = !read(itemId)?.actionables.find((row) => row.id === id)?.done;
  return attempt(
    itemId,
    withList((rows) => toggleActionable(rows, id)),
    async () => fine(await supabase.from('actionables').update({ done }).eq('id', id)),
  );
}

export function renameActionable(itemId: string, id: string, text: string): Promise<boolean> {
  const clean = text.replace(/\s+/g, ' ').trim();
  const current = read(itemId)?.actionables.find((row) => row.id === id);
  if (!clean || !current || current.text === clean) return Promise.resolve(true);
  return attempt(
    itemId,
    withList((rows) => editActionable(rows, id, clean) as Actionable[]),
    async () => fine(await supabase.from('actionables').update({ text: clean, user_edited: true }).eq('id', id)),
  );
}

export function addActionableRow(itemId: string, text: string): Promise<boolean> {
  const id = Crypto.randomUUID();
  const added = (rows: Actionable[]) => addActionable(rows, id, text) as Actionable[];
  const row = added(read(itemId)?.actionables ?? []).find((entry) => entry.id === id);
  if (!row) return Promise.resolve(false);
  return attempt(itemId, withList(added), async () =>
    fine(await supabase.from('actionables').insert({ id, item_id: itemId, ord: row.ord, text: row.text, user_edited: true })),
  );
}

/** Takes an item off the list. `undo` puts the same item back where it was. */
export async function removeActionableRow(itemId: string, id: string): Promise<{ ok: boolean; undo: () => Promise<boolean> }> {
  const row = read(itemId)?.actionables.find((entry) => entry.id === id);
  const ok = await attempt(
    itemId,
    withList((rows) => removeActionable(rows, id)),
    async () => fine(await supabase.from('actionables').delete().eq('id', id)),
  );
  const undo = async () => {
    if (!row) return false;
    return attempt(
      itemId,
      withList((rows) => (rows.some((entry) => entry.id === id) ? rows : [...rows, row])),
      // The words stay the person's own, so a later rewrite does not replace the list.
      async () => fine(await supabase.from('actionables').insert({ ...row, item_id: itemId, user_edited: true })),
    );
  };
  return { ok, undo };
}

export function moveActionableRow(itemId: string, id: string, toIndex: number): Promise<boolean> {
  const before = read(itemId)?.actionables ?? [];
  const after = moveActionable(before, id, toIndex);
  const was = new Map(before.map((row) => [row.id, row.ord]));
  const moved = after.filter((row) => was.get(row.id) !== row.ord);
  if (moved.length === 0) return Promise.resolve(true);
  return attempt(
    itemId,
    withList(() => after),
    async () => fine(...(await Promise.all(moved.map((row) => supabase.from('actionables').update({ ord: row.ord }).eq('id', row.id))))),
  );
}

// ---------------------------------------------------------------- headline, context, view

/** A headline the person wrote is kept through later rewrites (`title_edited`). */
export async function saveHeadline(userId: string, itemId: string, title: string): Promise<boolean> {
  const clean = title.replace(/\s+/g, ' ').trim();
  const current = read(itemId)?.item.title;
  if (!clean || clean === current) return true;
  const library = changeLibrary(userId, (now) => {
    const row = now.items.find((item) => item.id === itemId);
    return row ? putItem(now, { ...row, title: clean }) : now;
  });
  // Done may send the words beside this (saveEdits): a refused headline goes back alone.
  const ok = await attempt(
    itemId,
    withItem({ title: clean, title_edited: true }),
    async () => fine(await supabase.from('items').update({ title: clean, title_edited: true }).eq('id', itemId)),
    headlineBack,
  );
  if (!ok) {
    const row = library.items.find((item) => item.id === itemId);
    if (row) changeLibrary(userId, (now) => putItem(now, row));
  }
  return ok;
}

/**
 * Saves a changed context note and has the article written again around it. The save shows
 * "Rewriting…" until the new article lands, which the live feed reports. The note goes the one way
 * every note does (`saveContext`); what is added here is the opened save showing it at once.
 * A save that is already being written again takes no note: nothing is sent, or the server says
 * so, and the answer is `busy`, never a note shown as saved.
 */
export async function rewriteContext(itemId: string, note: string): Promise<ContextOutcome> {
  const clean = note.trim();
  // The screen does not offer the change then (`canStartRewrite`); this is for a tap that got in first.
  if (read(itemId)?.item.rewriting) return 'busy';
  let outcome: ContextOutcome = 'failed';
  await attempt(itemId, withItem({ context_note: clean || null, rewriting: true }), async () => {
    outcome = await saveContext(itemId, clean);
    // A save that is still being read takes the note with it; nothing is written twice.
    if (outcome === 'saved') change(itemId, withItem({ rewriting: false }));
    return contextKept(outcome);
  });
  // Being written again, which this phone had not heard yet: read the save, so the screen shows that and the note it has.
  if ((outcome as ContextOutcome) === 'busy') void queryClient.invalidateQueries({ queryKey: saveKey(itemId) });
  return outcome;
}

/**
 * Edit mode's Done (M12): the words the person changed are stored and chunked again, so Ask
 * finds them. The server applies the edit with the same code that shows it here at once. A
 * changed summary line or article is the person's from then on, through later rewrites.
 * Each part carries the words it was typed over; if the save holds other words there by now,
 * here or on the server, nothing is stored, and the save is read again so the screen shows why.
 */
export async function saveEdits(userId: string, itemId: string, edits: TextEdits): Promise<boolean> {
  const before = read(itemId);
  if (!before) return false;
  if (!editsFit({ dek: before.item.dek, article: before.item.article, raw_text: before.item.raw_text }, edits)) return false;
  const after = withEdits(before, edits);
  if (after === before) return true;
  // The summary line is also under the save's title in its Areas.
  const dek = after.item.dek !== before.item.dek;
  const row = dek ? readLibrary(userId).items.find((item) => item.id === itemId) : undefined;
  if (row) changeLibrary(userId, (now) => putItem(now, { ...row, dek: after.item.dek }));
  let changed = false;
  // Done may send the headline beside this (saveHeadline): refused words go back alone.
  const ok = await attempt(
    itemId,
    (detail) => withEdits(detail, edits),
    async () => {
      const sent = await callCapture<EditResponse>({ action: 'edit', id: itemId, edits });
      changed = !sent.ok && sent.status === 409;
      return sent.ok;
    },
    wordsBack,
  );
  if (!ok && row) changeLibrary(userId, (now) => putItem(now, row));
  // Refused because the save is not what this phone thought it was: read it again.
  if (changed) void queryClient.invalidateQueries({ queryKey: saveKey(itemId) });
  return ok;
}

/**
 * "Rewrite from the original" (M12): the person's edits to the summary line and the article go, and
 * Scribe writes them again. The edit mark is the worker's to take off, when the new article is
 * stored: if the rewrite fails, the save and the offer to try again are as they were.
 */
export async function rewriteFromOriginal(itemId: string): Promise<boolean> {
  return attempt(itemId, withItem({ rewriting: true }), async () => (await callCapture<RewriteResponse>({ action: 'rewrite_original', id: itemId })).ok);
}

/**
 * "Transcribe again" (PRD 8.4): the kept audio is heard once more and the transcript rewritten.
 * The save stays readable; `rewriting` is on until the new text lands.
 */
export async function transcribeAgain(itemId: string): Promise<'started' | 'busy' | 'failed'> {
  const answered: { outcome: 'started' | 'busy' | 'failed' } = { outcome: 'failed' };
  await attempt(itemId, withItem({ rewriting: true }), async () => {
    answered.outcome = retranscribeOutcome(await callCapture<{ id: string; status: string }>({ action: 'retranscribe', id: itemId }));
    return answered.outcome === 'started';
  });
  // Being written for another reason (something was added): the save is read again, so it shows that.
  if (answered.outcome === 'busy') void queryClient.invalidateQueries({ queryKey: saveKey(itemId) });
  return answered.outcome;
}

/**
 * "Delete audio": this recording's audio goes now and its transcript stays. The day to go is set
 * to this moment, which is what makes the audio gone everywhere it is read.
 */
export async function deleteAudio(userId: string, itemId: string): Promise<boolean> {
  const now = new Date().toISOString();
  const ok = await attempt(itemId, withItem({ audio_delete_after: now }), async () => fine(await supabase.from('items').update({ audio_delete_after: now }).eq('id', itemId).eq('type', 'recording')));
  if (ok) void deleteAudioFiles(userId, itemId).catch(() => undefined);
  return ok;
}

/** "Show as…": the view the save opens in from now on, remembered as a correction of Scribe's choice. */
export async function setSaveView(itemId: string, view: SaveView): Promise<boolean> {
  const before = read(itemId)?.item.view ?? null;
  if (before === view) return true;
  const ok = await attempt(itemId, withItem({ view }), async () => fine(await supabase.from('items').update({ view }).eq('id', itemId)));
  // Kept before the answer goes back: the screen may ask next whether this change is a habit worth remembering.
  if (ok) await supabase.from('corrections').insert({ item_id: itemId, kind: 'view', before: { view: before }, after: { view } });
  return ok;
}

// ---------------------------------------------------------------- Areas

/** Files the save under exactly these Areas and remembers the move (PRD 7.2). */
export async function setSaveAreas(userId: string, itemId: string, areaIds: readonly string[]): Promise<boolean> {
  const library = readLibrary(userId);
  const before = itemAreaIds(library, itemId);
  const ok = await fileItem(userId, itemId, areaIds, 'user');
  if (!ok) return false;
  const names = (ids: readonly string[]) => ids.map((id) => library.areas.find((area) => area.id === id)?.name).filter((name): name is string => Boolean(name));
  await supabase.from('corrections').insert({ item_id: itemId, kind: 'area', before: { areas: names(before) }, after: { areas: names(areaIds) } });
  return true;
}

// A moved save's suggested reminder is made again or dropped by the server (M13). A page that has the
// save open reads it again, so it never offers a suggestion that is no longer there.
onMoved((moved) => {
  if (moved.suggestion === 'replaced' || moved.suggestion === 'dropped') void queryClient.invalidateQueries({ queryKey: saveKey(moved.id) });
});

// ---------------------------------------------------------------- delete

/**
 * Deletes a save. `undo` brings it back with its Areas and its suggested reminder.
 *
 * A save made of others takes them with it (M14): the pages of a combined save, and what was
 * added to a recording. They are in no list by themselves, so left behind they could never be
 * found or deleted. `undo` brings every one of them back, and the rows that list them as pages
 * were never touched. If what the save is made of cannot be read, nothing is deleted.
 */
export async function deleteSave(userId: string, itemId: string): Promise<{ ok: boolean; undo: () => Promise<boolean> }> {
  const before = readLibrary(userId);
  const pages = await supabase.from('item_relations').select('child_item_id').eq('parent_item_id', itemId).eq('kind', 'combined').eq('status', 'accepted').eq('in_guide', true);
  if (pages.error) return { ok: false, undo: async () => false };
  const ids = withPages(itemId, pages.data as { child_item_id: string }[]);
  // The phone's own clock, as `removeSaves` uses: Undo brings back the suggestions this delete removed, and no older one.
  const since = new Date().toISOString();
  const ok = await removeSaves(userId, ids);
  const undo = async () => {
    changeLibrary(userId, (now) =>
      ids.reduce((library, id) => {
        const row = before.items.find((item) => item.id === id);
        return row ? setItemAreas(putItem(library, row), id, itemAreaIds(before, id)) : library;
      }, now),
    );
    const [item] = await Promise.all([
      supabase.from('items').update({ deleted_at: null }).in('id', ids),
      supabase.from('reminders').update({ deleted_at: null }).in('source_item_id', ids).eq('status', 'suggested').gte('deleted_at', since),
    ]);
    if (item.error) {
      changeLibrary(userId, (now) => removeItems(now, ids));
      return false;
    }
    void refetchLibrary(userId);
    return true;
  };
  return { ok, undo };
}

// ---------------------------------------------------------------- reminders

const withReminders = (list: (rows: SaveReminder[]) => SaveReminder[]) => (detail: SaveDetail): SaveDetail => ({ ...detail, reminders: list(detail.reminders) });

/**
 * "Remind me" on one item: a reminder at the time Scribe suggested for the save, in the item's own
 * words. Tapping a set pill takes the reminder away again. It shows in Reminders, under the save's Areas.
 */
export async function toggleActionableReminder(itemId: string, actionableId: string): Promise<{ ok: boolean; set: boolean }> {
  const detail = read(itemId);
  const row = detail?.actionables.find((entry) => entry.id === actionableId);
  if (!detail || !row) return { ok: false, set: false };

  if (row.reminder_id) {
    const reminderId = row.reminder_id;
    const ok = await attempt(
      itemId,
      (now) => withReminders((rows) => rows.filter((entry) => entry.id !== reminderId))(withList((rows) => rows.map((entry) => (entry.id === actionableId ? { ...entry, reminder_id: null } : entry)))(now)),
      async () =>
        fine(
          await supabase.from('actionables').update({ reminder_id: null }).eq('id', actionableId),
          await supabase.from('reminders').update({ deleted_at: new Date().toISOString() }).eq('id', reminderId),
        ),
    );
    return { ok, set: false };
  }

  const time = reminderFor(detail, actionableId);
  if (!time) return { ok: false, set: false };
  const reminder: SaveReminder = { id: Crypto.randomUUID(), title: time.title, due_date: time.due_date, due_time: time.due_time, status: 'open', created_via: 'actionable' };
  const ok = await attempt(
    itemId,
    (now) => withReminders((rows) => [...rows, reminder])(withList((rows) => rows.map((entry) => (entry.id === actionableId ? { ...entry, reminder_id: reminder.id } : entry)))(now)),
    async () => {
      const made = await supabase.from('reminders').insert({ ...reminder, source_item_id: itemId });
      if (made.error) return false;
      void inheritAreas(reminder.id);
      return fine(await supabase.from('actionables').update({ reminder_id: reminder.id }).eq('id', actionableId));
    },
  );
  return { ok, set: true };
}

/** "Remind me" on a place's card: sets a reminder to go there, or takes it away again. `label` is the time it was set for. */
export async function togglePlaceReminder(itemId: string, placeName: string, today: string): Promise<{ ok: boolean; set: boolean; label: string }> {
  const detail = read(itemId);
  if (!detail) return { ok: false, set: false, label: '' };
  const state = placeReminder(detail, placeName, today);
  if (state.set && state.reminderId) {
    const reminderId = state.reminderId;
    const ok = await attempt(
      itemId,
      withReminders((rows) => rows.filter((entry) => entry.id !== reminderId)),
      async () => fine(await supabase.from('reminders').update({ deleted_at: new Date().toISOString() }).eq('id', reminderId)),
    );
    return { ok, set: false, label: '' };
  }
  const reminder: SaveReminder = { id: Crypto.randomUUID(), title: state.title, due_date: state.due_date, due_time: state.due_time, status: 'open', created_via: 'manual' };
  const ok = await attempt(itemId, withReminders((rows) => [...rows, reminder]), async () => {
    const made = await supabase.from('reminders').insert({ ...reminder, source_item_id: itemId });
    if (!made.error) void inheritAreas(reminder.id);
    return !made.error;
  });
  const after = read(itemId);
  return { ok, set: true, label: after ? placeReminder(after, placeName, today).label : '' };
}

/** The full-width button: Scribe's suggestion becomes a real reminder, or goes back to being a suggestion. */
export function setSuggestion(itemId: string, reminderId: string, set: boolean): Promise<boolean> {
  const status = set ? 'open' : 'suggested';
  return attempt(
    itemId,
    withReminders((rows) => rows.map((entry) => (entry.id === reminderId ? { ...entry, status } : entry))),
    async () => {
      const sent = await supabase.from('reminders').update({ status }).eq('id', reminderId);
      if (!sent.error && set) void inheritAreas(reminderId);
      return !sent.error;
    },
  );
}

/** The event card's "Remind me": the day before, at 6 PM. `undo` puts things back as they were. */
export async function setEventReminder(itemId: string, event: EventData): Promise<{ ok: boolean; undo: () => Promise<boolean> }> {
  const never = { ok: false, undo: async () => false };
  const detail = read(itemId);
  const time = dayBefore(event.starts_at, event.timezone);
  if (!detail || !time) return never;
  const existing = detail.reminders.find((entry) => entry.created_via === 'suggestion');

  if (existing) {
    const next = { ...time, status: 'open' };
    const ok = await attempt(
      itemId,
      withReminders((rows) => rows.map((entry) => (entry.id === existing.id ? { ...entry, ...next } : entry))),
      async () => {
        const sent = await supabase.from('reminders').update(next).eq('id', existing.id);
        if (!sent.error) void inheritAreas(existing.id);
        return !sent.error;
      },
    );
    const back = { due_date: existing.due_date, due_time: existing.due_time, status: existing.status };
    const undo = () =>
      attempt(
        itemId,
        withReminders((rows) => rows.map((entry) => (entry.id === existing.id ? { ...entry, ...back } : entry))),
        async () => fine(await supabase.from('reminders').update(back).eq('id', existing.id)),
      );
    return { ok, undo };
  }

  const reminder: SaveReminder = { id: Crypto.randomUUID(), title: event.title, ...time, status: 'open', created_via: 'suggestion' };
  const ok = await attempt(itemId, withReminders((rows) => [...rows, reminder]), async () => {
    const made = await supabase.from('reminders').insert({ ...reminder, source_item_id: itemId });
    if (!made.error) void inheritAreas(reminder.id);
    return !made.error;
  });
  const undo = () =>
    attempt(
      itemId,
      withReminders((rows) => rows.filter((entry) => entry.id !== reminder.id)),
      async () => fine(await supabase.from('reminders').update({ deleted_at: new Date().toISOString() }).eq('id', reminder.id)),
    );
  return { ok, undo };
}

// ---------------------------------------------------------------- event card

/** Remembers that the event went into Calendar. With write-only access the phone cannot be asked. */
export function markCalendarAdded(itemId: string): Promise<boolean> {
  const at = new Date().toISOString();
  return attempt(itemId, withItem({ calendar_added_at: at }), async () => fine(await supabase.from('items').update({ calendar_added_at: at }).eq('id', itemId)));
}

/** Keeps where the venue was found, so the map is there at once the next time. */
export function saveEventPlace(itemId: string, event: EventData, lat: number, lng: number): Promise<boolean> {
  const view_data = { ...event, lat, lng };
  return attempt(itemId, withItem({ view_data }), async () => fine(await supabase.from('items').update({ view_data }).eq('id', itemId)));
}
