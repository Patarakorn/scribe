// The queue message, as the Edge Functions build it.
//
// This is a hand-kept copy of the job shapes in packages/shared/src/jobs.ts. Edge Functions
// are bundled from supabase/functions only, and importing a file outside that folder is not a
// documented deploy path, so the small shapes are repeated here instead of imported.
// workers/__tests__/edge-message-parity.test.ts parses what this file builds with the shared
// zod schema, so the copies cannot drift apart unnoticed.

export const JOB_VERSION = 1;

export type PingJob = { v: typeof JOB_VERSION; kind: 'ping'; job_id: string };

/** Proves the Supabase -> SQS -> Lambda -> Supabase round trip. job_id is a job_log row. */
export function pingJob(jobId: string): PingJob {
  return { v: JOB_VERSION, kind: 'ping', job_id: jobId };
}

export type IngestJob = { v: typeof JOB_VERSION; kind: 'ingest'; job_id: string; item_id: string; user_id: string };

/** Reads one save through the pipeline. Ids only: what was saved stays in the database. */
export function ingestJob(jobId: string, itemId: string, userId: string): IngestJob {
  return { v: JOB_VERSION, kind: 'ingest', job_id: jobId, item_id: itemId, user_id: userId };
}
