// account: "Delete account and data" and its Undo (PRD 14, Profile · Account).
//
//   leave  stamps the caller's profile with the moment they asked and queues the job that
//          removes the account once the Undo has had its time (workers/src/pipeline/account.ts).
//   keep   takes the stamp off. The job then finds nothing to do.
//
// The person is whoever Auth says the token belongs to; nothing in the body can name anyone
// else. The profile is written with the server key because the app may not write that column
// (it could otherwise clear another device's request, or stamp without a job behind it). The
// stamp goes on before the job is queued, so the worker never meets a job with no stamp yet,
// and comes off again if the job cannot be queued.
import { accountJob } from '../_shared/job-message.ts';
import { callerKind } from '../_shared/caller.ts';
import { restClient } from '../_shared/rest.ts';
import { firstKey, isLocalUrl } from '../_shared/settings.ts';
import { sendMessage, type SqsConfig } from '../_shared/sqs.ts';

export type AccountDeps = {
  env: { get(name: string): string | undefined };
  fetch: typeof fetch;
  now: () => Date;
  uuid: () => string;
};

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

type Settings = { supabaseUrl: string; serverKey: string; publishableKey: string; queue: { mode: 'local' } | { mode: 'sqs'; config: SqsConfig } };

function loadSettings(env: AccountDeps['env'], request: Request): Settings | { missing: string[] } {
  const supabaseUrl = env.get('SUPABASE_URL')?.replace(/\/+$/, '');
  const serverKey = firstKey(env.get('SUPABASE_SECRET_KEYS')) ?? env.get('SUPABASE_SERVICE_ROLE_KEY');
  const publishableKey = firstKey(env.get('SUPABASE_PUBLISHABLE_KEYS')) ?? env.get('SUPABASE_ANON_KEY') ?? request.headers.get('apikey') ?? undefined;
  // The stand-in for the queue exists for this machine only. On a hosted project the switch does nothing.
  const localQueue = isLocalUrl(supabaseUrl) && env.get('SCRIBE_QUEUE_MODE') === 'local';
  const sqs: Partial<SqsConfig> = {
    accessKeyId: env.get('SCRIBE_AWS_ACCESS_KEY_ID'),
    secretAccessKey: env.get('SCRIBE_AWS_SECRET_ACCESS_KEY'),
    region: env.get('SCRIBE_AWS_REGION'),
    queueUrl: env.get('SCRIBE_SQS_QUEUE_URL'),
  };
  const missing = [
    !supabaseUrl && 'SUPABASE_URL',
    !serverKey && 'SUPABASE_SECRET_KEYS',
    !publishableKey && 'SUPABASE_PUBLISHABLE_KEYS',
    !localQueue && !sqs.accessKeyId && 'SCRIBE_AWS_ACCESS_KEY_ID',
    !localQueue && !sqs.secretAccessKey && 'SCRIBE_AWS_SECRET_ACCESS_KEY',
    !localQueue && !sqs.region && 'SCRIBE_AWS_REGION',
    !localQueue && !sqs.queueUrl && 'SCRIBE_SQS_QUEUE_URL',
  ].filter((name): name is string => typeof name === 'string');
  if (missing.length > 0) return { missing };
  return { supabaseUrl: supabaseUrl!, serverKey: serverKey!, publishableKey: publishableKey!, queue: localQueue ? { mode: 'local' } : { mode: 'sqs', config: sqs as SqsConfig } };
}

export async function handleAccount(request: Request, deps: AccountDeps): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405, { Allow: 'POST' });
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return json({ error: 'unauthorized' }, 401);

  const settings = loadSettings(deps.env, request);
  if ('missing' in settings) {
    // Names only. Values never reach the log.
    console.error('account is missing settings', { missing: settings.missing });
    return json({ error: 'account is not configured' }, 500);
  }

  // The platform's JWT check lets a project key through as well as a session. Auth decides who this is.
  // Whose session it is, the app's own or one of an app the person connected, is asked beside it.
  const kind = callerKind(settings, deps.fetch, token);
  let userId: unknown;
  try {
    const who = await deps.fetch(`${settings.supabaseUrl}/auth/v1/user`, { headers: { apikey: settings.publishableKey, Authorization: `Bearer ${token}` } });
    if (who.ok) userId = ((await who.json()) as { id?: unknown }).id;
    else await who.body?.cancel();
  } catch (error) {
    console.error('could not reach Auth', { name: (error as Error).name });
    return json({ error: 'try again' }, 503);
  }
  if (typeof userId !== 'string' || !/^[0-9a-f-]{36}$/i.test(userId)) return json({ error: 'unauthorized' }, 401);
  // Auth says the same of a token its OAuth server gave to an app the person connected. Such an
  // app reads through `mcp` and does nothing else (_shared/caller.ts).
  const whose = await kind;
  if (whose === null) return json({ error: 'try again' }, 503);
  if (whose !== 'person') return json({ error: 'forbidden' }, 403);

  let action: unknown;
  try {
    const raw = await request.text();
    if (raw.length > 1000) return json({ error: 'invalid request' }, 400);
    action = (JSON.parse(raw) as { action?: unknown } | null)?.action;
  } catch {
    return json({ error: 'invalid request' }, 400);
  }
  if (action !== 'leave' && action !== 'keep') return json({ error: 'invalid request' }, 400);

  const server = restClient(settings, deps.fetch, 'server');
  const mine = `profiles?id=eq.${userId}`;

  if (action === 'keep') {
    const kept = await server.update(mine, { delete_requested_at: null });
    if (!kept.ok) {
      console.error('could not keep the account', { status: kept.status });
      return json({ error: 'try again' }, 503);
    }
    return json({ status: 'kept' });
  }

  const requestedAt = deps.now().toISOString();
  const stamped = await server.update(mine, { delete_requested_at: requestedAt }, true);
  if (!stamped.ok || stamped.rows.length !== 1) {
    console.error('could not stamp the account', { status: stamped.status });
    return json({ error: 'try again' }, 503);
  }

  // The job's row names the person so it can be found; the worker takes the name off just
  // before the account goes, so the row outlives it as the record that it ran.
  const jobId = deps.uuid();
  const recorded = await server.insert('job_log', { id: jobId, user_id: userId, stage: 'account', status: 'queued' });
  let reason = recorded.ok ? null : `job_log insert failed with ${recorded.status}`;
  if (!reason && settings.queue.mode === 'sqs') {
    try {
      await sendMessage(settings.queue.config, JSON.stringify(accountJob(jobId, userId, requestedAt)), { fetch: deps.fetch, now: deps.now });
    } catch (error) {
      reason = error instanceof Error ? error.message : 'queue send failed';
    }
  }
  if (reason) {
    console.error('could not queue the job', { stage: 'account', job_id: jobId, reason });
    // Nothing will come for this request, so the account is as it was: only this stamp is taken off.
    const undone = await server.update(`${mine}&delete_requested_at=eq.${encodeURIComponent(requestedAt)}`, { delete_requested_at: null });
    if (!undone.ok) console.error('could not take the stamp off again', { status: undone.status });
    if (recorded.ok) await server.update(`job_log?id=eq.${jobId}`, { status: 'failed', error: reason.slice(0, 500), finished_at: deps.now().toISOString() });
    return json({ error: 'try again' }, 503);
  }
  return json({ status: 'leaving', requested_at: requestedAt });
}
