// The recordings this phone still owes the server, kept in fast storage and rewritten at every
// change: the one being made, and any that were stopped while there was no connection. After the
// app is killed this is what says which audio files are whole (PRD 8.2).
import type { Journal } from '@/lib/recorder/recorder-logic';
import { storage, storageKeys } from '@/lib/storage';

let userId: string | null = null;
let list: Journal[] = [];
const listeners = new Set<() => void>();

function parse(text: string | undefined): Journal[] {
  if (!text) return [];
  try {
    const value: unknown = JSON.parse(text);
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is Journal => {
      const journal = entry as Partial<Journal> | null;
      return Boolean(journal && typeof journal.id === 'string' && typeof journal.title === 'string' && Array.isArray(journal.parts) && Array.isArray(journal.notes) && journal.sync);
    });
  } catch {
    return [];
  }
}

function persist() {
  if (userId) storage.set(storageKeys.recordings(userId), JSON.stringify(list));
  listeners.forEach((listener) => listener());
}

export const journals = {
  open(forUser: string) {
    userId = forUser;
    list = parse(storage.getString(storageKeys.recordings(forUser)));
  },

  close() {
    userId = null;
    list = [];
  },

  owner: (): string | null => userId,
  all: (): readonly Journal[] => list,
  get: (id: string): Journal | undefined => list.find((journal) => journal.id === id),

  put(journal: Journal) {
    list = list.some((entry) => entry.id === journal.id) ? list.map((entry) => (entry.id === journal.id ? journal : entry)) : [...list, journal];
    persist();
  },

  /** Changes one journal and returns it as it now is, or null when it is no longer kept. */
  change(id: string, change: (journal: Journal) => Journal): Journal | null {
    const before = journals.get(id);
    if (!before) return null;
    const after = change(before);
    journals.put(after);
    return after;
  },

  drop(id: string) {
    if (!list.some((journal) => journal.id === id)) return;
    list = list.filter((journal) => journal.id !== id);
    persist();
  },

  onChange(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
