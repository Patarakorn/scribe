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

/** Paints new covers for one Area, on request (PRD 6.4). The claim on the Area carries this job's id. */
export const CoverJob = z.object({
  v: z.literal(JOB_VERSION),
  kind: z.literal('cover'),
  job_id: z.uuid(),
  area_id: z.uuid(),
  user_id: z.uuid(),
});
export type CoverJob = z.infer<typeof CoverJob>;

/** Writes one save's article again after its context note changed (PRD 6.5). */
export const RewriteJob = z.object({
  v: z.literal(JOB_VERSION),
  kind: z.literal('rewrite'),
  job_id: z.uuid(),
  item_id: z.uuid(),
  user_id: z.uuid(),
});
export type RewriteJob = z.infer<typeof RewriteJob>;

/** Chunks one save again after its words were edited, so Ask finds the new ones (M12). Nothing is written again. */
export const ReindexJob = z.object({
  v: z.literal(JOB_VERSION),
  kind: z.literal('reindex'),
  job_id: z.uuid(),
  item_id: z.uuid(),
  user_id: z.uuid(),
});
export type ReindexJob = z.infer<typeof ReindexJob>;

/** Transcribes one segment of a recording while it is still being made (PRD 7.3). */
export const SegmentJob = z.object({
  v: z.literal(JOB_VERSION),
  kind: z.literal('segment'),
  job_id: z.uuid(),
  item_id: z.uuid(),
  user_id: z.uuid(),
  ord: z.number().int().min(0),
});
export type SegmentJob = z.infer<typeof SegmentJob>;

/** "Transcribe again": every segment of a finished recording, then its page. */
export const RetranscribeJob = z.object({
  v: z.literal(JOB_VERSION),
  kind: z.literal('retranscribe'),
  job_id: z.uuid(),
  item_id: z.uuid(),
  user_id: z.uuid(),
});
export type RetranscribeJob = z.infer<typeof RetranscribeJob>;

/** Writes one guide from the saves it combines (PRD 10.4). item_id is the guide. */
export const CombineJob = z.object({
  v: z.literal(JOB_VERSION),
  kind: z.literal('combine'),
  job_id: z.uuid(),
  item_id: z.uuid(),
  user_id: z.uuid(),
});
export type CombineJob = z.infer<typeof CombineJob>;

/** Tags the saves and reminders that were there before a goal was (PRD 11). */
export const GoalJob = z.object({
  v: z.literal(JOB_VERSION),
  kind: z.literal('goal'),
  job_id: z.uuid(),
  goal_id: z.uuid(),
  user_id: z.uuid(),
});
export type GoalJob = z.infer<typeof GoalJob>;

/**
 * Removes a person who asked to leave: their files, then the account itself (PRD 14).
 * requested_at is the moment they asked. The worker removes nothing unless the profile still
 * carries exactly that moment, so an Undo, or asking again later, stops this job.
 */
export const AccountJob = z.object({
  v: z.literal(JOB_VERSION),
  kind: z.literal('account'),
  job_id: z.uuid(),
  user_id: z.uuid(),
  requested_at: z.iso.datetime({ offset: true }),
});
export type AccountJob = z.infer<typeof AccountJob>;

export const JobMessage = z.discriminatedUnion('kind', [PingJob, IngestJob, CoverJob, RewriteJob, ReindexJob, SegmentJob, RetranscribeJob, CombineJob, GoalJob, AccountJob]);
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
