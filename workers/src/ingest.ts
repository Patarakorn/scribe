// The ingest pipeline as a Lambda durable function (PRD 3.5). In M0 it knows one job: the ping
// that proves the Supabase -> SQS -> Lambda -> Supabase round trip.
//
// Replay rules that shape this file: code outside a step runs again on every replay, so it must
// be deterministic (parsing the event is; reading the clock is not). Step results are
// checkpointed in the execution history, so a step never returns a secret.
import { type DurableContext, withDurableExecution } from '@aws/durable-execution-sdk-js';
import { JobMessage } from '@scribe/shared/jobs';
import { z } from 'zod';

import { loadSupabaseConfig } from './config';
import { markJobDone, type SupabaseConfig } from './job-log';

export type IngestDeps = {
  loadConfig: () => Promise<SupabaseConfig>;
  fetch: typeof fetch;
  /** ISO time. Only ever called inside a step. */
  now: () => string;
};

export type IngestResult = { job_id: string; status: 'done'; finished_at: string };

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
    }
  });
}

export const handler = createIngestHandler({
  loadConfig: loadSupabaseConfig,
  fetch: (input, init) => fetch(input, init),
  now: () => new Date().toISOString(),
});
