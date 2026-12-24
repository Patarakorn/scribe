import { LocalDurableTestRunner } from '@aws/durable-execution-sdk-js-testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createIngestHandler } from '../src/ingest';

const id = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const config = { supabaseUrl: 'https://example.supabase.co', serviceKey: 'sb_secret_test_key_never_checkpointed' };
const ping = { v: 1, kind: 'ping', job_id: id };

type Row = { status: string; finished_at: string | null };

/** A ping job needs no database client and no model key, so it must never ask for them. */
const loadPipeline = vi.fn(async (): Promise<never> => {
  throw new Error('a ping job must not load the pipeline');
});

/** A one-table PostgREST: applies a PATCH only to rows that match every eq. filter, like the real one. */
function fakeSupabase(rows: Record<string, Row>, failFirst = 0) {
  let failures = failFirst;
  const fetchImpl = vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (failures > 0) {
      failures -= 1;
      return new Response('upstream unavailable', { status: 503 });
    }
    const url = new URL(String(input));
    const rowId = url.searchParams.get('id')!.replace('eq.', '');
    const wanted = url.searchParams.get('status')?.replace('eq.', '');
    const row = rows[rowId];
    if (row && (!wanted || row.status === wanted)) Object.assign(row, JSON.parse(String(init?.body)));
    return new Response(null, { status: 204 });
  });
  return fetchImpl;
}

function clock(...times: string[]) {
  let index = 0;
  return () => times[Math.min(index++, times.length - 1)];
}

beforeAll(() => LocalDurableTestRunner.setupTestEnvironment({ skipTime: true }));
afterAll(() => LocalDurableTestRunner.teardownTestEnvironment());

describe('ingest durable function', () => {
  it('marks a ping job done, once, in a checkpointed step', async () => {
    const rows = { [id]: { status: 'queued', finished_at: null } as Row };
    const fetchImpl = fakeSupabase(rows);
    const loadConfig = vi.fn().mockResolvedValue(config);
    const handler = createIngestHandler({ loadPipeline, loadConfig, fetch: fetchImpl, now: clock('2026-12-23T12:00:00.000Z') });
    const runner = new LocalDurableTestRunner({ handlerFunction: handler });

    const execution = await runner.run({ payload: ping });

    expect(execution.getStatus()).toBe('SUCCEEDED');
    expect(execution.getResult()).toEqual({ job_id: id, status: 'done', finished_at: '2026-12-23T12:00:00.000Z' });
    expect(rows[id]).toEqual({ status: 'done', finished_at: '2026-12-23T12:00:00.000Z' });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe(`https://example.supabase.co/rest/v1/job_log?id=eq.${id}&status=eq.queued`);
    expect(init?.method).toBe('PATCH');

    const step = runner.getOperation('mark-done');
    expect(step.getStatus()).toBe('SUCCEEDED');
    expect(execution.getOperations()).toHaveLength(1);
  });

  it('does not apply twice when the same job runs again', async () => {
    const rows = { [id]: { status: 'queued', finished_at: null } as Row };
    const fetchImpl = fakeSupabase(rows);
    const handler = createIngestHandler({ loadPipeline,
      loadConfig: async () => config,
      fetch: fetchImpl,
      now: clock('2026-12-23T12:00:00.000Z', '2026-12-23T12:05:00.000Z'),
    });

    const first = await new LocalDurableTestRunner({ handlerFunction: handler }).run({ payload: ping });
    const second = await new LocalDurableTestRunner({ handlerFunction: handler }).run({ payload: ping });

    expect(first.getStatus()).toBe('SUCCEEDED');
    expect(second.getStatus()).toBe('SUCCEEDED');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    // The second PATCH is guarded by status=eq.queued, matches nothing, and the first time stands.
    expect(rows[id]).toEqual({ status: 'done', finished_at: '2026-12-23T12:00:00.000Z' });
  });

  it('retries the step when Supabase is briefly unavailable, and still applies once', async () => {
    const rows = { [id]: { status: 'queued', finished_at: null } as Row };
    const fetchImpl = fakeSupabase(rows, 2);
    const handler = createIngestHandler({ loadPipeline, loadConfig: async () => config, fetch: fetchImpl, now: clock('2026-12-23T12:00:00.000Z') });
    const runner = new LocalDurableTestRunner({ handlerFunction: handler });

    const execution = await runner.run({ payload: ping });

    expect(execution.getStatus()).toBe('SUCCEEDED');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(rows[id].status).toBe('done');
    expect(runner.getOperation('mark-done').getStepDetails()?.attempt).toBe(3);
  });

  it('fails the execution when Supabase stays down, without marking anything', async () => {
    const rows = { [id]: { status: 'queued', finished_at: null } as Row };
    const fetchImpl = fakeSupabase(rows, 100);
    const handler = createIngestHandler({ loadPipeline, loadConfig: async () => config, fetch: fetchImpl, now: clock('2026-12-23T12:00:00.000Z') });

    const execution = await new LocalDurableTestRunner({ handlerFunction: handler }).run({ payload: ping });

    expect(execution.getStatus()).toBe('FAILED');
    expect(rows[id]).toEqual({ status: 'queued', finished_at: null });
    expect(fetchImpl.mock.calls.length).toBeGreaterThan(1);
  });

  it.each([
    ['an unknown kind', { v: 1, kind: 'transcribe', job_id: id }],
    ['a wrong version', { v: 2, kind: 'ping', job_id: id }],
    ['a job id that is not a uuid', { v: 1, kind: 'ping', job_id: 'eq.anything' }],
    ['an empty payload', {}],
    ['a string', 'ping'],
  ])('fails cleanly on %s, without touching Supabase', async (_label, payload) => {
    const fetchImpl = fakeSupabase({});
    const loadConfig = vi.fn().mockResolvedValue(config);
    const handler = createIngestHandler({ loadPipeline, loadConfig, fetch: fetchImpl, now: clock('2026-12-23T12:00:00.000Z') });

    const execution = await new LocalDurableTestRunner({ handlerFunction: handler }).run({ payload });

    expect(execution.getStatus()).toBe('FAILED');
    expect(execution.getError()?.errorMessage).toMatch(/invalid job/i);
    expect(execution.getOperations()).toHaveLength(0);
    expect(loadConfig).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('never writes the service key into the checkpointed history', async () => {
    const rows = { [id]: { status: 'queued', finished_at: null } as Row };
    const handler = createIngestHandler({ loadPipeline, loadConfig: async () => config, fetch: fakeSupabase(rows), now: clock('2026-12-23T12:00:00.000Z') });
    const runner = new LocalDurableTestRunner({ handlerFunction: handler });

    const execution = await runner.run({ payload: ping });

    expect(JSON.stringify(execution.getHistoryEvents())).not.toContain(config.serviceKey);
    expect(JSON.stringify(execution.getResult())).not.toContain(config.serviceKey);
    expect(JSON.stringify(runner.getOperation('mark-done').getStepDetails())).not.toContain(config.serviceKey);
  });
});
