import { describe, expect, it, vi } from 'vitest';

import { markJobDone } from '../src/job-log';

const id = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const config = { supabaseUrl: 'https://example.supabase.co', serviceKey: 'test-key' };

describe('markJobDone', () => {
  it('patches only a job that is still queued, with the service key', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    await markJobDone(id, '2026-12-23T12:00:00.000Z', config, fetchImpl);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`https://example.supabase.co/rest/v1/job_log?id=eq.${id}&status=eq.queued`);
    expect(init.method).toBe('PATCH');
    expect(init.headers.apikey).toBe('test-key');
    expect(init.headers.Authorization).toBe('Bearer test-key');
    expect(JSON.parse(init.body)).toEqual({ status: 'done', finished_at: '2026-12-23T12:00:00.000Z' });
  });

  it('is idempotent: a second run sends the same guarded request', async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => new Response(null, { status: 204 }));
    await markJobDone(id, '2026-12-23T12:00:00.000Z', config, fetchImpl);
    await markJobDone(id, '2026-12-23T12:05:00.000Z', config, fetchImpl);
    expect(fetchImpl.mock.calls[1][0]).toContain('status=eq.queued');
  });

  it('throws on a server error so the step is retried', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('boom', { status: 500 }));
    await expect(markJobDone(id, '2026-12-23T12:00:00.000Z', config, fetchImpl)).rejects.toThrow(/500/);
  });
});
