import { describe, expect, it, vi } from 'vitest';

import { dispatchRecords } from '../src/dispatch-core';

const id = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const record = (messageId: string, body: string) => ({ messageId, body });
const ping = JSON.stringify({ v: 1, kind: 'ping', job_id: id });

describe('dispatchRecords', () => {
  it('starts one named durable execution per valid message', async () => {
    const start = vi.fn().mockResolvedValue(undefined);
    const result = await dispatchRecords([record('m1', ping)], start);
    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith(`ping-${id}`, { v: 1, kind: 'ping', job_id: id });
    expect(result.batchItemFailures).toEqual([]);
  });

  it('reports a malformed message as failed without starting anything', async () => {
    const start = vi.fn();
    const result = await dispatchRecords([record('bad', '{nope')], start);
    expect(start).not.toHaveBeenCalled();
    expect(result.batchItemFailures).toEqual([{ itemIdentifier: 'bad' }]);
  });

  it('treats an execution that already exists as success', async () => {
    const start = vi.fn().mockRejectedValue(Object.assign(new Error('exists'), { name: 'DurableExecutionAlreadyStartedException' }));
    const result = await dispatchRecords([record('m1', ping)], start);
    expect(result.batchItemFailures).toEqual([]);
  });

  it('reports only the messages that failed to start', async () => {
    const other = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
    const start = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('throttled'));
    const result = await dispatchRecords(
      [record('m1', ping), record('m2', JSON.stringify({ v: 1, kind: 'ping', job_id: other }))],
      start,
    );
    expect(result.batchItemFailures).toEqual([{ itemIdentifier: 'm2' }]);
  });
});
