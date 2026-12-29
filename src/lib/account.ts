// "Delete account and data": the calls to the `account` function, the note kept on the phone
// while the Undo is on offer, and the clearing of everything Scribe holds on this phone.
import { Image } from 'expo-image';

import { parseLeaving, serializeLeaving, type Leaving } from '@/lib/account-logic';
import { clearAlerts } from '@/lib/alerts';
import { discardEverything } from '@/lib/files';
import { clearCache } from '@/lib/query';
import { deleteAllRecordings } from '@/lib/recorder/mic';
import { wipeShareAccess } from '@/lib/share';
import { storage } from '@/lib/storage';
import { supabase } from '@/lib/supabase';

const FUNCTION_URL = `${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/account`;
const PUBLISHABLE_KEY = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
/** Short, so an Undo that cannot get through is known while the server is still waiting. */
const TIMEOUT_MS = 5000;
const LEAVING_KEY = 'account:leaving';

async function call(action: 'leave' | 'keep'): Promise<Record<string, unknown> | null> {
  const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
  const token = data.session?.access_token;
  if (!token) return null;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(FUNCTION_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action }),
      signal: abort.signal,
    });
    if (!response.ok) return null;
    return (await response.json().catch(() => null)) as Record<string, unknown> | null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Asks the server to remove the account. Resolves to the moment it wrote down, or null when it could not be asked. */
export async function requestLeave(): Promise<string | null> {
  const answer = await call('leave');
  return answer?.status === 'leaving' && typeof answer.requested_at === 'string' ? answer.requested_at : null;
}

/** Undo: the account stays. True once the server has said so. */
export async function requestKeep(): Promise<boolean> {
  return (await call('keep'))?.status === 'kept';
}

export const readLeaving = (): Leaving | null => parseLeaving(storage.getString(LEAVING_KEY));
export const writeLeaving = (marker: Leaving) => storage.set(LEAVING_KEY, serializeLeaving(marker));
export const forgetLeaving = () => void storage.remove(LEAVING_KEY);

/** When the account that just signed in asked to leave, or null when it never did. */
export async function askedToLeave(userId: string): Promise<string | null> {
  const { data } = await supabase.from('profiles').select('delete_requested_at').eq('id', userId).maybeSingle();
  return (data as { delete_requested_at?: string | null } | null)?.delete_requested_at ?? null;
}

/**
 * Clears what Scribe keeps on this phone: the saved library, captures and recordings not yet
 * sent, their files and pictures, waiting alerts and the share card's access. The note that an
 * account is leaving goes last, so a clearing that was cut short is finished at the next launch.
 */
export function wipeLocal() {
  discardEverything();
  deleteAllRecordings();
  wipeShareAccess();
  clearAlerts();
  clearCache();
  void Image.clearMemoryCache().catch(() => false);
  void Image.clearDiskCache().catch(() => false);
  storage.clearAll();
}
