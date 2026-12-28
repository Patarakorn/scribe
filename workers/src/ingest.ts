// The ingest pipeline as a Lambda durable function (PRD 3.5).
//
//   ping    proves the Supabase -> SQS -> Lambda -> Supabase round trip (M0)
//   ingest  reads one save: extract, understand, embed, finish, settle, cover (M1, M2);
//           a link is read through the link reader, waiting on a durable timer when it must (M5)
//   cover   paints new covers for an Area, on request (M2)
//   rewrite writes a save's article again around a changed context note (M2)
//
// Replay rules that shape this file: code outside a step runs again on every replay, so it must
// be deterministic (parsing the event is; reading the clock is not). Step results are
// checkpointed in the execution history, so a step never returns a secret or anything a person
// saved: the stages write their results to the database and return ids and counts.
import { createRetryStrategy, type DurableContext, StepError, withDurableExecution } from '@aws/durable-execution-sdk-js';
import { JobMessage } from '@scribe/shared/jobs';
import { z } from 'zod';

import { loadOpenAiKey, loadSupabaseConfig, loadSupadataKey } from './config';
import { markJobDone, type SupabaseConfig } from './job-log';
import { createMediaResolver } from './links/media-resolver';
import { createGuardedFetch } from './links/ssrf';
import { createSupadata, lazySupadata, type Supadata } from './links/supadata';
import { createOpenAiAi } from './pipeline/ai-openai';
import { createRestDb } from './pipeline/rest-db';
import { regenerateCover } from './pipeline/cover';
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
  | { job_id: string; area_id: string; status: 'ready' | 'failed' | 'skipped' };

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
    }
  });
}

let supadata: Promise<Supadata> | undefined;
/** The link reader's client, built when the first link is read. A failed key read is not kept. */
function loadSupadata(): Promise<Supadata> {
  supadata ??= loadSupadataKey()
    .then((apiKey) => createSupadata({ apiKey, fetch: (input, init) => fetch(input, init) }))
    .catch((error) => {
      supadata = undefined;
      throw error;
    });
  return supadata;
}

let pipeline: Promise<PipelineDeps> | undefined;

/** The real database and models, built once per container. A failed load is not kept. */
function loadPipeline(): Promise<PipelineDeps> {
  pipeline ??= Promise.all([loadSupabaseConfig(), loadOpenAiKey()])
    .then(([config, apiKey]) => ({
      db: createRestDb(config),
      ai: createOpenAiAi(apiKey),
      links: createMediaResolver({ supadata: lazySupadata(loadSupadata), guardedFetch: createGuardedFetch() }),
      now: () => new Date().toISOString(),
    }))
    .catch((error) => {
      pipeline = undefined;
      throw error;
    });
  return pipeline;
}

export const handler = createIngestHandler({
  loadConfig: loadSupabaseConfig,
  loadPipeline,
  fetch: (input, init) => fetch(input, init),
  now: () => new Date().toISOString(),
});
