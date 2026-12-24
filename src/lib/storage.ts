import { createMMKV } from 'react-native-mmkv';

/**
 * Fast key-value storage on the phone (PRD 3.4): the query cache and the capture outbox.
 * Nothing secret goes here; the session lives in the keychain.
 */
export const storage = createMMKV({ id: 'scribe' });

export const storageKeys = {
  queryCache: 'query-cache',
  outbox: (userId: string) => `outbox:${userId}`,
};
