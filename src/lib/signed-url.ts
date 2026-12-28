import { useQuery } from '@tanstack/react-query';

import { queryClient } from '@/lib/query';
import { supabase } from '@/lib/supabase';

// Pictures and files are private to their owner, so the app shows them through links that last an hour.
// The link changes; the file does not, so pictures are cached on the phone under their path.

const LINK_SECONDS = 60 * 60;
export type Bucket = 'originals' | 'derived' | 'covers' | 'audio';
export type Signed = { uri: string; cacheKey: string };

const key = (bucket: Bucket, path: string | null | undefined) => ['signed', bucket, path] as const;
const options = { staleTime: (LINK_SECONDS - 600) * 1000, gcTime: (LINK_SECONDS - 300) * 1000 };

async function sign(bucket: Bucket, path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, LINK_SECONDS);
  if (error) throw error;
  return data.signedUrl;
}

/** A link to one stored file, or null until there is one. */
export function useSignedUrl(bucket: Bucket, path: string | null | undefined): Signed | null {
  const signed = useQuery({ queryKey: key(bucket, path), enabled: Boolean(path), ...options, queryFn: () => sign(bucket, path as string) });
  return signed.data && path ? { uri: signed.data, cacheKey: `${bucket}/${path}` } : null;
}

/** The same link outside a component, e.g. for the share sheet. Null when it cannot be made. */
export async function signedUrl(bucket: Bucket, path: string): Promise<string | null> {
  try {
    return await queryClient.fetchQuery({ queryKey: key(bucket, path), ...options, queryFn: () => sign(bucket, path) });
  } catch {
    return null;
  }
}
