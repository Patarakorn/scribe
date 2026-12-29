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
// The person may change a proposal's status and nothing else, so the guide's own rows are
// written with the server key, always with the caller's id on them.
import { combineJob, rewriteJob } from '../_shared/job-message.ts';
import type { CaptureRelation } from '../_shared/shared/capture.ts';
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
 * What makes a save a guide: it lists the save its offer was on, and that offer names its other
 * sources. The offer's own save lists no such thing, so it can never be taken for a guide.
 */
async function guideParts(context: Context, guideId: string): Promise<{ sources: string[]; offer: string[] } | null> {
  const { user } = context;
  const listed = await user.select(`item_relations?select=child_item_id&kind=eq.combined&status=eq.accepted&parent_item_id=eq.${guideId}`);
  const sources = listed.rows.map((row) => String(row.child_item_id));
  if (sources.length === 0) return null;
  const offered = await user.select(`item_relations?select=id,child_item_id&kind=eq.combined&status=eq.accepted&parent_item_id=${list(sources)}`);
  if (!offered.rows.some((row) => sources.includes(String(row.child_item_id)))) return null;
  return { sources, offer: offered.rows.map((row) => String(row.id)) };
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
    user.update(`item_relations?id=${list(offer)}`, { status: 'proposed' }),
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
