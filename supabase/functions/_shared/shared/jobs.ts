// GENERATED from packages/shared/src/jobs.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// The message that crosses the one boundary between Supabase and AWS: the scribe-jobs queue.
// Imported by the Edge Functions (Deno), the workers (Node) and their tests, so it depends on zod only.
import { z } from 'zod';

export const JOB_VERSION = 1;

/** Proves the Supabase -> SQS -> Lambda -> Supabase round trip. job_id is a job_log row. */
export const PingJob = z.object({
  v: z.literal(JOB_VERSION),
  kind: z.literal('ping'),
  job_id: z.uuid(),
});

/**
 * Reads one save through the pipeline. It carries ids only: what was saved stays in the database.
 * user_id is the owner, and every query the worker makes filters on it.
 */
export const IngestJob = z.object({
  v: z.literal(JOB_VERSION),
  kind: z.literal('ingest'),
  job_id: z.uuid(),
  item_id: z.uuid(),
  user_id: z.uuid(),
});
export type IngestJob = z.infer<typeof IngestJob>;

export const JobMessage = z.discriminatedUnion('kind', [PingJob, IngestJob]);
export type JobMessage = z.infer<typeof JobMessage>;

export type ParsedJob = { ok: true; message: JobMessage } | { ok: false; error: string };

export function parseJobMessage(body: string): ParsedJob {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return { ok: false, error: 'body is not JSON' };
  }
  const result = JobMessage.safeParse(json);
  return result.success ? { ok: true, message: result.data } : { ok: false, error: z.prettifyError(result.error) };
}

/** Durable execution name. Stable per job, so a redelivered message cannot start a second run. */
export function executionName(message: JobMessage): string {
  return `${message.kind}-${message.job_id}`;
}
