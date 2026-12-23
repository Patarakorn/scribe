// pipeline-ping: proves the Supabase -> SQS -> Lambda -> Supabase round trip (PRD M0).
//
// It writes a job_log row with status "queued" and no user, then puts one ping job on the
// scribe-jobs queue. The ingest Lambda marks the row "done". No user account is involved, so
// only the project's secret key may call it; the gateway's JWT check is off (verify_jwt = false)
// and the check below replaces it.
import { pingJob } from '../_shared/job-message.ts';
import { sendMessage, type SqsConfig } from '../_shared/sqs.ts';

export type PingDeps = {
  env: { get(name: string): string | undefined };
  fetch: typeof fetch;
  now: () => Date;
  uuid: () => string;
};

const json = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

/** Every key that carries the service role: the new secret keys, then the legacy service-role JWT. */
function serverKeys(env: PingDeps['env']): string[] {
  const keys: string[] = [];
  try {
    const named = JSON.parse(env.get('SUPABASE_SECRET_KEYS') ?? '{}') as Record<string, unknown>;
    if (typeof named.default === 'string') keys.push(named.default);
    for (const value of Object.values(named)) {
      if (typeof value === 'string' && !keys.includes(value)) keys.push(value);
    }
  } catch {
    // Not JSON: fall through to the legacy key.
  }
  const legacy = env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) keys.push(legacy);
  return keys.filter((key) => key.length > 0);
}

const encoder = new TextEncoder();

/** Compares digests, so neither the length nor the position of the first difference leaks through timing. */
async function sameSecret(a: string, b: string): Promise<boolean> {
  const [left, right] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(a)),
    crypto.subtle.digest('SHA-256', encoder.encode(b)),
  ]);
  const x = new Uint8Array(left);
  const y = new Uint8Array(right);
  let difference = 0;
  for (let i = 0; i < x.length; i++) difference |= x[i] ^ y[i];
  return difference === 0;
}

async function isServerCaller(request: Request, keys: string[]): Promise<boolean> {
  const presented: string[] = [];
  const apikey = request.headers.get('apikey');
  if (apikey) presented.push(apikey);
  const bearer = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (bearer) presented.push(bearer);

  let allowed = false;
  // No early exit: every presented value is compared with every key.
  for (const candidate of presented) {
    for (const key of keys) {
      if (await sameSecret(candidate, key)) allowed = true;
    }
  }
  return allowed;
}

export async function handlePing(request: Request, deps: PingDeps): Promise<Response> {
  if (request.method !== 'POST') {
    return json({ error: 'method not allowed' }, 405, { Allow: 'POST' });
  }

  const keys = serverKeys(deps.env);
  if (keys.length === 0 || !(await isServerCaller(request, keys))) {
    return json({ error: 'unauthorized' }, 401);
  }

  const supabaseUrl = deps.env.get('SUPABASE_URL');
  const sqs: Partial<SqsConfig> = {
    accessKeyId: deps.env.get('SCRIBE_AWS_ACCESS_KEY_ID'),
    secretAccessKey: deps.env.get('SCRIBE_AWS_SECRET_ACCESS_KEY'),
    region: deps.env.get('SCRIBE_AWS_REGION'),
    queueUrl: deps.env.get('SCRIBE_SQS_QUEUE_URL'),
  };
  if (!supabaseUrl || !sqs.accessKeyId || !sqs.secretAccessKey || !sqs.region || !sqs.queueUrl) {
    // Names only. Values never reach the log.
    const missing = [
      !supabaseUrl && 'SUPABASE_URL',
      !sqs.accessKeyId && 'SCRIBE_AWS_ACCESS_KEY_ID',
      !sqs.secretAccessKey && 'SCRIBE_AWS_SECRET_ACCESS_KEY',
      !sqs.region && 'SCRIBE_AWS_REGION',
      !sqs.queueUrl && 'SCRIBE_SQS_QUEUE_URL',
    ].filter(Boolean);
    console.error('pipeline-ping is missing settings', { missing });
    return json({ error: 'pipeline-ping is not configured' }, 500);
  }

  const serverKey = keys[0];
  const rest = `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/job_log`;
  const restHeaders: Record<string, string> = {
    apikey: serverKey,
    'Content-Type': 'application/json',
    Prefer: 'return=minimal',
  };
  // New keys (sb_secret_...) are not JWTs and go on apikey only. The legacy service-role key is
  // a JWT, and the Data API reads its role from the Bearer token.
  if (!serverKey.startsWith('sb_')) restHeaders.Authorization = `Bearer ${serverKey}`;
  const jobId = deps.uuid();

  // The row exists before the message does, so the worker always finds something to mark done.
  let inserted: Response;
  try {
    inserted = await deps.fetch(rest, {
      method: 'POST',
      headers: restHeaders,
      body: JSON.stringify({ id: jobId, user_id: null, stage: 'ping', status: 'queued' }),
    });
  } catch (error) {
    console.error('job_log insert did not complete', { name: (error as Error).name });
    return json({ error: 'could not record the job' }, 500);
  }
  if (!inserted.ok) {
    await inserted.body?.cancel();
    console.error('job_log insert failed', { status: inserted.status });
    return json({ error: 'could not record the job' }, 500);
  }
  await inserted.body?.cancel();

  try {
    await sendMessage(sqs as SqsConfig, JSON.stringify(pingJob(jobId)), { fetch: deps.fetch, now: deps.now });
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown error';
    console.error('queue send failed', { job_id: jobId, reason });
    try {
      const marked = await deps.fetch(`${rest}?id=eq.${jobId}`, {
        method: 'PATCH',
        headers: restHeaders,
        body: JSON.stringify({ status: 'failed', error: reason.slice(0, 500), finished_at: deps.now().toISOString() }),
      });
      await marked.body?.cancel();
      if (!marked.ok) console.error('could not mark the job failed', { job_id: jobId, status: marked.status });
    } catch (patchError) {
      console.error('could not mark the job failed', { job_id: jobId, name: (patchError as Error).name });
    }
    return json({ error: 'could not queue the job', job_id: jobId }, 502);
  }

  return json({ job_id: jobId }, 202);
}
