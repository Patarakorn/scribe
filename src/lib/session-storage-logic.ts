// Splits one long value across several small entries.
// The iOS keychain has historically refused values above about 2048 bytes, and a Supabase session can be larger.

export type KeyValueStore = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

/** 640 characters stay under 2048 bytes even if every character takes three bytes in UTF-8. */
export const CHUNK_SIZE = 640;

const countKey = (key: string) => `${key}.n`;
const chunkKey = (key: string, index: number) => `${key}.${index}`;

export function chunkedStorage(store: KeyValueStore): KeyValueStore {
  async function storedCount(key: string): Promise<number> {
    const raw = await store.getItem(countKey(key));
    const count = raw === null ? 0 : Number.parseInt(raw, 10);
    return Number.isInteger(count) && count > 0 ? count : 0;
  }

  async function removeChunks(key: string, from: number, to: number) {
    for (let index = from; index < to; index += 1) await store.removeItem(chunkKey(key, index));
  }

  return {
    async getItem(key) {
      const count = await storedCount(key);
      if (count === 0) return null;
      const parts: string[] = [];
      for (let index = 0; index < count; index += 1) {
        const part = await store.getItem(chunkKey(key, index));
        if (part === null) return null;
        parts.push(part);
      }
      return parts.join('');
    },

    async setItem(key, value) {
      const previous = await storedCount(key);
      const count = Math.max(1, Math.ceil(value.length / CHUNK_SIZE));
      for (let index = 0; index < count; index += 1) {
        await store.setItem(chunkKey(key, index), value.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE));
      }
      await store.setItem(countKey(key), String(count));
      await removeChunks(key, count, previous);
    },

    async removeItem(key) {
      const count = await storedCount(key);
      await store.removeItem(countKey(key));
      await removeChunks(key, 0, count);
    },
  };
}
