// The `rewrite` job (PRD 6.5): the person changed "Your context", so the article is written
// again around the new note and the save is embedded again. The save stays ready and readable
// the whole time; items.rewriting is what the app shows as "Rewriting…". A headline, actionables
// or words the person edited by hand are kept (see understand in stages.ts), unless the job is
// "Rewrite from the original" (M12), which is asked for to let the edited words go. If the run
// fails, the save is left exactly as it was, edit mark included.
//
// A note can also say where the save belongs ("friction log for my app"). So when the note
// changed (items.note_changed, set by the capture function) and Scribe filed the save (the person
// did not choose its Areas), the read with the note files it again: into Areas the person already
// has, never a new one. A reminder added from the save follows it, and a reminder still only
// suggested was already made again by `understand` (M13). A save written again for another
// reason (a linked chat accepted or undone, the original asked for) has the note it was filed
// with, and stays put.
import { followReminders } from './follow';
import type { Runner } from './run';
import { embed, fingerprint, type Job, loadItem, understand, type Understood, leaveDeleted } from './stages';
import type { PipelineDeps } from './types';

/** Scribe files a save in at most two Areas on its own. */
const MAX_AUTO_AREAS = 2;

/**
 * Files the save again by its note when the note changed since Scribe last filed it, and takes
 * the mark off. Only a read that had this note in hand may do either: one that was made with an
 * older note leaves the mark for the read that follows. Returns whether the save moved.
 */
export async function refileByNote(job: Job, deps: PipelineDeps, understood: Pick<Understood, 'area_ids' | 'context'>): Promise<boolean> {
  const item = await loadItem(job, deps);
  if (!item || item.note_changed !== true || fingerprint(item.context_note) !== understood.context) return false;
  const moved = await moveByNote(job, deps, item.context_note, understood.area_ids);
  // Only if the note is still the one that was read: a newer one keeps its mark.
  await deps.db.update('items', { id: job.item_id, user_id: job.user_id, note_changed: true, context_note: item.context_note }, { note_changed: false });
  return moved;
}

/** Moves a save Scribe filed to where the read with its note points. */
async function moveByNote(job: Job, deps: PipelineDeps, note: string | null, areaIds: string[]): Promise<boolean> {
  const understood = { area_ids: areaIds };
  if (!note?.trim() || understood.area_ids.length === 0) return false;
  const mine = { item_id: job.item_id, user_id: job.user_id };
  const links = await deps.db.select<{ area_id: string; assigned_by: string }>('item_areas', mine, { columns: 'area_id,assigned_by' });
  // Where the person put it is where it stays. A save filed nowhere is the review card's to settle.
  if (links.length === 0 || links.some((link) => link.assigned_by !== 'ai')) return false;
  const live = await deps.db.select<{ id: string }>('areas', { id: understood.area_ids, user_id: job.user_id, deleted_at: null }, { columns: 'id' });
  const now = understood.area_ids.filter((id) => live.some((area) => area.id === id)).slice(0, MAX_AUTO_AREAS);
  const was = links.map((link) => link.area_id);
  if (now.length === 0 || (now.length === was.length && now.every((id) => was.includes(id)))) return false;

  await deps.db.insert('item_areas', now.map((area_id) => ({ ...mine, area_id, assigned_by: 'ai' })), { onConflict: 'item_id,area_id' });
  const left = was.filter((id) => !now.includes(id));
  if (left.length > 0) await deps.db.remove('item_areas', { ...mine, area_id: left });
  await followReminders(job, deps, was, now);
  return true;
}

export type RewriteResult = { item_id: string; status: 'ready' | 'failed' | 'skipped' };

const inline: Pick<Runner, 'step'> = { step: (_name, run) => run() };

export async function runRewrite(job: Job, getDeps: () => Promise<PipelineDeps>, runner: Pick<Runner, 'step' | 'isStageFailure'> = inline): Promise<RewriteResult> {
  const stage = <T>(name: string, run: (deps: PipelineDeps) => Promise<T>) => runner.step(name, async () => run(await getDeps()));
  const owned = { id: job.item_id, user_id: job.user_id };

  const close = (status: 'done' | 'failed', detail: string | null) =>
    stage(status === 'done' ? 'rewrite-done' : 'rewrite-failed', async (deps) => {
      await deps.db.update('items', owned, { rewriting: false });
      await deps.db.update('job_log', { id: job.job_id }, { status, error: detail?.slice(0, 500) ?? null, finished_at: deps.now() });
    });

  /** The save was deleted before or while it was written: if it comes back (Undo), it is not locked. */
  const gone = async (): Promise<RewriteResult> => {
    await stage('rewrite-deleted', (deps) => leaveDeleted(job, deps));
    return { item_id: job.item_id, status: 'skipped' };
  };

  try {
    const found = await stage('rewrite-start', async (deps) => {
      if (!(await loadItem(job, deps))) return false;
      await deps.db.update('job_log', { id: job.job_id }, { status: 'running' });
      return true;
    });
    if (!found) return await gone();

    // "Rewrite from the original" (M12) is this job with another name on its row: the person's
    // edits are not kept, and the mark comes off in the write that stores the new article.
    const original = await stage('rewrite-kind', async (deps) => (await deps.db.select<{ stage: string }>('job_log', { id: job.job_id }, { columns: 'stage', limit: 1 }))[0]?.stage === 'rewrite_original');
    const understood = await stage('rewrite-understand', (deps) => understand(job, deps, { again: true, original }));
    if ('skipped' in understood) return await gone();
    if ('failed' in understood) {
      await close('failed', understood.failed);
      return { item_id: job.item_id, status: 'failed' };
    }
    await stage('rewrite-refile', (deps) => refileByNote(job, deps, understood));
    const embedded = await stage('rewrite-embed', (deps) => embed(job, deps, { quiet: true }));
    if ('skipped' in embedded) return await gone();
    await close('done', null);
    return { item_id: job.item_id, status: 'ready' };
  } catch (error) {
    if (runner.isStageFailure && !runner.isStageFailure(error)) throw error;
    // The article as it was stays. The person can save the note again to retry.
    await close('failed', error instanceof Error ? error.message : 'unknown error');
    return { item_id: job.item_id, status: 'failed' };
  }
}
