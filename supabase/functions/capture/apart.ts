// Photos that are saves of their own again (M13).
//
// Photos saved with one shared context are made hidden: they are pages of a save to come, and the
// context is kept on that save alone. Whenever one of them does not become a page after all, it
// must not stay hidden, and the context must not be lost with it. That happens when
//   * `combine` leaves it out (it could not be read), or only one photo could be combined;
//   * the phone hears that the server will not combine the photos, and sends `apart`;
//   * the guide is undone (`uncombine`), for a page that was never filed.
// `release` is the one place that does it: the photo is shown in its Areas again, the context goes
// above its own note (once, however often it is asked), a photo that was already read is written
// again around the note as when the person adds one, and a photo that was never filed, because
// pages are not, is filed now.
//
// Only saves that are hidden and inside no guide are touched: a page of a guide belongs to its
// guide, and a save that was never hidden has nothing to undo. A guide or a recording that was
// removed holds no pages (M14): what it listed can be given back like any other hidden save. Everything is read and written as
// the caller, so row-level security keeps it to their own saves.
import { rewriteJob } from '../_shared/job-message.ts';
import { findSimilarArea } from '../_shared/shared/areas.ts';
import type { CaptureApart } from '../_shared/shared/capture.ts';
import { FALLBACK_AREA } from '../_shared/shared/refile.ts';
import { normalizeNewArea, TriageResult } from '../_shared/shared/triage.ts';
import type { Context } from './handler.ts';

export type QueueJob = (jobId: string, stage: 'combine' | 'rewrite', subject: { item_id: string }, message: unknown) => Promise<boolean>;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const list = (ids: readonly string[]) => `in.(${ids.join(',')})`;

/**
 * The rows that call the saves among `ids` a page of something, sorted by whether that something
 * is still there. A save that was removed (deleted, or gone) holds no pages: a row that still
 * lists one under it is `stale`.
 */
async function pageRows(context: Context, ids: readonly string[]): Promise<{ inside: Set<string>; stale: { parent: string; child: string }[] }> {
  if (ids.length === 0) return { inside: new Set(), stale: [] };
  const rows = await context.user.select(`item_relations?select=parent_item_id,child_item_id&kind=eq.combined&status=eq.accepted&child_item_id=${list(ids)}`);
  if (rows.rows.length === 0) return { inside: new Set(), stale: [] };
  const parents = [...new Set(rows.rows.map((row) => String(row.parent_item_id)))];
  const live = new Set((await context.user.select(`items?select=id&id=${list(parents)}&deleted_at=is.null`)).rows.map((row) => String(row.id)));
  const there = rows.rows.filter((row) => live.has(String(row.parent_item_id)));
  return { inside: new Set(there.map((row) => String(row.child_item_id))), stale: rows.rows.filter((row) => !live.has(String(row.parent_item_id))).map((row) => ({ parent: String(row.parent_item_id), child: String(row.child_item_id) })) };
}

/**
 * The ids among `ids` that are already a page of some guide. (An accepted offer's own rows name
 * the same saves as its guide does, so any accepted row to a save means it is in a guide.) A page
 * of a save that was removed is a page of nothing.
 */
export async function insideGuide(context: Context, ids: readonly string[]): Promise<Set<string>> {
  return (await pageRows(context, ids)).inside;
}

/**
 * Unlists the saves among `ids` from saves that were removed. The rows are the server's to write,
 * and one save is a page of one save at most (a unique index), so a row left under a removed save
 * would refuse the next save that takes the page.
 */
export async function unlistFromGone(context: Context, ids: readonly string[]): Promise<void> {
  const { stale } = await pageRows(context, ids);
  for (const parent of new Set(stale.map((row) => row.parent))) {
    const children = stale.filter((row) => row.parent === parent).map((row) => row.child);
    const removed = await context.server.remove(`item_relations?parent_item_id=eq.${parent}&child_item_id=${list(children)}&kind=eq.combined&user_id=eq.${context.userId}`);
    if (!removed.ok) console.error('could not unlist pages of a save that was removed', { item_id: parent, status: removed.status });
  }
}

/** A save's note with the context it shared above it. Asking twice gives the same note. */
export function withShared(shared: string | null, own: string | null): string | null {
  const mine = own?.trim() || null;
  if (!shared) return mine;
  if (!mine) return shared;
  return mine === shared || mine.startsWith(`${shared}\n\n`) ? mine : `${shared}\n\n${mine}`;
}

/**
 * Files the saves among `ids` that are read, shown and in no Area: where `prefer` says (the guide
 * they were part of), else by what triage made of them, else in Unsorted. A save still being read
 * is left to the pipeline, which files it when it has read it.
 */
export async function fileUnfiled(context: Context, ids: readonly string[], prefer: readonly string[]): Promise<void> {
  const { user, userId, deps } = context;
  if (ids.length === 0) return;
  const [found, links] = await Promise.all([
    user.select(`items?select=id,triage&id=${list(ids)}&deleted_at=is.null&status=eq.ready&hidden_in_areas=is.false`),
    user.select(`item_areas?select=item_id&item_id=${list(ids)}`),
  ]);
  const unfiled = found.rows.filter((row) => !links.rows.some((link) => link.item_id === row.id));
  if (unfiled.length === 0) return;

  const read = async () => (await user.select('areas?select=id,name,emoji,sort&deleted_at=is.null&order=sort.asc,created_at.asc')).rows.map((row) => ({ id: String(row.id), name: String(row.name), emoji: String(row.emoji ?? '📁'), sort: Number(row.sort) || 0 }));
  let areas = await read();
  for (const row of unfiled) {
    const live = (areaId: string | undefined): areaId is string => areaId !== undefined && areas.some((area) => area.id === areaId);
    let targets = prefer.filter(live);
    if (targets.length === 0) {
      const triage = TriageResult.safeParse(row.triage);
      const guess = triage.success ? triage.data.areas[0]?.area_id : undefined;
      const proposal = (triage.success ? normalizeNewArea(triage.data.new_area, areas) : null) ?? (live(guess) ? null : FALLBACK_AREA);
      if (!proposal) {
        targets = [guess!];
      } else {
        // Never an Area whose name repeats or nearly repeats one the person already has.
        let home = findSimilarArea(proposal.name, areas)?.id;
        if (!home) {
          const areaId = deps.uuid();
          const made = await user.insert('areas', { id: areaId, user_id: userId, name: proposal.name, emoji: proposal.emoji, created_by: 'ai', cover_style: 'painting', sort: areas.reduce((max, area) => Math.max(max, area.sort), 0) + 1 });
          areas = await read();
          // Made a moment ago by the app or the pipeline (the unique index refused ours): use theirs.
          home = made.ok ? areaId : findSimilarArea(proposal.name, areas)?.id;
        }
        targets = home ? [home] : [];
      }
    }
    if (targets.length === 0) {
      console.error('could not file a save that is shown again', { item_id: row.id });
      continue;
    }
    const filed = await user.insert('item_areas', targets.map((area_id) => ({ item_id: row.id, area_id, user_id: userId, assigned_by: 'ai' })), { ignoreDuplicates: 'item_id,area_id' });
    if (!filed.ok) console.error('could not file a save that is shown again', { item_id: row.id, status: filed.status });
  }
}

/** Makes the hidden saves among `ids` saves of their own again. Returns the ones it did that for. */
export async function release(context: Context, ids: readonly string[], shared: string | null, queue: QueueJob): Promise<string[]> {
  const { user, userId, deps } = context;
  if (ids.length === 0) return [];
  const [found, taken] = await Promise.all([user.select(`items?select=id,status,context_note&id=${list(ids)}&deleted_at=is.null&hidden_in_areas=is.true`), insideGuide(context, ids)]);
  const rows = found.rows.filter((row) => !taken.has(String(row.id)));
  const released: string[] = [];
  // One that was a page of a save that has since been removed is listed on nothing any more.
  await unlistFromGone(context, rows.map((row) => String(row.id)));
  for (const row of rows) {
    const id = String(row.id);
    const own = typeof row.context_note === 'string' ? row.context_note.trim() || null : null;
    const note = withShared(shared, own);
    const patch = note === own ? { hidden_in_areas: false } : { hidden_in_areas: false, context_note: note };
    if (note !== own && row.status === 'ready') {
      // Already read without the context: it is written again around it, as when the person adds a note.
      // One statement marks the save, so the same request sent twice queues one rewrite.
      const claimed = await user.update(`items?id=eq.${id}&status=eq.ready&rewriting=is.false&hidden_in_areas=is.true`, { ...patch, rewriting: true }, true);
      if (claimed.rows.length > 0) {
        const jobId = deps.uuid();
        if (!(await queue(jobId, 'rewrite', { item_id: id }, rewriteJob(jobId, id, userId)))) await user.update(`items?id=eq.${id}`, { rewriting: false });
        released.push(id);
        continue;
      }
    }
    // Still being read: the pipeline reads the note itself when it gets there.
    const shown = await user.update(`items?id=eq.${id}&hidden_in_areas=is.true`, patch, true);
    if (shown.rows.length > 0) released.push(id);
  }
  await fileUnfiled(context, released, []);
  return released;
}

/** `apart`: the phone was told the photos will not be combined. */
export async function apart(context: Context, input: CaptureApart, queue: QueueJob): Promise<Response> {
  return json({ released: await release(context, input.item_ids, input.note?.trim() || null, queue) });
}
