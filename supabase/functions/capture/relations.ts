// A proposal answered (PRD 10.4): Combine, Link, and the Undo of each. "Not now" never comes
// here: the app marks the proposal declined itself, which is the one thing it may write.
//
// Combine. The offer is rows from the newest save to each of the others. Accepting claims them
// in one statement (two taps make one guide), makes an empty guide that lists every source, files
// it where the sources are filed, and queues the job that writes it. The sources stay where they
// are until the guide is ready. Undo removes the guide and puts the offer back.
//
// Link. The offer is one row from the save to the AI chat about it. Accepting marks it and has
// the save written again, now with the chat; Undo marks it offered again and writes it without.
//
// Combine without an offer (M13, `combineNow`). The person put the saves together themselves:
// photos saved with one shared context, or (M14) something added to a save that exists. No offer
// is claimed; the guide's id comes from the phone, so the request can be sent twice. The guide is
// the same kind of save an accepted offer makes, and Undo treats it the same.
//
// One save is a page of at most one guide. The rows that list a guide's pages are marked
// `in_guide`, and a unique index refuses a second such row for a save: when two requests overlap,
// the later one's rows are refused as a whole and it starts over without the saves it lost.
// A guide is filed by the person when any of its sources was, so a later note never moves it.
//
// Added to a recording (M14, `attachTo`). A recording that something is added to stays a
// recording: no guide is made. What is added is listed as its pages, each with the second of the
// recording it was attached at, and the recording is written again with them. The recorder
// attaches while it runs, so the recording may not have been read yet: then only the rows are
// written, and its own read takes them in.
//
// One page taken out (M14, `takeOut`). Undo of something added: the pages named leave the save
// and are saves of their own again, and the save is written without them.
//
// The person may change a proposal's status and nothing else, so the guide's own rows are
// written with the server key, always with the caller's id on them.
import { combineJob, rewriteJob } from '../_shared/job-message.ts';
import type { CaptureCombine, CaptureRelation } from '../_shared/shared/capture.ts';
import { MAX_GUIDE_PAGES } from '../_shared/shared/mixed.ts';
import { fileUnfiled, insideGuide, type QueueJob, release, unlistFromGone } from './apart.ts';
import type { Context } from './handler.ts';

export type { QueueJob };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const MIN_SOURCES = 2;
const list = (ids: readonly string[]) => `in.(${ids.join(',')})`;

export function relation(context: Context, input: CaptureRelation, queue: QueueJob): Promise<Response> {
  if (input.kind === 'combined') {
    if (input.op === 'accept') return combine(context, input.item_id, queue);
    return input.other_ids ? takeOut(context, input.item_id, input.other_ids, queue) : uncombine(context, input.item_id);
  }
  return link(context, input.item_id, input.other_id!, input.op, queue);
}

// ------------------------------------------------------------------ combine

/**
 * What makes a save a guide: it lists sources, and it is itself the source of nothing. An
 * accepted offer's own save also lists saves (the offer's rows), but it is one of its guide's
 * sources, so it can never be taken for a guide. `offer` is the rows of the offer the guide was
 * made from; a guide the person put together themselves (M13) has none.
 */
async function guideParts(context: Context, guideId: string): Promise<{ sources: string[]; offer: string[] } | null> {
  const { user } = context;
  const [listed, within] = await Promise.all([
    user.select(`item_relations?select=child_item_id&kind=eq.combined&status=eq.accepted&parent_item_id=eq.${guideId}`),
    user.select(`item_relations?select=id&kind=eq.combined&status=eq.accepted&child_item_id=eq.${guideId}&limit=1`),
  ]);
  const sources = listed.rows.map((row) => String(row.child_item_id));
  if (sources.length === 0 || within.rows.length > 0) return null;
  const offered = await user.select(`item_relations?select=id,child_item_id&kind=eq.combined&status=eq.accepted&parent_item_id=${list(sources)}`);
  return { sources, offer: offered.rows.filter((row) => sources.includes(String(row.child_item_id))).map((row) => String(row.id)) };
}

/** The guide a save was already combined into, when the offer was accepted by an earlier tap. */
async function guideFor(context: Context, itemId: string): Promise<string | null> {
  const { user } = context;
  const rows = await user.select(`item_relations?select=parent_item_id&kind=eq.combined&status=eq.accepted&child_item_id=eq.${itemId}`);
  const parents = rows.rows.map((row) => String(row.parent_item_id));
  if (parents.length === 0) return null;
  const live = await user.select(`items?select=id&id=${list(parents)}&deleted_at=is.null`);
  for (const row of live.rows) if (await guideParts(context, String(row.id))) return String(row.id);
  return null;
}

/** The ids among `ids` that are guides: they list pages, and are a page of nothing. */
async function guidesAmong(context: Context, ids: readonly string[]): Promise<string[]> {
  const listing = await context.user.select(`item_relations?select=parent_item_id&kind=eq.combined&status=eq.accepted&parent_item_id=${list(ids)}`);
  const parents = [...new Set(listing.rows.map((row) => String(row.parent_item_id)))];
  if (parents.length === 0) return [];
  const pages = await insideGuide(context, parents);
  return parents.filter((id) => !pages.has(id));
}

/** Where a guide over `sources` is filed, and by whom: the person, when any of the sources was filed by them. */
async function filing(context: Context, sources: readonly string[]): Promise<{ areaIds: string[]; by: 'user' | 'ai' }> {
  const links = await context.user.select(`item_areas?select=area_id,assigned_by&item_id=${list(sources)}`);
  return { areaIds: [...new Set(links.rows.map((row) => String(row.area_id)))], by: links.rows.some((row) => row.assigned_by === 'user') ? 'user' : 'ai' };
}

/** The rows that list a guide's pages. */
const pagesOf = (userId: string, guideId: string, sources: readonly string[]) =>
  sources.map((source) => ({ user_id: userId, parent_item_id: guideId, child_item_id: source, kind: 'combined', status: 'accepted', in_guide: true }));

async function combine(context: Context, itemId: string, queue: QueueJob): Promise<Response> {
  const { user, server, userId, deps } = context;
  // One statement answers the offer, so two taps on Combine cannot make two guides.
  const claimed = await user.update(`item_relations?kind=eq.combined&status=eq.proposed&parent_item_id=eq.${itemId}`, { status: 'accepted' }, true);
  if (claimed.rows.length === 0) {
    const guideId = await guideFor(context, itemId);
    return guideId ? json({ kind: 'combined', status: 'combining', guide_id: guideId }) : json({ error: 'not found' }, 404);
  }
  const offer = claimed.rows.map((row) => String(row.id));
  const putBack = () => user.update(`item_relations?id=${list(offer)}`, { status: 'proposed' });

  const wanted = [itemId, ...claimed.rows.map((row) => String(row.child_item_id))];
  // A save deleted since the offer, or already inside another guide, is left out.
  // (Hidden says it is a page of a guide that is written; an accepted row from any save but this offer's own says it is a page of one still being written.)
  const [found, elsewhere] = await Promise.all([
    user.select(`items?select=id&id=${list(wanted)}&deleted_at=is.null&hidden_in_areas=is.false`),
    user.select(`item_relations?select=child_item_id&kind=eq.combined&status=eq.accepted&child_item_id=${list(wanted)}&parent_item_id=neq.${itemId}`),
  ]);
  const inAnother = new Set(elsewhere.rows.map((row) => String(row.child_item_id)));
  const sources = wanted.filter((id) => found.rows.some((row) => row.id === id) && !inAnother.has(id));
  if (sources.length < MIN_SOURCES) {
    await putBack();
    return json({ error: 'nothing_to_combine' }, 409);
  }

  const guideId = deps.uuid();
  const now = deps.now().toISOString();
  const guide = await user.insert('items', { id: guideId, user_id: userId, type: 'document', status: 'queued', view: 'article', captured_at: now });
  if (!guide.ok) {
    console.error('could not start the guide', { item_id: itemId, status: guide.status });
    await putBack();
    return json({ error: 'try again' }, 503);
  }
  /** Takes the guide away again and offers the combination as before. */
  const giveUp = async () => {
    await server.remove(`item_relations?parent_item_id=eq.${guideId}&user_id=eq.${userId}`);
    await Promise.all([user.update(`items?id=eq.${guideId}`, { deleted_at: deps.now().toISOString() }), putBack()]);
    return json({ error: 'try again' }, 503);
  };

  const [{ areaIds, by }, goals] = await Promise.all([filing(context, sources), user.select(`item_goals?select=goal_id&item_id=${list(sources)}`)]);
  const goalIds = [...new Set(goals.rows.map((row) => String(row.goal_id)))];
  const [listed, filed, tagged] = await Promise.all([
    server.insert('item_relations', pagesOf(userId, guideId, sources), { ignoreDuplicates: 'parent_item_id,child_item_id' }),
    areaIds.length > 0 ? user.insert('item_areas', areaIds.map((area_id) => ({ item_id: guideId, area_id, user_id: userId, assigned_by: by })), { ignoreDuplicates: 'item_id,area_id' }) : null,
    goalIds.length > 0 ? user.insert('item_goals', goalIds.map((goal_id) => ({ item_id: guideId, goal_id, user_id: userId })), { ignoreDuplicates: 'item_id,goal_id' }) : null,
  ]);
  if (!listed.ok) {
    // 409: another guide took one of these saves a moment ago. The offer is put back; asked again, that save is left out.
    console.error('could not list the guide’s sources', { item_id: guideId, status: listed.status });
    return await giveUp();
  }
  if (filed && !filed.ok) console.error('could not file the guide', { item_id: guideId, status: filed.status });
  if (tagged && !tagged.ok) console.error('could not tag the guide', { item_id: guideId, status: tagged.status });

  const jobId = deps.uuid();
  if (!(await queue(jobId, 'combine', { item_id: guideId }, combineJob(jobId, guideId, userId)))) return await giveUp();
  return json({ kind: 'combined', status: 'combining', guide_id: guideId });
}

async function uncombine(context: Context, guideId: string): Promise<Response> {
  const { user, server, userId, deps } = context;
  const parts = await guideParts(context, guideId);
  if (!parts) return json({ error: 'not found' }, 404);
  const { sources, offer } = parts;
  // A recording with things added to it lists pages too, and is no guide: it is never removed by an Undo.
  const kind = await user.select(`items?select=type&id=eq.${guideId}&deleted_at=is.null`);
  if (kind.rows[0]?.type === 'recording') return json({ error: 'not_a_guide' }, 409);

  const now = deps.now().toISOString();
  // One statement removes the guide, so Undo tapped twice undoes once.
  const removed = await user.update(`items?id=eq.${guideId}&deleted_at=is.null`, { deleted_at: now }, true);
  if (removed.rows.length === 0) return json({ error: 'not found' }, 404);
  const where = await user.select(`item_areas?select=area_id&item_id=eq.${guideId}`);

  const [shown, unlisted, reoffered, reminders] = await Promise.all([
    user.update(`items?id=${list(sources)}`, { hidden_in_areas: false }),
    server.remove(`item_relations?parent_item_id=eq.${guideId}&user_id=eq.${userId}`),
    offer.length > 0 ? user.update(`item_relations?id=${list(offer)}`, { status: 'proposed' }) : Promise.resolve({ ok: true, status: 200 }),
    // The reminder Scribe suggested for the guide goes with it. One the person made or accepted stays.
    user.update(`reminders?source_item_id=eq.${guideId}&status=eq.suggested&deleted_at=is.null`, { deleted_at: now }),
  ]);
  const failed = [shown, unlisted, reoffered, reminders].find((result) => !result.ok);
  if (failed) {
    console.error('could not undo the guide completely', { item_id: guideId, status: failed.status });
    return json({ error: 'try again' }, 500);
  }
  // A photo saved as a page was never filed by itself (M13): it goes where the guide was.
  await fileUnfiled(context, sources, where.rows.map((row) => String(row.area_id)));
  return json({ kind: 'combined', status: 'undone' });
}

// ------------------------------------------------------------------ combine without an offer (M13)

/** The answer for a guide that is there: where it is filed and what triage said, as a capture's answer is shaped. */
async function guideAnswer(context: Context, guideId: string, combined: 'combining' | 'added', duplicate: boolean, told: { added_ids: string[]; released_ids: string[] } = { added_ids: [], released_ids: [] }): Promise<Response> {
  const { user } = context;
  const [guide, filed] = await Promise.all([user.select(`items?select=id,status,triage&id=eq.${guideId}&deleted_at=is.null`), user.select(`item_areas?select=area_id&item_id=eq.${guideId}`)]);
  // Not visible to the caller: the id is someone else's save, or the guide was removed.
  if (guide.rows.length === 0) return json({ error: 'conflict' }, 409);
  return json({
    id: guideId,
    status: guide.rows[0].status === 'failed' ? 'failed' : 'queued',
    area_ids: filed.rows.map((row) => String(row.area_id)),
    triage: guide.rows[0].triage ?? null,
    reminder: null,
    combined,
    guide_id: guideId,
    ...told,
    ...(duplicate ? { duplicate: true } : {}),
  });
}

export async function combineNow(context: Context, input: CaptureCombine, queue: QueueJob): Promise<Response> {
  const { user } = context;
  // A guide is made of saves, never of other guides.
  if ((await guidesAmong(context, input.item_ids)).length > 0) return json({ error: 'guide_as_source' }, 409);
  if (input.into !== undefined) {
    const target = await user.select(`items?select=id,type&id=eq.${input.into}&deleted_at=is.null`);
    if (target.rows.length === 0) return json({ error: 'not found' }, 404);
    const within = await guideFor(context, input.into);
    // Added to a recording that is a save of its own: it stays a recording (M14).
    if (target.rows[0].type === 'recording' && !within) return await attachTo(context, input.into, input.item_ids, input.at_seconds ?? [], queue);
    // Added to a guide, or to a page of one: what is added joins that guide.
    const guideId = (await guideParts(context, input.into)) ? input.into : within;
    if (guideId) return await addToGuide(context, guideId, input.item_ids, queue);
    if (input.item_ids.length + 1 > MAX_GUIDE_PAGES) return json({ error: 'full' }, 409);
  }
  return await startGuide(context, input, queue, true);
}

/**
 * A new guide, `input.id`, over the saves named (and the save they are added to, when there is one).
 * `again`: whether it may start over once, when another request takes one of the saves meanwhile.
 */
async function startGuide(context: Context, input: CaptureCombine, queue: QueueJob, again: boolean): Promise<Response> {
  const { user, server, userId, deps } = context;
  const note = input.note?.trim() || null;
  // Sent before (a retry after a dropped connection): answer from what is there.
  const before = await user.select(`items?select=id&id=eq.${input.id}&deleted_at=is.null`);
  if (before.rows.length > 0) {
    const has = await pagesNow(context, input.id);
    return await guideAnswer(context, input.id, 'combining', true, { added_ids: input.item_ids.filter((id) => has.includes(id)), released_ids: [] });
  }

  const wanted = [...(input.into ? [input.into] : []), ...input.item_ids];
  const [found, taken] = await Promise.all([
    user.select(`items?select=id,status,triage,captured_at&id=${list(wanted)}&deleted_at=is.null&status=neq.failed&order=captured_at.asc`),
    insideGuide(context, wanted),
  ]);
  // A save that is gone, could not be read, or is already inside a guide is left out.
  const rows = found.rows.filter((row) => !taken.has(String(row.id)));
  const sources = rows.map((row) => String(row.id));
  // The save that is added to has to be one of them: a new save over the rest alone is not what was asked for.
  if (input.into && !sources.includes(input.into)) {
    if (!taken.has(input.into)) return json({ error: 'not_readable' }, 409);
    // It became a page a moment ago: another request for the same save got here first, and its new
    // save is being written. What is added now joins that save (which answers `busy` until it is
    // written, so the phone asks again), and is not given back.
    const guideId = await guideFor(context, input.into);
    return guideId ? await addToGuide(context, guideId, input.item_ids, queue) : json({ error: 'inside_a_guide' }, 409);
  }
  /**
   * Every photo named that does not become a page is a save of its own again, with the context
   * they shared: one that could not be read, and the one left when the others never arrived.
   * (`release` leaves alone a page of another guide, and a save that was never hidden.)
   */
  const releaseRest = (pages: readonly string[]) => release(context, input.item_ids.filter((id) => !pages.includes(id)), note, queue);
  if (sources.length === 0) {
    return json({ error: 'not found', released_ids: await releaseRest([]) }, 404);
  }

  if (sources.length < MIN_SOURCES) {
    // Only one of them reached the server: it is a save of its own again, with the context they shared.
    const given = await releaseRest([]);
    const only = rows[0];
    const filed = await user.select(`item_areas?select=area_id&item_id=eq.${only.id}`);
    return json({ id: only.id, status: 'queued', area_ids: filed.rows.map((row) => String(row.area_id)), triage: only.triage ?? null, reminder: null, combined: 'single', guide_id: null, added_ids: [], released_ids: given });
  }

  const guideId = input.id;
  // What triage made of the first photo is kept on the guide: the card shows it, and the full read falls back on it.
  const triage = rows.find((row) => row.triage)?.triage ?? null;
  const guide = await user.insert('items', { id: guideId, user_id: userId, type: 'document', status: 'queued', view: 'article', captured_at: deps.now().toISOString(), ...(note ? { context_note: note } : {}), ...(triage ? { triage } : {}) }, { ignoreDuplicates: 'id', returning: true });
  if (!guide.ok) {
    console.error('could not start the guide', { item_id: guideId, status: guide.status });
    return json({ error: 'try again' }, 503);
  }
  if (guide.rows.length === 0) {
    // The id is taken. By this same request, sent twice at once: it is told to ask again, and then
    // hears what the other one made. By an earlier send that was removed again, or someone else's save: refused.
    const mine = await user.select(`items?select=id&id=eq.${guideId}&deleted_at=is.null`);
    return mine.rows.length > 0 ? json({ error: 'try again' }, 503) : json({ error: 'conflict' }, 409);
  }
  /** Takes the guide away again. The saves stay as they are, to be combined when it is sent again. */
  const takeAway = async () => {
    await server.remove(`item_relations?parent_item_id=eq.${guideId}&user_id=eq.${userId}`);
    // Removed outright, not marked deleted: the phone sends the same id again, and it must be free.
    await Promise.all([user.remove(`item_areas?item_id=eq.${guideId}`), user.remove(`item_goals?item_id=eq.${guideId}`)]);
    await server.remove(`items?id=eq.${guideId}&user_id=eq.${userId}`);
  };
  const giveUp = async () => {
    await takeAway();
    return json({ error: 'try again' }, 503);
  };

  // Something added to a save (M14) joins it where it is: the new save is filed where that save was,
  // not also wherever triage put the things added before it was known they were pages. A save
  // that was in no Area goes where they are.
  const own = input.into ? await filing(context, [input.into]) : null;
  const [{ areaIds, by }, goals] = await Promise.all([own && own.areaIds.length > 0 ? own : filing(context, sources), user.select(`item_goals?select=goal_id&item_id=${list(sources)}`)]);
  const goalIds = [...new Set(goals.rows.map((row) => String(row.goal_id)))];
  // The pages first, alone: they are what can be refused. (A row that still lists one under a save that was removed goes first.)
  await unlistFromGone(context, sources);
  const listed = await server.insert('item_relations', pagesOf(userId, guideId, sources), { ignoreDuplicates: 'parent_item_id,child_item_id' });
  if (!listed.ok) {
    if (listed.status === 409 && again) {
      // Another request took one of these saves a moment ago (one save, one guide). Start over without it.
      await takeAway();
      return await startGuide(context, input, queue, false);
    }
    console.error('could not list the guide’s sources', { item_id: guideId, status: listed.status });
    return await giveUp();
  }
  const [filed, tagged] = await Promise.all([
    areaIds.length > 0 ? user.insert('item_areas', areaIds.map((area_id) => ({ item_id: guideId, area_id, user_id: userId, assigned_by: by })), { ignoreDuplicates: 'item_id,area_id' }) : null,
    goalIds.length > 0 ? user.insert('item_goals', goalIds.map((goal_id) => ({ item_id: guideId, goal_id, user_id: userId })), { ignoreDuplicates: 'item_id,goal_id' }) : null,
  ]);
  if (filed && !filed.ok) console.error('could not file the guide', { item_id: guideId, status: filed.status });
  if (tagged && !tagged.ok) console.error('could not tag the guide', { item_id: guideId, status: tagged.status });

  const jobId = deps.uuid();
  if (!(await queue(jobId, 'combine', { item_id: guideId }, combineJob(jobId, guideId, userId)))) return await giveUp();
  const given = await releaseRest(sources);
  return json({ id: guideId, status: 'queued', area_ids: filed && !filed.ok ? [] : areaIds, triage, reminder: null, combined: 'combining', guide_id: guideId, added_ids: sources.filter((id) => id !== input.into), released_ids: given });
}

/** The saves named join a guide that is already written, and it is written again with them. */
async function addToGuide(context: Context, guideId: string, itemIds: readonly string[], queue: QueueJob): Promise<Response> {
  const { user, server, userId, deps } = context;
  const [found, taken] = await Promise.all([user.select(`items?select=id&id=${list(itemIds)}&deleted_at=is.null&status=neq.failed`), insideGuide(context, itemIds)]);
  const added = found.rows.map((row) => String(row.id)).filter((id) => !taken.has(id) && id !== guideId);
  const has = await pagesNow(context, guideId);
  // Sent before, and the answer was lost: everything named is a page of this guide already.
  if (added.length === 0 && found.rows.length > 0 && found.rows.every((row) => has.includes(String(row.id)))) return await guideAnswer(context, guideId, 'added', true, { added_ids: found.rows.map((row) => String(row.id)), released_ids: [] });
  /** What is named and will not be a page (it could not be read) is a save of its own again: nothing stays hidden behind an answer. */
  const giveBack = () => release(context, itemIds.filter((id) => !added.includes(id) && !has.includes(id)), null, queue);
  if (added.length === 0) return json({ error: 'nothing_to_combine', released_ids: await giveBack() }, 409);
  if (has.length + added.length > MAX_GUIDE_PAGES) return json({ error: 'full' }, 409);

  // One statement marks the guide, so the same saves sent twice are added once. A guide still being written is not added to.
  const claimed = await user.update(`items?id=eq.${guideId}&status=eq.ready&rewriting=is.false&deleted_at=is.null`, { rewriting: true }, true);
  if (claimed.rows.length === 0) return json({ error: 'busy' }, 409);
  const putBack = async () => {
    await server.remove(`item_relations?parent_item_id=eq.${guideId}&child_item_id=${list(added)}&user_id=eq.${userId}`);
    await user.update(`items?id=eq.${guideId}`, { rewriting: false });
  };
  await unlistFromGone(context, added);
  const listed = await server.insert('item_relations', pagesOf(userId, guideId, added), { ignoreDuplicates: 'parent_item_id,child_item_id' });
  if (!listed.ok) {
    await putBack();
    // Another guide took one of these saves a moment ago (one save, one guide): there is nothing to add.
    if (listed.status === 409) return json({ error: 'nothing_to_combine' }, 409);
    console.error('could not add to the guide', { item_id: guideId, status: listed.status });
    return json({ error: 'try again' }, 503);
  }
  const jobId = deps.uuid();
  if (!(await queue(jobId, 'combine', { item_id: guideId }, combineJob(jobId, guideId, userId)))) {
    await putBack();
    return json({ error: 'try again' }, 503);
  }
  return await guideAnswer(context, guideId, 'added', false, { added_ids: added, released_ids: await giveBack() });
}

/** The saves a guide, or a recording, lists as its pages now. */
async function pagesNow(context: Context, parentId: string): Promise<string[]> {
  const rows = await context.user.select(`item_relations?select=child_item_id&kind=eq.combined&status=eq.accepted&in_guide=is.true&parent_item_id=eq.${parentId}`);
  return rows.rows.map((row) => String(row.child_item_id));
}

// ------------------------------------------------------------------ added to a recording (M14)

/**
 * The saves named are listed on a recording as what was added to it, each with the second it was
 * attached at, and the recording is written again with them. One that has not been read yet is
 * only given the rows: its own read takes them in.
 */
async function attachTo(context: Context, recordingId: string, itemIds: readonly string[], seconds: readonly (number | null)[], queue: QueueJob): Promise<Response> {
  const { user, server, userId, deps } = context;
  const [found, taken, listed] = await Promise.all([user.select(`items?select=id&id=${list(itemIds)}&deleted_at=is.null&status=neq.failed`), insideGuide(context, itemIds), pagesNow(context, recordingId)]);
  const live = found.rows.map((row) => String(row.id));
  const added = live.filter((id) => !taken.has(id) && id !== recordingId);
  // Sent before, and the answer was lost: everything named is listed on this recording already.
  if (added.length === 0 && live.length > 0 && live.every((id) => listed.includes(id))) return await guideAnswer(context, recordingId, 'added', true, { added_ids: live, released_ids: [] });
  /** What is named and will not be listed (it could not be read) is a save of its own again. */
  const giveBack = () => release(context, itemIds.filter((id) => !added.includes(id) && !listed.includes(id)), null, queue);
  if (added.length === 0) return json({ error: 'nothing_to_combine', released_ids: await giveBack() }, 409);
  if (listed.length + added.length > MAX_GUIDE_PAGES) return json({ error: 'full' }, 409);

  const state = async () => (await user.select(`items?select=status,rewriting&id=eq.${recordingId}&deleted_at=is.null`)).rows[0] as { status?: string; rewriting?: boolean } | undefined;
  const before = await state();
  if (!before) return json({ error: 'not found' }, 404);
  if (before.status === 'failed') return json({ error: 'not_readable' }, 409);
  const read = before.status === 'ready';

  /** One statement marks the recording, so the same request sent twice has it written once. */
  const claim = async () => (await user.update(`items?id=eq.${recordingId}&status=eq.ready&rewriting=is.false&deleted_at=is.null`, { rewriting: true }, true)).rows.length > 0;
  // One that is being written again takes nothing more until that is done: the phone asks again.
  if (read && !(await claim())) return json({ error: 'busy' }, 409);

  const unlist = () => server.remove(`item_relations?parent_item_id=eq.${recordingId}&child_item_id=${list(added)}&user_id=eq.${userId}`);
  const putBack = async () => {
    await unlist();
    await user.update(`items?id=eq.${recordingId}`, { rewriting: false });
  };
  const rows = added.map((id) => {
    const at = seconds[itemIds.indexOf(id)];
    return { user_id: userId, parent_item_id: recordingId, child_item_id: id, kind: 'combined', status: 'accepted', in_guide: true, t_seconds: typeof at === 'number' ? at : null };
  });
  await unlistFromGone(context, added);
  const written = await server.insert('item_relations', rows, { ignoreDuplicates: 'parent_item_id,child_item_id' });
  if (!written.ok) {
    if (read) await putBack();
    // Another save took one of these a moment ago (one save, one page): there is nothing to add.
    if (written.status === 409) return json({ error: 'nothing_to_combine' }, 409);
    console.error('could not add to the recording', { item_id: recordingId, status: written.status });
    return json({ error: 'try again' }, 503);
  }
  // Not read when asked. If its read ended meanwhile, that read may have looked before the rows
  // were there: then this request has it written again. Otherwise the read finds them itself.
  if (!read && !(await claim())) return await guideAnswer(context, recordingId, 'added', false, { added_ids: added, released_ids: await giveBack() });

  const jobId = deps.uuid();
  if (!(await queue(jobId, 'combine', { item_id: recordingId }, combineJob(jobId, recordingId, userId)))) {
    await putBack();
    return json({ error: 'try again' }, 503);
  }
  return await guideAnswer(context, recordingId, 'added', false, { added_ids: added, released_ids: await giveBack() });
}

// ------------------------------------------------------------------ one page taken out (M14)

/**
 * Undo of something added: the pages named leave the save, each a save of its own again, and the
 * save is written without them. A guide left with fewer than two pages is undone whole.
 */
async function takeOut(context: Context, parentId: string, pageIds: readonly string[], queue: QueueJob): Promise<Response> {
  const { user, server, userId, deps } = context;
  const parent = await user.select(`items?select=id,type,rewriting&id=eq.${parentId}&deleted_at=is.null`);
  if (parent.rows.length === 0) return json({ error: 'not found' }, 404);
  const listed = await pagesNow(context, parentId);
  const out = pageIds.filter((id) => listed.includes(id));
  if (out.length === 0) {
    // Taken out by an earlier tap: the save is being written without them now, and they are in no save.
    const [mine, elsewhere] = await Promise.all([user.select(`items?select=id&id=${list(pageIds)}`), insideGuide(context, pageIds)]);
    const done = parent.rows[0].rewriting === true && mine.rows.length === pageIds.length && pageIds.every((id) => !elsewhere.has(id));
    return done ? json({ kind: 'combined', status: 'undone' }) : json({ error: 'not found' }, 404);
  }
  const recording = parent.rows[0].type === 'recording';
  // A guide of one page is no guide: it is undone whole, and every page is a save again.
  if (!recording && listed.length - out.length < MIN_SOURCES) return await uncombine(context, parentId);

  const claimed = await user.update(`items?id=eq.${parentId}&status=eq.ready&rewriting=is.false&deleted_at=is.null`, { rewriting: true }, true);
  if (claimed.rows.length === 0) return json({ error: 'busy' }, 409);
  const [where, unlisted] = await Promise.all([user.select(`item_areas?select=area_id&item_id=eq.${parentId}`), server.remove(`item_relations?parent_item_id=eq.${parentId}&child_item_id=${list(out)}&user_id=eq.${userId}`)]);
  if (!unlisted.ok) {
    await user.update(`items?id=eq.${parentId}`, { rewriting: false });
    console.error('could not take the pages out', { item_id: parentId, status: unlisted.status });
    return json({ error: 'try again' }, 503);
  }
  const shown = await user.update(`items?id=${list(out)}`, { hidden_in_areas: false });
  if (!shown.ok) console.error('could not show a page that was taken out', { item_id: parentId, status: shown.status });
  // A page saved to be added goes where the save it left is. Triage filed it when it was made, while
  // it was hidden, before anyone knew where it would end up: that filing goes, unless the person
  // chose an Area for it themselves.
  const links = await user.select(`item_areas?select=item_id,assigned_by&item_id=${list(out)}`);
  const triaged = out.filter((id) => !links.rows.some((row) => row.item_id === id && row.assigned_by === 'user'));
  if (triaged.length > 0 && links.rows.some((row) => triaged.includes(String(row.item_id)))) {
    const unfiled = await user.remove(`item_areas?item_id=${list(triaged)}&assigned_by=eq.ai`);
    if (!unfiled.ok) console.error('could not take back where triage filed a page', { item_id: parentId, status: unfiled.status });
  }
  await fileUnfiled(context, out, where.rows.map((row) => String(row.area_id)));

  const jobId = deps.uuid();
  if (!(await queue(jobId, 'combine', { item_id: parentId }, combineJob(jobId, parentId, userId)))) {
    // The pages are out and shown; only the words still name them. The next write of the save drops them.
    await user.update(`items?id=eq.${parentId}`, { rewriting: false });
    console.error('could not queue the write after pages were taken out', { item_id: parentId });
  }
  return json({ kind: 'combined', status: 'undone' });
}

// ------------------------------------------------------------------ link

async function link(context: Context, a: string, b: string, op: 'accept' | 'undo', queue: QueueJob): Promise<Response> {
  const { user, userId, deps } = context;
  const pair = list([a, b]);
  const found = await user.select(`item_relations?select=id,parent_item_id,status&kind=eq.linked&parent_item_id=${pair}&child_item_id=${pair}`);
  const row = found.rows[0];
  if (!row) return json({ error: 'not found' }, 404);
  const [from, to] = op === 'accept' ? ['proposed', 'accepted'] : ['accepted', 'proposed'];
  const done = () => json(op === 'accept' ? { kind: 'linked', status: 'linked' } : { kind: 'linked', status: 'undone' });
  // Already where it is going: an earlier tap did it.
  if (row.status === to) return done();
  if (row.status !== from) return json({ error: 'not found' }, 404);

  const claimed = await user.update(`item_relations?id=eq.${row.id}&status=eq.${from}`, { status: to }, true);
  if (claimed.rows.length === 0) return done();

  // The save is written again, with the chat or without it. One still being read picks the link up by itself.
  const saveId = String(row.parent_item_id);
  const save = await user.select(`items?select=id,status,rewriting&id=eq.${saveId}&deleted_at=is.null`);
  if (save.rows[0]?.status !== 'ready') return done();
  const was = save.rows[0].rewriting === true;
  await user.update(`items?id=eq.${saveId}`, { rewriting: true });
  const jobId = deps.uuid();
  if (!(await queue(jobId, 'rewrite', { item_id: saveId }, rewriteJob(jobId, saveId, userId)))) {
    await Promise.all([user.update(`item_relations?id=eq.${row.id}`, { status: from }), was ? null : user.update(`items?id=eq.${saveId}`, { rewriting: false })]);
    return json({ error: 'try again' }, 503);
  }
  return done();
}
