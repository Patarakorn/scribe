import { BUCKET_DERIVED, BUCKET_ORIGINALS, storagePaths, type CaptureRequest, type CaptureResponse } from '@scribe/shared/capture';

import type { CaptureFile } from '@/lib/capture-logic';
import { readBytes } from '@/lib/files';
import { supabase } from '@/lib/supabase';

const FUNCTION_URL = `${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/capture`;
const PUBLISHABLE_KEY = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const TIMEOUT_MS = 20_000;

/** `status` is the HTTP status, or null when the server could not be reached. */
export type Sent<T> = { ok: true; data: T } | { ok: false; status: number | null; code?: string };

/** Calls the `capture` Edge Function as the signed-in person. */
export async function callCapture<T = CaptureResponse>(body: CaptureRequest): Promise<Sent<T>> {
  const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
  const token = data.session?.access_token;
  if (!token) return { ok: false, status: 401 };

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(FUNCTION_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: abort.signal,
    });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const code = payload && typeof payload === 'object' && 'error' in payload ? String((payload as { error: unknown }).error) : undefined;
      return { ok: false, status: response.status, code };
    }
    return { ok: true, data: payload as T };
  } catch {
    return { ok: false, status: null };
  } finally {
    clearTimeout(timer);
  }
}

function uploadStatus(error: unknown): number | null {
  const value = error as { status?: unknown; statusCode?: unknown } | null;
  const status = Number(value?.status ?? value?.statusCode);
  return Number.isFinite(status) && status > 0 ? status : null;
}

/**
 * Puts the original, and the thumbnail when there is one, in the person's own storage folder.
 * Writing over a file that is already there is allowed, so sending twice is harmless.
 */
export async function uploadFiles(userId: string, itemId: string, file: CaptureFile): Promise<Sent<null>> {
  const paths = storagePaths(userId, itemId, file.mime);
  try {
    const jobs = [
      supabase.storage.from(BUCKET_ORIGINALS).upload(paths.original, await readBytes(file.uri), { contentType: file.mime, upsert: true }),
    ];
    if (paths.thumb && file.thumbUri) {
      jobs.push(supabase.storage.from(BUCKET_DERIVED).upload(paths.thumb, await readBytes(file.thumbUri), { contentType: 'image/jpeg', upsert: true }));
    }
    const results = await Promise.all(jobs);
    const failed = results.find((result) => result.error);
    return failed ? { ok: false, status: uploadStatus(failed.error) } : { ok: true, data: null };
  } catch {
    return { ok: false, status: null };
  }
}
