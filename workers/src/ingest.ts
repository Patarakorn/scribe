// The ingest pipeline as a Lambda durable function (PRD 3.5).
//
//   ping    proves the Supabase -> SQS -> Lambda -> Supabase round trip (M0)
//   ingest  reads one save: extract, understand, embed, finish, settle, cover (M1, M2);
//           a link is read through the link reader, waiting on a durable timer when it must (M5)
//   cover   paints new covers for an Area, on request (M2)
//   rewrite writes a save's article again around a changed context note (M2)
//   reindex chunks a save again after the person edited its words (M12)
//   retranscribe  transcribes a recording's segments again and rewrites its page (M6)
//   combine writes one guide from the saves the person chose to combine (M7)
//   goal    tags the saves and reminders that were there before a goal was (M7)
//   account removes a person who asked to delete their account, once the Undo has had its time (M9)
//
// A recording's `segment` job never comes here: the dispatcher sends it to the plain segment function.
//
// Replay rules that shape this file: code outside a step runs again on every replay, so it must
// be deterministic (parsing the event is; reading the clock is not). Step results are
// checkpointed in the execution history, so a step never returns a secret or anything a person
// saved: the stages write their results to the database and return ids and counts.
import { createRetryStrategy, type DurableContext, StepError, withDurableExecution } from '@aws/durable-execution-sdk-js';
import { JobMessage } from '@scribe/shared/jobs';
import { z } from 'zod';

import { loadSupabaseConfig } from './config';
import { markJobDone, type SupabaseConfig } from './job-log';
import { loadPipeline } from './load-pipeline';
import { pdfReader } from './pdf/lazy';
import { runAccount } from './pipeline/account';
import { runCombine } from './pipeline/combine';
import { regenerateCover } from './pipeline/cover';
import { runGoalTag } from './pipeline/goal-tag';
import { runRetranscribe } from './pipeline/retranscribe';
import { runReindex } from './pipeline/reindex';
import { runRewrite } from './pipeline/rewrite';
import { runPipeline } from './pipeline/run';
import type { PipelineDeps } from './pipeline/types';

export type IngestDeps = {
  loadConfig: () => Promise<SupabaseConfig>;
  /** Builds what the pipeline needs. Only called inside a step, and only for ingest jobs. */
  loadPipeline: () => Promise<PipelineDeps>;
  fetch: typeof fetch;
  /** ISO time. Only ever called inside a step. */
  now: () => string;
};

export type IngestResult =
  | { job_id: string; status: 'done'; finished_at: string }
  | { job_id: string; item_id: string; status: 'ready' | 'failed' | 'skipped' }
  | { job_id: string; area_id: string; status: 'ready' | 'failed' | 'skipped' }
  | { job_id: string; goal_id: string; status: 'done' | 'failed' | 'skipped' }
  | { job_id: string; user_id: string; status: 'removed' | 'kept' };

// A model or network hiccup gets three tries a few seconds apart. A failure the stage knows is
// final never reaches here: the stage returns it as a result instead of throwing.
const stageRetry = createRetryStrategy({ maxAttempts: 3, initialDelay: { seconds: 2 }, backoffRate: 2 });

export function createIngestHandler(deps: IngestDeps) {
  return withDurableExecution(async (event: unknown, context: DurableContext): Promise<IngestResult> => {
    const parsed = JobMessage.safeParse(event);
    if (!parsed.success) {
      // Not retried: the same payload would fail the same way. The execution ends FAILED.
      throw new Error(`invalid job: ${z.prettifyError(parsed.error)}`);
    }
    const job = parsed.data;

    switch (job.kind) {
      case 'ping': {
        // The step can run more than once (a retry, or a crash after the PATCH and before the
        // checkpoint). markJobDone only matches a row that is still queued, so a second run
        // changes nothing.
        const finishedAt = await context.step('mark-done', async () => {
          const config = await deps.loadConfig();
          const at = deps.now();
          await markJobDone(job.job_id, at, config, deps.fetch);
          return at;
        });
        return { job_id: job.job_id, status: 'done', finished_at: finishedAt };
      }
      case 'ingest': {
        const result = await runPipeline(job, deps.loadPipeline, {
          step: (name, run) => context.step(name, run, { retryStrategy: stageRetry }),
          wait: (name, seconds) => context.wait(name, { seconds }),
          // Only a step that ran out of tries marks the save failed. Anything else (a replay
          // mismatch, a lost checkpoint) is the runtime's to handle.
          isStageFailure: (error) => error instanceof StepError,
        });
        return { job_id: job.job_id, ...result };
      }
      case 'cover': {
        // One step: choosing, painting and storing. A retry finds the claim still its own and paints again.
        const result = await context.step('cover', async () => regenerateCover(job, await deps.loadPipeline()), { retryStrategy: stageRetry });
        return { job_id: job.job_id, area_id: job.area_id, ...result };
      }
      case 'rewrite': {
        const result = await runRewrite(job, deps.loadPipeline, {
          step: (name, run) => context.step(name, run, { retryStrategy: stageRetry }),
          isStageFailure: (error) => error instanceof StepError,
        });
        return { job_id: job.job_id, ...result };
      }
      case 'reindex': {
        const result = await runReindex(job, deps.loadPipeline, {
          step: (name, run) => context.step(name, run, { retryStrategy: stageRetry }),
          isStageFailure: (error) => error instanceof StepError,
        });
        return { job_id: job.job_id, ...result };
      }
      case 'retranscribe': {
        const result = await runRetranscribe(job, deps.loadPipeline, {
          step: (name, run) => context.step(name, run, { retryStrategy: stageRetry }),
          isStageFailure: (error) => error instanceof StepError,
        });
        return { job_id: job.job_id, ...result };
      }
      case 'combine': {
        const result = await runCombine(job, deps.loadPipeline, {
          step: (name, run) => context.step(name, run, { retryStrategy: stageRetry }),
          // Photos saved together are combined as soon as they are sent: the guide waits for them to be read.
          wait: (name, seconds) => context.wait(name, { seconds }),
          isStageFailure: (error) => error instanceof StepError,
        });
        return { job_id: job.job_id, ...result };
      }
      case 'goal': {
        const result = await runGoalTag(job, deps.loadPipeline, {
          step: (name, run) => context.step(name, run, { retryStrategy: stageRetry }),
          isStageFailure: (error) => error instanceof StepError,
        });
        return { job_id: job.job_id, goal_id: result.goal_id, status: result.status };
      }
      case 'account': {
        // A durable timer, then one step. The step looks at the profile again, so an Undo during the
        // wait stops it, and it can run twice: the second time there is nothing left to remove.
        const result = await runAccount(job, deps.loadPipeline, {
          step: (name, run) => context.step(name, run, { retryStrategy: stageRetry }),
          wait: (name, seconds) => context.wait(name, { seconds }),
        });
        return { job_id: job.job_id, ...result };
      }
      case 'segment':
        // Not retried: the dispatcher sends these to the segment function, so one here is a wiring mistake.
        throw new Error('a segment job was sent to the ingest function');
    }
  });
}

export const handler = createIngestHandler({
  loadConfig: loadSupabaseConfig,
  // Only this function draws PDF pages, so only its bundle carries PDFium (template.yaml).
  loadPipeline: async () => ({ ...(await loadPipeline()), pdf: pdfReader }),
  fetch: (input, init) => fetch(input, init),
  now: () => new Date().toISOString(),
});
