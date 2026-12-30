import { describe, expect, it, vi } from 'vitest';

import { createRestDb } from '../src/pipeline/rest-db';

const config = { supabaseUrl: 'https://example.supabase.co', serviceKey: 'sb_secret_test_key' };
const ok = (body: unknown = []) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

function recorder(response: () => Response = () => ok()) {
  return vi.fn(async (_input: Parameters<typeof fetch>[0], _init?: RequestInit) => response());
}

describe('REST database client', () => {
  it('turns a filter into eq, is.null and in conditions', async () => {
    const fetchImpl = recorder(() => ok([{ id: 'x' }]));
    const db = createRestDb(config, fetchImpl);
    const rows = await db.select('items', { id: 'x', user_id: 'u', deleted_at: null, status: ['queued', 'failed'] }, { columns: 'id,status', limit: 1 });
    expect(rows).toEqual([{ id: 'x' }]);
    const url = new URL(String(fetchImpl.mock.calls[0][0]));
    expect(url.origin + url.pathname).toBe('https://example.supabase.co/rest/v1/items');
    expect(url.searchParams.get('id')).toBe('eq.x');
    expect(url.searchParams.get('user_id')).toBe('eq.u');
    expect(url.searchParams.get('deleted_at')).toBe('is.null');
    expect(url.searchParams.get('status')).toBe('in.("queued","failed")');
    expect(url.searchParams.get('select')).toBe('id,status');
    expect(url.searchParams.get('limit')).toBe('1');
  });

  it('turns "before" and "has a value" into lt and not.is.null', async () => {
    const fetchImpl = recorder();
    await createRestDb(config, fetchImpl).select('items', { card_device_id: { not: null }, created_at: { lt: '2026-12-29T17:00:00.000Z' } });
    const url = new URL(String(fetchImpl.mock.calls[0][0]));
    expect(url.searchParams.get('card_device_id')).toBe('not.is.null');
    expect(url.searchParams.get('created_at')).toBe('lt.2026-12-29T17:00:00.000Z');
  });

  it('sends a new-style secret key on apikey only, and a legacy key as a Bearer token too', async () => {
    const fetchImpl = recorder();
    await createRestDb(config, fetchImpl).select('areas', { user_id: 'u' });
    const headers = new Headers(fetchImpl.mock.calls[0][1]?.headers);
    expect(headers.get('apikey')).toBe('sb_secret_test_key');
    expect(headers.get('authorization')).toBeNull();

    const legacy = recorder();
    await createRestDb({ ...config, serviceKey: 'legacy.jwt.key' }, legacy).select('areas', { user_id: 'u' });
    expect(new Headers(legacy.mock.calls[0][1]?.headers).get('authorization')).toBe('Bearer legacy.jwt.key');
  });

  it('refuses a write with no filter', async () => {
    const db = createRestDb(config, recorder());
    await expect(db.update('items', {}, { status: 'ready' })).rejects.toThrow(/filter/);
    await expect(db.remove('items', {})).rejects.toThrow(/filter/);
  });

  it('skips duplicates on insert when told which columns identify a row', async () => {
    const fetchImpl = recorder(() => new Response(null, { status: 201 }));
    await createRestDb(config, fetchImpl).insert('item_areas', [{ item_id: 'i', area_id: 'a' }], { onConflict: 'item_id,area_id' });
    const [input, init] = fetchImpl.mock.calls[0];
    expect(new URL(String(input)).searchParams.get('on_conflict')).toBe('item_id,area_id');
    expect(new Headers(init?.headers).get('prefer')).toContain('resolution=ignore-duplicates');
    expect(init?.method).toBe('POST');
  });

  it('reports how many rows an update changed', async () => {
    const fetchImpl = recorder(() => ok([{ user_id: 'u' }, { user_id: 'u' }]));
    expect(await createRestDb(config, fetchImpl).update('items', { id: 'x', user_id: 'u' }, { status: 'ready' })).toBe(2);
    expect(fetchImpl.mock.calls[0][1]?.method).toBe('PATCH');
  });

  it('downloads a stored file with the server key', async () => {
    const fetchImpl = recorder(() => new Response(new Uint8Array([7, 8, 9])));
    const bytes = await createRestDb(config, fetchImpl).download('originals', 'u/i/original.jpg');
    expect([...bytes]).toEqual([7, 8, 9]);
    expect(String(fetchImpl.mock.calls[0][0])).toBe('https://example.supabase.co/storage/v1/object/originals/u/i/original.jpg');
  });

  it('names the table and status in an error, never the response body or the key', async () => {
    const fetchImpl = recorder(() => new Response('{"message":"secret detail sb_secret_test_key"}', { status: 500 }));
    const failure = await createRestDb(config, fetchImpl).select('items', { user_id: 'u' }).catch((error: Error) => error);
    expect((failure as Error).message).toBe('select from items failed with 500');
  });
});
