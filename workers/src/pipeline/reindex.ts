// The `reindex` job (M12): the person edited the words of a save, so its chunks are made again
// and Ask finds the new words. Nothing is written by a model, and the save is never anything but
// ready while this runs: the edit itself was stored by the `capture` function before the job
// was queued. If this fails the old chunks stay, and the next edit or rewrite makes them again.
// While the save is being written again this does nothing: that run chunks the save itself.
import type { Runner } from './run';
import { embed, type Job, loadItem } from './stages';
import type { PipelineDeps } from './types';

export type ReindexResult = { item_id: string; status: 'ready' | 'failed' | 'skipped' };

const inline: Pick<Runner, 'step'> = { step: (_name, run) => run() };

export async function runReindex(job: Job, getDeps: () => Promise<PipelineDeps>, runner: Pick<Runner, 'step' | 'isStageFailure'> = inline): Promise<ReindexResult> {
  const stage = <T>(name: string, run: (deps: PipelineDeps) => Promise<T>) => runner.step(name, async () => run(await getDeps()));
  const close = (status: 'done' | 'failed', detail: string | null) =>
    stage(status === 'done' ? 'reindex-done' : 'reindex-failed', (deps) => deps.db.update('job_log', { id: job.job_id }, { status, error: detail?.slice(0, 500) ?? null, finished_at: deps.now() }));

  try {
    const found = await stage('reindex-start', async (deps) => {
      if (!(await loadItem(job, deps))) return false;
      await deps.db.update('job_log', { id: job.job_id }, { status: 'running' });
      return true;
    });
    if (!found) return { item_id: job.item_id, status: 'skipped' };

    // A save that is being written again is chunked by that run when it is done. Two runs taking
    // the old chunks out and putting new ones in at once could collide on a chunk's place, or
    // leave the older set behind. The look and the chunking are one step, so little can come between.
    const embedded = await stage('reindex-embed', async (deps) => {
      const [now] = await deps.db.select<{ rewriting: boolean | null }>('items', { id: job.item_id, user_id: job.user_id, deleted_at: null }, { columns: 'rewriting', limit: 1 });
      if (now?.rewriting === true) return { busy: true as const };
      return embed(job, deps, { quiet: true });
    });
    if ('busy' in embedded) {
      await close('done', null);
      return { item_id: job.item_id, status: 'skipped' };
    }
    if ('skipped' in embedded) return { item_id: job.item_id, status: 'skipped' };
    if ('failed' in embedded) {
      await close('failed', embedded.failed);
      return { item_id: job.item_id, status: 'failed' };
    }
    await close('done', null);
    return { item_id: job.item_id, status: 'ready' };
  } catch (error) {
    if (runner.isStageFailure && !runner.isStageFailure(error)) throw error;
    await close('failed', error instanceof Error ? error.message : 'unknown error');
    return { item_id: job.item_id, status: 'failed' };
  }
}
