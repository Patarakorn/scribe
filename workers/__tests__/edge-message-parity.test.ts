// The Edge Functions cannot import packages/shared (they are bundled from supabase/functions),
// so they build the queue message from a small copy of the shape. These tests hold the copy
// and the shared zod schema together.
import { executionName, JOB_VERSION, parseJobMessage } from '@scribe/shared/jobs';
import { describe, expect, it } from 'vitest';

import { coverJob, ingestJob, JOB_VERSION as EDGE_JOB_VERSION, pingJob, rewriteJob } from '../../supabase/functions/_shared/job-message';

const id = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';

describe('queue message built by the Edge Functions', () => {
  it('uses the same version as the shared schema', () => {
    expect(EDGE_JOB_VERSION).toBe(JOB_VERSION);
  });

  it('parses with the shared schema, with nothing added or lost', () => {
    const parsed = parseJobMessage(JSON.stringify(pingJob(id)));
    expect(parsed).toEqual({ ok: true, message: { v: 1, kind: 'ping', job_id: id } });
    expect(pingJob(id)).toEqual(parsed.ok && parsed.message);
  });

  it('gives the worker a stable execution name', () => {
    const parsed = parseJobMessage(JSON.stringify(pingJob(id)));
    expect(parsed.ok && executionName(parsed.message)).toBe(`ping-${id}`);
  });

  it('builds an ingest job the worker accepts', () => {
    const item = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
    const user = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
    const parsed = parseJobMessage(JSON.stringify(ingestJob(id, item, user)));
    expect(parsed).toEqual({ ok: true, message: { v: 1, kind: 'ingest', job_id: id, item_id: item, user_id: user } });
    expect(parsed.ok && executionName(parsed.message)).toBe(`ingest-${id}`);
  });

  it('builds cover and rewrite jobs the worker accepts', () => {
    const item = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
    const area = 'a0000003-0000-4000-8000-000000000000';
    const user = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
    const cover = parseJobMessage(JSON.stringify(coverJob(id, area, user)));
    expect(cover).toEqual({ ok: true, message: { v: 1, kind: 'cover', job_id: id, area_id: area, user_id: user } });
    expect(cover.ok && executionName(cover.message)).toBe(`cover-${id}`);
    const rewrite = parseJobMessage(JSON.stringify(rewriteJob(id, item, user)));
    expect(rewrite).toEqual({ ok: true, message: { v: 1, kind: 'rewrite', job_id: id, item_id: item, user_id: user } });
    expect(rewrite.ok && executionName(rewrite.message)).toBe(`rewrite-${id}`);
  });
});
