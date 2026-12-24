// The Edge Functions cannot import packages/shared (they are bundled from supabase/functions),
// so they build the queue message from a small copy of the shape. These tests hold the copy
// and the shared zod schema together.
import { executionName, JOB_VERSION, parseJobMessage } from '@scribe/shared/jobs';
import { describe, expect, it } from 'vitest';

import { JOB_VERSION as EDGE_JOB_VERSION, pingJob } from '../../supabase/functions/_shared/job-message';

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
});
