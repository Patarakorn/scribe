import { describe, expect, it } from 'vitest';

import { CHUNK_SIZE, chunkedStorage, type KeyValueStore } from '@/lib/session-storage-logic';

function memoryStore() {
  const data = new Map<string, string>();
  const store: KeyValueStore = {
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => {
      if (value.length > CHUNK_SIZE) throw new Error(`value for ${key} is over the per-entry limit`);
      data.set(key, value);
    },
    removeItem: async (key) => {
      data.delete(key);
    },
  };
  return { data, store };
}

describe('chunkedStorage', () => {
  it('round-trips a short value in one entry', async () => {
    const { data, store } = memoryStore();
    const storage = chunkedStorage(store);
    await storage.setItem('session', 'abc');
    expect(await storage.getItem('session')).toBe('abc');
    expect(data.size).toBe(2); // the count and one chunk
  });

  it('splits a value larger than one entry and puts it back together', async () => {
    const { data, store } = memoryStore();
    const storage = chunkedStorage(store);
    const long = 'x'.repeat(CHUNK_SIZE * 2 + 17) + 'end';
    await storage.setItem('session', long);
    expect(await storage.getItem('session')).toBe(long);
    expect([...data.values()].every((value) => value.length <= CHUNK_SIZE)).toBe(true);
  });

  it('returns null when nothing is stored', async () => {
    const storage = chunkedStorage(memoryStore().store);
    expect(await storage.getItem('session')).toBeNull();
  });

  it('removes every chunk', async () => {
    const { data, store } = memoryStore();
    const storage = chunkedStorage(store);
    await storage.setItem('session', 'y'.repeat(CHUNK_SIZE * 3));
    await storage.removeItem('session');
    expect(data.size).toBe(0);
    expect(await storage.getItem('session')).toBeNull();
  });

  it('drops leftover chunks when a shorter value replaces a longer one', async () => {
    const { data, store } = memoryStore();
    const storage = chunkedStorage(store);
    await storage.setItem('session', 'z'.repeat(CHUNK_SIZE * 3));
    await storage.setItem('session', 'short');
    expect(await storage.getItem('session')).toBe('short');
    expect(data.size).toBe(2);
  });

  it('returns null instead of a partial value when a chunk is missing', async () => {
    const { data, store } = memoryStore();
    const storage = chunkedStorage(store);
    await storage.setItem('session', 'q'.repeat(CHUNK_SIZE * 2));
    data.delete('session.1');
    expect(await storage.getItem('session')).toBeNull();
  });

  it('keeps keys apart', async () => {
    const storage = chunkedStorage(memoryStore().store);
    await storage.setItem('a', '1');
    await storage.setItem('b', '2');
    expect(await storage.getItem('a')).toBe('1');
    expect(await storage.getItem('b')).toBe('2');
  });
});
