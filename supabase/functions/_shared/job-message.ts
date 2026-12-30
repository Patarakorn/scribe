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

export type CoverJob = { v: typeof JOB_VERSION; kind: 'cover'; job_id: string; area_id: string; user_id: string };

/** Paints new covers for one Area. The Area's claim carries this job's id. */
export function coverJob(jobId: string, areaId: string, userId: string): CoverJob {
  return { v: JOB_VERSION, kind: 'cover', job_id: jobId, area_id: areaId, user_id: userId };
}

export type RewriteJob = { v: typeof JOB_VERSION; kind: 'rewrite'; job_id: string; item_id: string; user_id: string };

/** Writes one save's article again around its new context note. */
export function rewriteJob(jobId: string, itemId: string, userId: string): RewriteJob {
  return { v: JOB_VERSION, kind: 'rewrite', job_id: jobId, item_id: itemId, user_id: userId };
}

export type ReindexJob = { v: typeof JOB_VERSION; kind: 'reindex'; job_id: string; item_id: string; user_id: string };

/** Chunks one save again after its words were edited, so Ask finds the new ones. */
export function reindexJob(jobId: string, itemId: string, userId: string): ReindexJob {
  return { v: JOB_VERSION, kind: 'reindex', job_id: jobId, item_id: itemId, user_id: userId };
}

export type SegmentJob = { v: typeof JOB_VERSION; kind: 'segment'; job_id: string; item_id: string; user_id: string; ord: number };

/** Transcribes one segment of a recording that is still being made. */
export function segmentJob(jobId: string, itemId: string, userId: string, ord: number): SegmentJob {
  return { v: JOB_VERSION, kind: 'segment', job_id: jobId, item_id: itemId, user_id: userId, ord };
}

export type RetranscribeJob = { v: typeof JOB_VERSION; kind: 'retranscribe'; job_id: string; item_id: string; user_id: string };

/** "Transcribe again": every segment of a finished recording, then its page. */
export function retranscribeJob(jobId: string, itemId: string, userId: string): RetranscribeJob {
  return { v: JOB_VERSION, kind: 'retranscribe', job_id: jobId, item_id: itemId, user_id: userId };
}

export type CombineJob = { v: typeof JOB_VERSION; kind: 'combine'; job_id: string; item_id: string; user_id: string };

/** Writes one guide from the saves it combines. item_id is the guide. */
export function combineJob(jobId: string, guideId: string, userId: string): CombineJob {
  return { v: JOB_VERSION, kind: 'combine', job_id: jobId, item_id: guideId, user_id: userId };
}

export type GoalJob = { v: typeof JOB_VERSION; kind: 'goal'; job_id: string; goal_id: string; user_id: string };

/** Tags the saves and reminders that were there before a goal was. */
export function goalJob(jobId: string, goalId: string, userId: string): GoalJob {
  return { v: JOB_VERSION, kind: 'goal', job_id: jobId, goal_id: goalId, user_id: userId };
}

export type AccountJob = { v: typeof JOB_VERSION; kind: 'account'; job_id: string; user_id: string; requested_at: string };

/** Removes a person who asked to leave. requested_at is the moment they asked, so an Undo stops it. */
export function accountJob(jobId: string, userId: string, requestedAt: string): AccountJob {
  return { v: JOB_VERSION, kind: 'account', job_id: jobId, user_id: userId, requested_at: requestedAt };
}
