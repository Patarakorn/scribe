// The queue message, as the Edge Functions build it.
//
// This is a hand-kept copy of the PingJob shape in packages/shared/src/jobs.ts. Edge Functions
// are bundled from supabase/functions only, and importing a file outside that folder is not a
// documented deploy path, so the two-line shape is repeated here instead of imported.
// workers/__tests__/edge-message-parity.test.ts parses what this file builds with the shared
// zod schema, so the copies cannot drift apart unnoticed.

export const JOB_VERSION = 1;

export type PingJob = { v: typeof JOB_VERSION; kind: 'ping'; job_id: string };

/** Proves the Supabase -> SQS -> Lambda -> Supabase round trip. job_id is a job_log row. */
export function pingJob(jobId: string): PingJob {
  return { v: JOB_VERSION, kind: 'ping', job_id: jobId };
}
