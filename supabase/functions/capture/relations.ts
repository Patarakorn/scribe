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
// The person may change a proposal's status and nothing else, so the guide's own rows are
// written with the server key, always with the caller's id on them.
import { combineJob, rewriteJob } from '../_shared/job-message.ts';
import type { CaptureCombine, CaptureRelation } from '../_shared/shared/capture.ts';
import type { Context } from './handler.ts';

export type QueueJob = (jobId: string, stage: 'combine' | 'rewrite', subject: { item_id: string }, message: unknown) => Promise<boolean>;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const MIN_SOURCES = 2;
const list = (ids: readonly string[]) => `in.(${ids.join(',')})`;

export function relation(context: Context, input: CaptureRelation, queue: QueueJob): Promise<Response> {
  if (input.kind === 'combined') return input.op === 'accept' ? combine(context, input.item_id, queue) : uncombine(context, input.item_id);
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
  const found = await user.select(`items?select=id&id=${list(wanted)}&deleted_at=is.null&hidden_in_areas=is.false`);
  const sources = wanted.filter((id) => found.rows.some((row) => row.id === id));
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

  const [areas, goals] = await Promise.all([user.select(`item_areas?select=area_id&item_id=${list(sources)}`), user.select(`item_goals?select=goal_id&item_id=${list(sources)}`)]);
  const areaIds = [...new Set(areas.rows.map((row) => String(row.area_id)))];
  const goalIds = [...new Set(goals.rows.map((row) => String(row.goal_id)))];
  const [listed, filed, tagged] = await Promise.all([
    server.insert(
      'item_relations',
      sources.map((source) => ({ user_id: userId, parent_item_id: guideId, child_item_id: source, kind: 'combined', status: 'accepted' })),
      { ignoreDuplicates: 'parent_item_id,child_item_id' },
    ),
    areaIds.length > 0 ? user.insert('item_areas', areaIds.map((area_id) => ({ item_id: guideId, area_id, user_id: userId, assigned_by: 'ai' })), { ignoreDuplicates: 'item_id,area_id' }) : null,
    goalIds.length > 0 ? user.insert('item_goals', goalIds.map((goal_id) => ({ item_id: guideId, goal_id, user_id: userId })), { ignoreDuplicates: 'item_id,goal_id' }) : null,
  ]);
  if (!listed.ok) {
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

  const now = deps.now().toISOString();
  // One statement removes the guide, so Undo tapped twice undoes once.
  const removed = await user.update(`items?id=eq.${guideId}&deleted_at=is.null`, { deleted_at: now }, true);
  if (removed.rows.length === 0) return json({ error: 'not found' }, 404);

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
  return json({ kind: 'combined', status: 'undone' });
}

// ------------------------------------------------------------------ combine without an offer (M13)

/** The ids among `ids` that are already a source of some guide. */
async function insideGuide(context: Context, ids: readonly string[]): Promise<Set<string>> {
  const rows = await context.user.select(`item_relations?select=child_item_id&kind=eq.combined&status=eq.accepted&child_item_id=${list(ids)}`);
  return new Set(rows.rows.map((row) => String(row.child_item_id)));
}

/** The answer for a guide that is there: where it is filed and what triage said, as a capture's answer is shaped. */
async function guideAnswer(context: Context, guideId: string, combined: 'combining' | 'added', duplicate: boolean): Promise<Response> {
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
    ...(duplicate ? { duplicate: true } : {}),
  });
}

export async function combineNow(context: Context, input: CaptureCombine, queue: QueueJob): Promise<Response> {
  const { user } = context;
  if (input.into !== undefined) {
    const target = await user.select(`items?select=id&id=eq.${input.into}&deleted_at=is.null`);
    if (target.rows.length === 0) return json({ error: 'not found' }, 404);
    if (await guideParts(context, input.into)) return await addToGuide(context, input.into, input.item_ids, queue);
  }
  return await startGuide(context, input, queue);
}

/** A new guide, `input.id`, over the saves named (and the save they are added to, when there is one). */
async function startGuide(context: Context, input: CaptureCombine, queue: QueueJob): Promise<Response> {
  const { user, server, userId, deps } = context;
  const note = input.note?.trim() || null;
  // Sent before (a retry after a dropped connection): answer from what is there.
  const before = await user.select(`items?select=id&id=eq.${input.id}&deleted_at=is.null`);
  if (before.rows.length > 0) return await guideAnswer(context, input.id, 'combining', true);

  const wanted = [...(input.into ? [input.into] : []), ...input.item_ids];
  const [found, taken] = await Promise.all([
    user.select(`items?select=id,status,triage,context_note,captured_at&id=${list(wanted)}&deleted_at=is.null&status=neq.failed&order=captured_at.asc`),
    insideGuide(context, wanted),
  ]);
  // A save that is gone, could not be read, or is already inside a guide is left out.
  const rows = found.rows.filter((row) => !taken.has(String(row.id)));
  const sources = rows.map((row) => String(row.id));
  if (sources.length === 0) return json({ error: 'not found' }, 404);

  const areas = await user.select(`item_areas?select=area_id&item_id=${list(sources)}`);
  const areaIds = [...new Set(areas.rows.map((row) => String(row.area_id)))];
  if (sources.length < MIN_SOURCES) {
    // Only one of them reached the server: it is a save of its own again, with the context they shared.
    const only = rows[0];
    const own = typeof only.context_note === 'string' && only.context_note.trim() ? only.context_note.trim() : null;
    const shown = await user.update(`items?id=eq.${only.id}`, { hidden_in_areas: false, ...(note && !input.into ? { context_note: own && own !== note ? `${note}\n\n${own}` : note } : {}) });
    if (!shown.ok) return json({ error: 'try again' }, 503);
    return json({ id: only.id, status: only.status === 'failed' ? 'failed' : 'queued', area_ids: areaIds, triage: only.triage ?? null, reminder: null, combined: 'single', guide_id: null });
  }

  const guideId = input.id;
  // What triage made of the first photo is kept on the guide: the card shows it, and the full read falls back on it.
  const triage = rows.find((row) => row.triage)?.triage ?? null;
  const guide = await user.insert('items', { id: guideId, user_id: userId, type: 'document', status: 'queued', view: 'article', captured_at: deps.now().toISOString(), ...(note ? { context_note: note } : {}), ...(triage ? { triage } : {}) }, { ignoreDuplicates: 'id', returning: true });
  if (!guide.ok) {
    console.error('could not start the guide', { item_id: guideId, status: guide.status });
    return json({ error: 'try again' }, 503);
  }
  // The id is taken: by an earlier send that was removed again, or by someone else's save.
  if (guide.rows.length === 0) return json({ error: 'conflict' }, 409);
  /** Takes the guide away again. The saves stay as they are, to be combined when it is sent again. */
  const giveUp = async () => {
    await server.remove(`item_relations?parent_item_id=eq.${guideId}&user_id=eq.${userId}`);
    // Removed outright, not marked deleted: the phone sends the same id again, and it must be free.
    await Promise.all([user.remove(`item_areas?item_id=eq.${guideId}`), user.remove(`item_goals?item_id=eq.${guideId}`)]);
    await server.remove(`items?id=eq.${guideId}&user_id=eq.${userId}`);
    return json({ error: 'try again' }, 503);
  };

  const goals = await user.select(`item_goals?select=goal_id&item_id=${list(sources)}`);
  const goalIds = [...new Set(goals.rows.map((row) => String(row.goal_id)))];
  const [listed, filed, tagged] = await Promise.all([
    server.insert(
      'item_relations',
      sources.map((source) => ({ user_id: userId, parent_item_id: guideId, child_item_id: source, kind: 'combined', status: 'accepted' })),
      { ignoreDuplicates: 'parent_item_id,child_item_id' },
    ),
    areaIds.length > 0 ? user.insert('item_areas', areaIds.map((area_id) => ({ item_id: guideId, area_id, user_id: userId, assigned_by: 'ai' })), { ignoreDuplicates: 'item_id,area_id' }) : null,
    goalIds.length > 0 ? user.insert('item_goals', goalIds.map((goal_id) => ({ item_id: guideId, goal_id, user_id: userId })), { ignoreDuplicates: 'item_id,goal_id' }) : null,
  ]);
  if (!listed.ok) {
    console.error('could not list the guide’s sources', { item_id: guideId, status: listed.status });
    return await giveUp();
  }
  if (filed && !filed.ok) console.error('could not file the guide', { item_id: guideId, status: filed.status });
  if (tagged && !tagged.ok) console.error('could not tag the guide', { item_id: guideId, status: tagged.status });

  const jobId = deps.uuid();
  if (!(await queue(jobId, 'combine', { item_id: guideId }, combineJob(jobId, guideId, userId)))) return await giveUp();
  return json({ id: guideId, status: 'queued', area_ids: filed && !filed.ok ? [] : areaIds, triage, reminder: null, combined: 'combining', guide_id: guideId });
}

/** The saves named join a guide that is already written, and it is written again with them. */
async function addToGuide(context: Context, guideId: string, itemIds: readonly string[], queue: QueueJob): Promise<Response> {
  const { user, server, userId, deps } = context;
  const [found, taken] = await Promise.all([user.select(`items?select=id&id=${list(itemIds)}&deleted_at=is.null&status=neq.failed`), insideGuide(context, itemIds)]);
  const added = found.rows.map((row) => String(row.id)).filter((id) => !taken.has(id));
  if (added.length === 0) return json({ error: 'nothing_to_combine' }, 409);

  // One statement marks the guide, so the same saves sent twice are added once. A guide still being written is not added to.
  const claimed = await user.update(`items?id=eq.${guideId}&status=eq.ready&rewriting=is.false&deleted_at=is.null`, { rewriting: true }, true);
  if (claimed.rows.length === 0) return json({ error: 'busy' }, 409);
  const putBack = async () => {
    await server.remove(`item_relations?parent_item_id=eq.${guideId}&child_item_id=${list(added)}&user_id=eq.${userId}`);
    await user.update(`items?id=eq.${guideId}`, { rewriting: false });
    return json({ error: 'try again' }, 503);
  };
  const listed = await server.insert(
    'item_relations',
    added.map((source) => ({ user_id: userId, parent_item_id: guideId, child_item_id: source, kind: 'combined', status: 'accepted' })),
    { ignoreDuplicates: 'parent_item_id,child_item_id' },
  );
  if (!listed.ok) {
    console.error('could not add to the guide', { item_id: guideId, status: listed.status });
    return await putBack();
  }
  const jobId = deps.uuid();
  if (!(await queue(jobId, 'combine', { item_id: guideId }, combineJob(jobId, guideId, userId)))) return await putBack();
  return await guideAnswer(context, guideId, 'added', false);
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
