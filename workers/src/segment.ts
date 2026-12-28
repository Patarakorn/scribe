// The segment function (PRD 3.5, 8.3): a standard Lambda that transcribes one minute of a
// recording. The dispatcher invokes it asynchronously with the queue message, so Lambda itself
// runs it again (twice, a minute and then two apart) when it throws: a model hiccup needs no
// more than that, and the segment counts its own tries.
import { JobMessage } from '@scribe/shared/jobs';
import { z } from 'zod';

import { loadPipeline } from './load-pipeline';
import { transcribeSegment } from './pipeline/segment';
import type { PipelineDeps } from './pipeline/types';

export type SegmentHandlerDeps = { loadPipeline: () => Promise<PipelineDeps> };
export type SegmentHandlerResult = { job_id: string; status: 'done' | 'skipped' | 'failed' };

export function createSegmentHandler(deps: SegmentHandlerDeps) {
  return async (event: unknown): Promise<SegmentHandlerResult> => {
    const parsed = JobMessage.safeParse(event);
    // Thrown, not retried usefully: the same payload fails the same way and ends in the function's own failure count.
    if (!parsed.success) throw new Error(`invalid job: ${z.prettifyError(parsed.error)}`);
    const job = parsed.data;
    if (job.kind !== 'segment') throw new Error(`the segment function was handed a ${job.kind} job`);
    const result = await transcribeSegment({ job_id: job.job_id, item_id: job.item_id, user_id: job.user_id, ord: job.ord }, await deps.loadPipeline());
    // Ids and the outcome only.
    console.log('segment', { job_id: job.job_id, item_id: job.item_id, ord: job.ord, status: result.status });
    return { job_id: job.job_id, status: result.status };
  };
}

export const handler = createSegmentHandler({ loadPipeline });
