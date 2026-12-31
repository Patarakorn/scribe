// The `rewrite` job (PRD 6.5): the person changed "Your context", so the article is written
// again around the new note and the save is embedded again. The save stays ready and readable
// the whole time; items.rewriting is what the app shows as "Rewriting…". A headline, actionables
// or words the person edited by hand are kept (see understand in stages.ts), unless the job is
// "Rewrite from the original" (M12), which is asked for to let the edited words go. If the run
// fails, the save is left exactly as it was, edit mark included.
import type { Runner } from './run';
import { embed, type Job, loadItem, understand } from './stages';
import type { PipelineDeps } from './types';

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

  try {
    const found = await stage('rewrite-start', async (deps) => {
      if (!(await loadItem(job, deps))) return false;
      await deps.db.update('job_log', { id: job.job_id }, { status: 'running' });
      return true;
    });
    if (!found) return { item_id: job.item_id, status: 'skipped' };

    // "Rewrite from the original" (M12) is this job with another name on its row: the person's
    // edits are not kept, and the mark comes off in the write that stores the new article.
    const original = await stage('rewrite-kind', async (deps) => (await deps.db.select<{ stage: string }>('job_log', { id: job.job_id }, { columns: 'stage', limit: 1 }))[0]?.stage === 'rewrite_original');
    const understood = await stage('rewrite-understand', (deps) => understand(job, deps, { again: true, original }));
    if ('skipped' in understood) return { item_id: job.item_id, status: 'skipped' };
    if ('failed' in understood) {
      await close('failed', understood.failed);
      return { item_id: job.item_id, status: 'failed' };
    }
    const embedded = await stage('rewrite-embed', (deps) => embed(job, deps, { quiet: true }));
    if ('skipped' in embedded) return { item_id: job.item_id, status: 'skipped' };
    await close('done', null);
    return { item_id: job.item_id, status: 'ready' };
  } catch (error) {
    if (runner.isStageFailure && !runner.isStageFailure(error)) throw error;
    // The article as it was stays. The person can save the note again to retry.
    await close('failed', error instanceof Error ? error.message : 'unknown error');
    return { item_id: job.item_id, status: 'failed' };
  }
}
