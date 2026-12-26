import { createSyncStoragePersister } from '@tanstack/query-sync-storage-persister';
import { QueryClient } from '@tanstack/react-query';
import type { PersistQueryClientOptions } from '@tanstack/react-query-persist-client';

import { storage, storageKeys } from '@/lib/storage';

const DAY = 24 * 60 * 60 * 1000;

// One client for the app. What the Areas screens show is kept on the phone, so the app opens with
// the last known library and works without a connection (PRD 3.4).
export const queryClient = new QueryClient({
  defaultOptions: {
    // Kept in memory as long as it may be restored from the phone.
    queries: { staleTime: 30_000, retry: 1, gcTime: 7 * DAY },
  },
});

const persister = createSyncStoragePersister({
  key: storageKeys.queryCache,
  storage: {
    getItem: (key) => storage.getString(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => void storage.remove(key),
  },
});

/** Only these are worth keeping between launches. Signed picture links, for one, expire. */
const KEPT = new Set(['library', 'profile', 'counts', 'reminders']);

export const persistOptions: Omit<PersistQueryClientOptions, 'queryClient'> = {
  persister,
  maxAge: 7 * DAY,
  // Change this when the shape of a kept query changes: the old cache is then thrown away.
  buster: 'm4',
  dehydrateOptions: {
    shouldDehydrateQuery: (query) => query.state.status === 'success' && KEPT.has(String(query.queryKey[0])),
  },
};

/** Sign-out: nothing from one account may be shown to the next, in memory or on the phone. */
export function clearCache() {
  queryClient.clear();
  void persister.removeClient();
}
