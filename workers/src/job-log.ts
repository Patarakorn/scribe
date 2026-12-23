// Writes back to Supabase over HTTPS with the secret key (PRD 3.5). No SDK: one PATCH.

export type SupabaseConfig = { supabaseUrl: string; serviceKey: string };

/**
 * Marks a queued job done. The status filter makes it idempotent: a replayed step matches no
 * row and changes nothing, so finished_at keeps the time of the first run.
 */
export async function markJobDone(
  jobId: string,
  finishedAt: string,
  config: SupabaseConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const url = `${config.supabaseUrl}/rest/v1/job_log?id=eq.${jobId}&status=eq.queued`;
  const response = await fetchImpl(url, {
    method: 'PATCH',
    headers: {
      apikey: config.serviceKey,
      Authorization: `Bearer ${config.serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify({ status: 'done', finished_at: finishedAt }),
  });
  if (!response.ok) {
    throw new Error(`job_log update failed with ${response.status}`);
  }
}
