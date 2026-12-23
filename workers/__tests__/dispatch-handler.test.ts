import type { SQSEvent } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';

import { createDispatchHandler } from '../src/dispatch';

const id = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const arn = 'arn:aws:lambda:us-east-2:123456789012:function:scribe-ingest:live';
const event = (...bodies: string[]) =>
  ({ Records: bodies.map((body, index) => ({ messageId: `m${index + 1}`, body })) }) as unknown as SQSEvent;

describe('dispatch Lambda', () => {
  it('starts the durable ingest alias asynchronously, named after the job', async () => {
    const invoke = vi.fn().mockResolvedValue({ StatusCode: 202 });
    const handler = createDispatchHandler({ invoke, ingestFunctionArn: arn });

    const result = await handler(event(JSON.stringify({ v: 1, kind: 'ping', job_id: id })));

    expect(result).toEqual({ batchItemFailures: [] });
    expect(invoke).toHaveBeenCalledTimes(1);
    const input = invoke.mock.calls[0][0];
    expect(input.FunctionName).toBe(arn);
    expect(input.InvocationType).toBe('Event');
    expect(input.DurableExecutionName).toBe(`ping-${id}`);
    expect(JSON.parse(new TextDecoder().decode(input.Payload))).toEqual({ v: 1, kind: 'ping', job_id: id });
  });

  it('reports a message Lambda refused, and only that one', async () => {
    const other = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
    const invoke = vi.fn().mockResolvedValueOnce({ StatusCode: 202 }).mockRejectedValueOnce(new Error('TooManyRequestsException'));
    const handler = createDispatchHandler({ invoke, ingestFunctionArn: arn });

    const result = await handler(
      event(JSON.stringify({ v: 1, kind: 'ping', job_id: id }), JSON.stringify({ v: 1, kind: 'ping', job_id: other })),
    );

    expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: 'm2' }] });
  });

  it('treats a redelivered message whose execution exists as done', async () => {
    const invoke = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('exists'), { name: 'DurableExecutionAlreadyStartedException' }));
    const handler = createDispatchHandler({ invoke, ingestFunctionArn: arn });
    const result = await handler(event(JSON.stringify({ v: 1, kind: 'ping', job_id: id })));
    expect(result).toEqual({ batchItemFailures: [] });
  });

  it('fails every message, loudly, when the ingest ARN is not an alias or version', async () => {
    const invoke = vi.fn();
    expect(() => createDispatchHandler({ invoke, ingestFunctionArn: 'arn:aws:lambda:us-east-2:123456789012:function:scribe-ingest' })).toThrow(
      /qualified/i,
    );
    expect(() => createDispatchHandler({ invoke, ingestFunctionArn: '' })).toThrow();
  });
});
