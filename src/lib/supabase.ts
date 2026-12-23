import { createClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';

import { chunkedStorage } from '@/lib/session-storage-logic';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabasePublishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!supabaseUrl || !supabasePublishableKey) {
  throw new Error(
    'Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY. Copy .env.example to .env.local and fill them in.',
  );
}

// The session lives in the iOS keychain (PRD 3.4). It must be readable after a restart before the
// phone is first unlocked, because background work refreshes the token then.
const keychain = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };

const sessionStorage = chunkedStorage({
  getItem: (key) => SecureStore.getItemAsync(key, keychain),
  setItem: (key, value) => SecureStore.setItemAsync(key, value, keychain),
  removeItem: (key) => SecureStore.deleteItemAsync(key, keychain),
});

export const supabase = createClient(supabaseUrl, supabasePublishableKey, {
  auth: {
    storage: sessionStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});
