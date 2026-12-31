import { createMMKV } from 'react-native-mmkv';

/**
 * Fast key-value storage on the phone (PRD 3.4): the query cache, the capture outbox and the
 * journal of recordings not yet on the server.
 * Nothing secret goes here; the session lives in the keychain.
 */
export const storage = createMMKV({ id: 'scribe' });

export const storageKeys = {
  queryCache: 'query-cache',
  outbox: (userId: string) => `outbox:${userId}`,
  recordings: (userId: string) => `recordings:${userId}`,
  /** Photos saved together that are still to be made into one save (M13). */
  together: (userId: string) => `together:${userId}`,
  /** Things added to a save that the server has still to be asked about (M14). */
  adds: (userId: string) => `adds:${userId}`,
};
