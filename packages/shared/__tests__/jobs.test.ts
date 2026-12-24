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
