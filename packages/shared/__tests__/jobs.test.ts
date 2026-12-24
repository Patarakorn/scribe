import { describe, expect, it } from 'vitest';

import { executionName, JobMessage, parseJobMessage } from '../src/jobs';

const id = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';

describe('JobMessage', () => {
  it('accepts a ping', () => {
    expect(JobMessage.parse({ v: 1, kind: 'ping', job_id: id })).toEqual({ v: 1, kind: 'ping', job_id: id });
  });

  it('rejects unknown kinds, versions and malformed ids', () => {
    expect(JobMessage.safeParse({ v: 1, kind: 'nope', job_id: id }).success).toBe(false);
    expect(JobMessage.safeParse({ v: 2, kind: 'ping', job_id: id }).success).toBe(false);
    expect(JobMessage.safeParse({ v: 1, kind: 'ping', job_id: 'abc' }).success).toBe(false);
  });
});

describe('IngestJob', () => {
  const user = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
  const item = '3fa85f64-5717-4562-b3fc-2c963f66afa6';

  it('accepts an ingest job for one save of one user', () => {
    const job = { v: 1, kind: 'ingest', job_id: id, item_id: item, user_id: user };
    expect(JobMessage.parse(job)).toEqual(job);
  });

  it('rejects an ingest job without its save or its owner', () => {
    expect(JobMessage.safeParse({ v: 1, kind: 'ingest', job_id: id, item_id: item }).success).toBe(false);
    expect(JobMessage.safeParse({ v: 1, kind: 'ingest', job_id: id, user_id: user }).success).toBe(false);
  });

  it('names the execution after the job, so a retry of the same save is a new run', () => {
    expect(executionName({ v: 1, kind: 'ingest', job_id: id, item_id: item, user_id: user })).toBe(`ingest-${id}`);
  });
});

describe('M2 jobs', () => {
  const user = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
  const item = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
  const area = 'a0000003-0000-4000-8000-000000000000';

  it('accepts a cover job for one Area of one user', () => {
    const job = { v: 1, kind: 'cover', job_id: id, area_id: area, user_id: user };
    expect(JobMessage.parse(job)).toEqual(job);
    expect(executionName(job as never)).toBe(`cover-${id}`);
    expect(JobMessage.safeParse({ v: 1, kind: 'cover', job_id: id, user_id: user }).success).toBe(false);
    expect(JobMessage.safeParse({ v: 1, kind: 'cover', job_id: id, area_id: area }).success).toBe(false);
  });

  it('accepts a rewrite job for one save of one user', () => {
    const job = { v: 1, kind: 'rewrite', job_id: id, item_id: item, user_id: user };
    expect(JobMessage.parse(job)).toEqual(job);
    expect(executionName(job as never)).toBe(`rewrite-${id}`);
    expect(JobMessage.safeParse({ v: 1, kind: 'rewrite', job_id: id, item_id: item }).success).toBe(false);
  });
});

describe('parseJobMessage', () => {
  it('parses a queue body', () => {
    const result = parseJobMessage(JSON.stringify({ v: 1, kind: 'ping', job_id: id }));
    expect(result).toEqual({ ok: true, message: { v: 1, kind: 'ping', job_id: id } });
  });

  it('reports bad JSON and bad shapes without throwing', () => {
    expect(parseJobMessage('{not json').ok).toBe(false);
    expect(parseJobMessage('{"v":1}').ok).toBe(false);
  });
});

describe('executionName', () => {
  it('is stable per job so a redelivered message cannot start a second run', () => {
    const message = { v: 1, kind: 'ping', job_id: id } as const;
    expect(executionName(message)).toBe(`ping-${id}`);
    expect(executionName(message)).toBe(executionName({ ...message }));
  });
});
