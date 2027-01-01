// capture: every save from the app starts here (PRD 3.4, 10.2).
//
//   create    save the item, run triage, file it, suggest a reminder, queue text saves
//   uploaded  the original file is in Storage: queue the save for the pipeline
//   retry     a failed save goes back in the queue
//   rewrite   "Your context" changed: save the note and write the article again (M2)
//   cover     Regenerate cover: paint new pictures for an Area, up to the daily limit (M2)
//   refile    an Area was deleted: file the saves it left with no Area (M2)
//   share_settle  the share card's two seconds ran out: its Areas and note (M5)
//   record_start  the recorder opened: the save exists, as a recording in progress (M6)
//   segment       one minute of audio is in Storage: note it and queue its transcription (M6)
//   record_stop   Stop and save: close the recording, file it and queue the whole read (M6)
//   retranscribe  "Transcribe again", while the audio is kept (M6)
//   relation      Combine or Link accepted, or undone (M7, relations.ts)
//   memory        a new fact or goal, with the emoji Scribe picks (M7, memory.ts)
//   tag_reminder  a reminder typed by hand: the goal it helps (M7, memory.ts)
//   correction    a correction was just made: one fact to offer, never saved here (M7, memory.ts)
//   combine       saves the person put together: photos saved with one context, or a save added to another (M13, relations.ts)
//   moved         the person moved a filed save: its reminders follow it (M13, moved.ts)
//   apart         photos saved as one that the server would not combine are saves of their own again (M13, apart.ts)
//   reminder_spoken  the Reminder tile: every reminder in what was said, made at once (M18, spoken.ts)
//   revision_undo Undo on Ask's Edited card: the save's words as they were before that edit (M18)
//
// Who the caller is comes from Supabase Auth, never from the request body. Everything the
// caller could do from the app (items, Areas, reminders) is written with the caller's own token,
// so row-level security applies here too. The server key is used for the two things the app has
// no right to write: the job log and the daily usage counter.
//
// The share card has no session (it runs outside the app). It sends the phone's capture token
// instead (PRD 3.7): the database keeps only the token's hash, the token names its owner, and
// it is good for saving a link or a picture and settling that save, nothing else. With no
// session there is no row-level security to lean on, so that path goes through `ownerClient`,
// which adds the owner to every read and write.
//
// A picture from the card (M15) is one JPEG with its thumbnail in the request. The card cannot
// upload to Storage (the policies there are for a signed-in person), so the server keeps the
// thumbnail itself and signs one upload address: for that picture's own path under its owner's
// folder, never over a file that is there. (Storage lets such an address be used for two hours
// for as long as nothing is at the path.) `uploaded` from the card is heard only for a picture
// saved in the last few minutes. See `cardPicture` for exactly what is let through.
//
// What a token reaches (after M15's first review). A save the card makes is marked with the
// phone it came from (`items.card_device_id`), and a token reads, finishes and settles only
// saves with its own phone's mark: not a save the app made, not another phone's, not one that
// was deleted. A token's capture is counted on the day where the person lives (the stored time
// zone, which a token never changes) and is dated by the server's clock when the request's date
// is not near it. A card's picture is counted before it is saved, so a save over the day's limit
// never exists for a second request to find; its thumbnail must be a small whole JPEG.
//
// With M14. A token never sends `joins`, `combine`, `apart`, an Undo that names pages, or a
// voice note: what the card saves is a save of its own, never added to one. A card's save the
// person has since added to in the app is a page from that moment, and the token no longer
// settles it; it may still say its file is there, which only queues the read the new save waits for.
//
// Nothing a person saved is logged: log lines carry ids, statuses and setting names only.
import { areaNameKey, findSimilarArea } from '../_shared/shared/areas.ts';
import { coverJob, ingestJob, reindexJob, retranscribeJob, rewriteJob, segmentJob } from '../_shared/job-message.ts';
import {
  CaptureRequest,
  type CaptureCreate,
  type CaptureRecordSegment,
  type CaptureRecordStart,
  type CaptureRecordStop,
  type CaptureReminder,
  type CaptureShareSettle,
  BUCKET_DERIVED,
  BUCKET_ORIGINALS,
  MAX_THUMB_SIDE,
  storagePaths,
} from '../_shared/shared/capture.ts';
import { bareUrl } from '../_shared/shared/chat.ts';
import { COVER_CLAIM_STALE_MS, COVER_DAILY_LIMIT, COVER_LIMIT_MESSAGE } from '../_shared/shared/covers.ts';
import { localDate } from '../_shared/shared/dates.ts';
import { applyTextEdits, editsFit, type TextEdits } from '../_shared/shared/edits.ts';
import { fakeRefileRaw, fakeTriageRaw } from '../_shared/shared/fake-ai.ts';
import { fakeLinkTitle } from '../_shared/shared/fake-links.ts';
import { type Link, parseLink } from '../_shared/shared/links.ts';
import { WRITEUP_COLUMNS, writeupDigest, writeupOf } from '../_shared/shared/writeup-edit.ts';
import type { ItemType } from '../_shared/shared/items.ts';
import { smallJpeg } from '../_shared/shared/jpeg.ts';
import { MODELS } from '../_shared/shared/models.ts';
import { respondJson } from '../_shared/shared/openai.ts';
import { languageOf } from '../_shared/shared/language.ts';
import { type AreaCorrection, triagePrompt, weekdayName } from '../_shared/shared/prompts.ts';
import { audioDeleteAfterFor, audioPath, BUCKET_AUDIO } from '../_shared/shared/recording.ts';
import { planRefile, REFILE_JSON_SCHEMA, refilePrompt, type RefileSave } from '../_shared/shared/refile.ts';
import { draftToRow } from '../_shared/shared/reminder-draft.ts';
import { isDuplicateReminder, MAX_KNOWN_REMINDERS } from '../_shared/shared/reminder-duplicates.ts';
import { type AreaRef, confidentAreaIds, normalizeTriage, TRIAGE_JSON_SCHEMA, TriageResult } from '../_shared/shared/triage.ts';
import { CAPTURES_PER_DAY, type CaptureLimit, RECORDING_SECONDS_PER_DAY } from '../_shared/shared/usage.ts';
import { callerKind } from '../_shared/caller.ts';
import { firstKey, isLocalUrl } from '../_shared/settings.ts';
import { sendMessage, type SqsConfig } from '../_shared/sqs.ts';
import { correction as factFromCorrection, memory, tagReminder } from './memory.ts';
import { apart, insideGuide } from './apart.ts';
import { moved } from './moved.ts';
import { spokenReminders } from './spoken.ts';
import { userLanguage } from './language.ts';
import { combineNow, relation } from './relations.ts';

export type CaptureDeps = {
  env: { get(name: string): string | undefined };
  fetch: typeof fetch;
  now: () => Date;
  uuid: () => string;
  /** How long the card may wait for triage. The save is returned without it after this. */
  triageTimeoutMs?: number;
};

const TRIAGE_TIMEOUT_MS = 4000;
/** A link's title helps file it, but the card does not wait long for it. */
const PREVIEW_TIMEOUT_MS = 1500;
/** The share card settles its save two seconds after making it; a share kept offline, when Scribe next opens. */
const SETTLE_WINDOW_MS = 10 * 60_000;
/** How far from the server's clock a token may date a save: a day back (a phone's clock set wrong), ten minutes ahead. */
const CARD_DATE_BACK_MS = 24 * 60 * 60_000;
const CARD_DATE_AHEAD_MS = 10 * 60_000;
const CAPTURE_TOKEN = /^[A-Za-z0-9_-]{32,128}$/;
/** Re-filing reads a whole Area's titles in one call, so it may take longer than one triage. */
const REFILE_TIMEOUT_MS = 20_000;
const MAX_BODY_CHARS = 1_000_000;
/** What the person told Scribe about themselves (Profile), for triage to file by. */
const FACTS = 'memory_facts?select=text&active=is.true&order=created_at.asc&limit=20';
/**
 * The reminders the person has, open or only suggested, newest first (M18): triage is shown their
 * titles so it suggests none of them again, and a suggestion that repeats one is dropped here.
 */
export const KNOWN_REMINDERS = `reminders?select=id,title,source_item_id&status=in.(open,suggested)&deleted_at=is.null&order=created_at.desc&limit=${MAX_KNOWN_REMINDERS}`;
/** The titles of those rows, leaving out the ones that came from `except` (the save being read again). */
export const reminderTitles = (rows: readonly Record<string, unknown>[], except?: string) =>
  rows.filter((row) => !except || row.source_item_id !== except).map((row) => String(row.title ?? '')).filter(Boolean);
/** What triage suggested, unless it repeats or nearly repeats a reminder the person has. */
export const unlessKnown = (result: TriageResult | null, known: readonly string[]): TriageResult | null =>
  result?.reminder && isDuplicateReminder(result.reminder.title, known) ? { ...result, reminder: null } : result;
const factTexts = (rows: Row[]) => rows.map((row) => String(row.text ?? '')).filter(Boolean);
/** Shown on the failed row's detail line later; the row itself says "Couldn’t read this". */
/** What the model is shown of an Area: its name, its emoji and what it holds (M13). */
export const AREA_REF = 'id,name,emoji,summary';
export const areaRef = (area: Row): AreaRef => ({ id: String(area.id), name: String(area.name), emoji: String(area.emoji ?? '📁'), summary: typeof area.summary === 'string' ? area.summary : null });

const FAILED = 'Something went wrong while reading this.';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

type Settings = {
  supabaseUrl: string;
  serverKey: string;
  publishableKey: string;
  queue: { mode: 'local' } | { mode: 'sqs'; config: SqsConfig };
  ai: { mode: 'fake' } | { mode: 'openai'; apiKey: string };
};

function loadSettings(env: CaptureDeps['env'], request: Request): Settings | { missing: string[] } {
  const supabaseUrl = env.get('SUPABASE_URL')?.replace(/\/+$/, '');
  const serverKey = firstKey(env.get('SUPABASE_SECRET_KEYS')) ?? env.get('SUPABASE_SERVICE_ROLE_KEY');
  const publishableKey = firstKey(env.get('SUPABASE_PUBLISHABLE_KEYS')) ?? env.get('SUPABASE_ANON_KEY') ?? request.headers.get('apikey') ?? undefined;

  const local = isLocalUrl(supabaseUrl);
  // The stand-ins exist for this machine only. On a hosted project the switches do nothing.
  const fakeAi = local && env.get('SCRIBE_AI') === 'fake';
  const localQueue = local && env.get('SCRIBE_QUEUE_MODE') === 'local';

  const sqs: Partial<SqsConfig> = {
    accessKeyId: env.get('SCRIBE_AWS_ACCESS_KEY_ID'),
    secretAccessKey: env.get('SCRIBE_AWS_SECRET_ACCESS_KEY'),
    region: env.get('SCRIBE_AWS_REGION'),
    queueUrl: env.get('SCRIBE_SQS_QUEUE_URL'),
  };
  const openaiKey = env.get('OPENAI_API_KEY');

  const missing = [
    !supabaseUrl && 'SUPABASE_URL',
    !serverKey && 'SUPABASE_SECRET_KEYS',
    !publishableKey && 'SUPABASE_PUBLISHABLE_KEYS',
    !fakeAi && !openaiKey && 'OPENAI_API_KEY',
    !localQueue && !sqs.accessKeyId && 'SCRIBE_AWS_ACCESS_KEY_ID',
    !localQueue && !sqs.secretAccessKey && 'SCRIBE_AWS_SECRET_ACCESS_KEY',
    !localQueue && !sqs.region && 'SCRIBE_AWS_REGION',
    !localQueue && !sqs.queueUrl && 'SCRIBE_SQS_QUEUE_URL',
  ].filter((name): name is string => typeof name === 'string');
  if (missing.length > 0) return { missing };

  return {
    supabaseUrl: supabaseUrl!,
    serverKey: serverKey!,
    publishableKey: publishableKey!,
    queue: localQueue ? { mode: 'local' } : { mode: 'sqs', config: sqs as SqsConfig },
    ai: fakeAi ? { mode: 'fake' } : { mode: 'openai', apiKey: openaiKey! },
  };
}

type Row = Record<string, unknown>;

/** A small Data API client bound to one identity: the caller, or the server. */
function restClient(settings: Settings, fetchImpl: typeof fetch, identity: { token: string } | 'server') {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (identity === 'server') {
    headers.apikey = settings.serverKey;
    // New keys (sb_secret_...) are not JWTs and go on apikey only; the legacy key is also the Bearer token.
    if (!settings.serverKey.startsWith('sb_')) headers.Authorization = `Bearer ${settings.serverKey}`;
  } else {
    headers.apikey = settings.publishableKey;
    headers.Authorization = `Bearer ${identity.token}`;
  }
  const base = `${settings.supabaseUrl}/rest/v1/`;

  const call = async (method: string, path: string, body?: unknown, prefer?: string): Promise<{ ok: boolean; status: number; rows: Row[]; data: unknown }> => {
    const response = await fetchImpl(base + path, {
      method,
      headers: prefer ? { ...headers, Prefer: prefer } : headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let rows: Row[] = [];
    let data: unknown = null;
    if (response.ok && response.status !== 204) {
      try {
        const parsed = await response.json();
        data = parsed;
        if (Array.isArray(parsed)) rows = parsed as Row[];
      } catch {
        // An empty body on success is fine.
      }
    } else {
      await response.body?.cancel();
    }
    return { ok: response.ok, status: response.status, rows, data };
  };

  return {
    headers,
    select: (path: string) => call('GET', path),
    insert: (table: string, rows: Row | Row[], options: { ignoreDuplicates?: string; returning?: boolean } = {}) =>
      call(
        'POST',
        options.ignoreDuplicates ? `${table}?on_conflict=${options.ignoreDuplicates}` : table,
        rows,
        [options.ignoreDuplicates && 'resolution=ignore-duplicates', options.returning ? 'return=representation' : 'return=minimal'].filter(Boolean).join(','),
      ),
    update: (path: string, patch: Row, returning = false) => call('PATCH', path, patch, returning ? 'return=representation' : 'return=minimal'),
    remove: (path: string) => call('DELETE', path),
    rpc: (name: string, args: Row) => call('POST', `rpc/${name}`, args),
  };
}

type Rest = ReturnType<typeof restClient>;

/**
 * The server's client, narrowed to one person. The capture-token path has no session, so
 * row-level security cannot scope it: every read, change and delete here carries the owner's
 * id, and a row for anyone else is refused before it is sent.
 */
function ownerClient(server: Rest, userId: string): Rest {
  const own = (path: string) => `${path}${path.includes('?') ? '&' : '?'}${path.startsWith('profiles') ? 'id' : 'user_id'}=eq.${userId}`;
  return {
    headers: server.headers,
    select: (path) => server.select(own(path)),
    insert: (table, rows, options) => {
      if (([] as Row[]).concat(rows).some((row) => row.user_id !== userId)) throw new Error('refused a row without its owner');
      return server.insert(table, rows, options);
    },
    update: (path, patch, returning) => server.update(own(path), patch, returning),
    remove: (path) => server.remove(own(path)),
    rpc: () => {
      throw new Error('not available to a capture token');
    },
  };
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
export type Context = {
  settings: Settings;
  deps: CaptureDeps;
  userId: string;
  token: string;
  /** True when the caller is the share card with its capture token, not the app with a session. */
  card: boolean;
  /** The phone whose capture token this is (devices.id). Null with a session. */
  deviceId: string | null;
  user: Rest;
  server: Rest;
  authMs: number;
  bodyMs: number;
};

export async function handleCapture(request: Request, deps: CaptureDeps): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405, { Allow: 'POST' });

  const captureToken = request.headers.get('x-capture-token');
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (captureToken === null && !token) return json({ error: 'unauthorized' }, 401);

  const settings = loadSettings(deps.env, request);
  if ('missing' in settings) {
    // Names only. Values never reach the log.
    console.error('capture is missing settings', { missing: settings.missing });
    return json({ error: 'capture is not configured' }, 500);
  }

  const server = restClient(settings, deps.fetch, 'server');
  const authStarted = performance.now();
  // Whose session the bearer is, asked while Auth is asked who it is (_shared/caller.ts).
  const kind = token ? callerKind(settings, deps.fetch, token) : null;
  let userId: string | undefined;
  let deviceId: string | null = null;
  if (captureToken !== null) {
    // The share card. Its token is looked up by hash; the token itself goes no further than this line.
    if (!CAPTURE_TOKEN.test(captureToken)) return json({ error: 'unauthorized' }, 401);
    const found = await server.select(`devices?select=id,user_id&capture_token_hash=eq.${await sha256Hex(captureToken)}&limit=1`);
    if (!found.ok) {
      console.error('could not look up the capture token', { status: found.status });
      return json({ error: 'try again' }, 503);
    }
    const device = found.rows[0];
    if (!device) return json({ error: 'unauthorized' }, 401);
    userId = String(device.user_id);
    deviceId = String(device.id);
  } else {
    // The platform's JWT check lets a project key through as well as a session. Auth decides who this is.
    try {
      const who = await deps.fetch(`${settings.supabaseUrl}/auth/v1/user`, {
        headers: { apikey: settings.publishableKey, Authorization: `Bearer ${token}` },
      });
      if (who.ok) userId = ((await who.json()) as { id?: unknown }).id as string | undefined;
      else await who.body?.cancel();
    } catch (error) {
      console.error('could not reach Auth', { name: (error as Error).name });
      return json({ error: 'try again' }, 503);
    }
  }
  if (typeof userId !== 'string' || !/^[0-9a-f-]{36}$/i.test(userId)) return json({ error: 'unauthorized' }, 401);
  // Auth says the same of a token its OAuth server gave to an app the person connected. Such an
  // app reads through `mcp` and does nothing else (_shared/caller.ts).
  const whose = await kind;
  if (kind && whose === null) return json({ error: 'try again' }, 503);
  if (kind && whose !== 'person') return json({ error: 'forbidden' }, 403);
  const authMs = performance.now() - authStarted;

  const bodyStarted = performance.now();
  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_CHARS) return json({ error: 'invalid request' }, 400);
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'invalid request' }, 400);
  }
  const parsed = CaptureRequest.safeParse(body);
  if (!parsed.success) return json({ error: 'invalid request' }, 400);

  if (deviceId !== null) {
    const data = parsed.data;
    // A save the card makes is a save of its own: it never names one to join (M14's `joins`), and
    // every action that adds to a save, takes a page out or gives one back is the app's alone.
    const allowed = data.action === 'share_settle' || data.action === 'share_cancel' || data.action === 'uploaded' || (data.action === 'create' && data.joins === undefined && (data.url !== undefined || cardPicture(data)));
    if (!allowed) return json({ error: 'not allowed with a capture token' }, 403);
    const used = await server.update(`devices?id=eq.${deviceId}`, { last_used_at: deps.now().toISOString() });
    if (!used.ok) console.error('could not note the capture token’s use', { status: used.status });
  }

  const context: Context = {
    settings,
    deps,
    userId,
    token: deviceId === null ? token! : '',
    card: deviceId !== null,
    deviceId,
    user: deviceId === null ? restClient(settings, deps.fetch, { token: token! }) : ownerClient(server, userId),
    server,
    authMs,
    bodyMs: performance.now() - bodyStarted,
  };
  try {
    switch (parsed.data.action) {
      case 'share_settle':
        return await shareSettle(context, parsed.data);
      case 'share_cancel':
        return await shareCancel(context, parsed.data.id);
      case 'create':
        return await create(context, parsed.data);
      case 'uploaded':
        return await uploaded(context, parsed.data.id);
      case 'retry':
        return await retry(context, parsed.data.id);
      case 'rewrite':
        return await rewrite(context, parsed.data.id, parsed.data.note);
      case 'edit':
        return await edit(context, parsed.data.id, parsed.data.edits);
      case 'rewrite_original':
        return await rewriteOriginal(context, parsed.data.id);
      case 'cover':
        return await cover(context, parsed.data.area_id);
      case 'refile':
        return await refile(context, parsed.data.area_id, parsed.data.item_ids);
      case 'record_start':
        return await recordStart(context, parsed.data);
      case 'segment':
        return await recordSegment(context, parsed.data);
      case 'record_stop':
        return await recordStop(context, parsed.data);
      case 'retranscribe':
        return await retranscribe(context, parsed.data.id);
      case 'relation':
        return await relation(context, parsed.data, (jobId, stage, subject, message) => queueJob(context, jobId, stage, subject, message));
      case 'memory':
        return await memory(context, parsed.data, (jobId, goalId, message) => queueJob(context, jobId, 'goal', { goal_id: goalId }, message));
      case 'tag_reminder':
        return await tagReminder(context, parsed.data.id);
      case 'correction':
        return await factFromCorrection(context, parsed.data);
      case 'combine':
        return await combineNow(context, parsed.data, (jobId, stage, subject, message) => queueJob(context, jobId, stage, subject, message));
      case 'moved':
        return await moved(context, parsed.data, (subject, known) => triage(context, subject, known));
      case 'apart':
        return await apart(context, parsed.data, (jobId, stage, subject, message) => queueJob(context, jobId, stage, subject, message));
      case 'reminder_spoken':
        return await spokenReminders(context, parsed.data);
      case 'revision_undo':
        return await revisionUndo(context, parsed.data.revision_id);
      case 'warm':
        // One small read as the caller: the path a save takes right after (session, Data API, database) is now awake.
        await context.user.select('areas?select=id&limit=1');
        return json({ ok: true });
    }
    return json({ error: 'invalid request' }, 400);
  } catch (error) {
    console.error('capture failed', {
      action: parsed.data.action,
      item_id: 'id' in parsed.data ? parsed.data.id : null,
      area_id: 'area_id' in parsed.data ? parsed.data.area_id : null,
      name: (error as Error).name,
    });
    return json({ error: 'try again' }, 500);
  }
}

// ------------------------------------------------------------------ the share card's pictures (M15)

/**
 * The one file a capture token may save: a JPEG picture that brings its own thumbnail. Not a PDF
 * (the card is not offered for files), and not a page of a save made of several photos (`context`):
 * putting photos together stays with the app, since `combine` reaches saves by id.
 */
function cardPicture(input: CaptureCreate): boolean {
  return input.url === undefined && (input.type === 'photo' || input.type === 'screenshot') && input.original?.mime === 'image/jpeg' && input.thumb !== undefined && input.context === undefined;
}

/**
 * The thumbnail the card sent: a whole JPEG, small on both sides. The server stores it as
 * `image/jpeg` with its own key and the app shows it, so text, a script or a picture of any
 * size is not taken on the request's word. The header and the end are read; nothing is decoded.
 */
function thumbnailOk(thumb: string | undefined): boolean {
  if (thumb === undefined) return false;
  try {
    return smallJpeg(Uint8Array.from(atob(thumb), (char) => char.charCodeAt(0)), MAX_THUMB_SIDE);
  } catch {
    return false;
  }
}

type CardUpload = { upload_path: string } | { uploaded: true };

/** The server's own keys for Storage. New keys (sb_secret_...) go on apikey only, as for the Data API. */
const storageKeys = (settings: Settings): Record<string, string> =>
  settings.serverKey.startsWith('sb_') ? { apikey: settings.serverKey } : { apikey: settings.serverKey, Authorization: `Bearer ${settings.serverKey}` };

/** Storage answers "that file is there" with 400 and a 409 inside, or with 409 itself. */
async function alreadyThere(response: Response): Promise<boolean> {
  if (response.status === 409) {
    await response.body?.cancel();
    return true;
  }
  try {
    const body = (await response.json()) as { statusCode?: unknown; error?: unknown };
    return String(body.statusCode) === '409' || body.error === 'Duplicate';
  } catch {
    return false;
  }
}

/**
 * What the card needs to put its picture in storage: the thumbnail kept (by the server, since the
 * card has no session), and one signed address for the picture itself. Both paths are worked out
 * here from the owner and the save, never taken from the request. The address is for that path
 * only, cannot replace a file, and stops working after two hours (Storage's own rule).
 * Null when Storage could not be asked: the card keeps the picture and Scribe sends it later.
 */
async function cardUpload(context: Context, itemId: string, thumb: string | undefined): Promise<CardUpload | null> {
  const { settings, deps, userId } = context;
  const paths = storagePaths(userId, itemId, 'image/jpeg');
  const keys = storageKeys(settings);
  const object = (bucket: string, path: string) => `${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`;
  try {
    const [kept, signed] = await Promise.all([
      thumb && paths.thumb
        ? deps.fetch(`${settings.supabaseUrl}/storage/v1/object/${object(BUCKET_DERIVED, paths.thumb)}`, {
            method: 'POST',
            headers: { ...keys, 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=3600' },
            body: Uint8Array.from(atob(thumb), (char) => char.charCodeAt(0)),
          })
        : null,
      deps.fetch(`${settings.supabaseUrl}/storage/v1/object/upload/sign/${object(BUCKET_ORIGINALS, paths.original)}`, { method: 'POST', headers: { ...keys, 'Content-Type': 'application/json' }, body: '{}' }),
    ]);
    // A thumbnail that is there already is the one this picture came with the first time.
    const thumbOk = !kept || kept.ok || (await alreadyThere(kept));
    if (kept?.ok) await kept.body?.cancel();
    if (!signed.ok) {
      const there = await alreadyThere(signed);
      if (there && thumbOk) return { uploaded: true };
      console.error('could not sign an upload for the share card', { item_id: itemId, status: signed.status });
      return null;
    }
    const address = ((await signed.json()) as { url?: unknown }).url;
    if (!thumbOk) {
      console.error('could not keep the share card’s thumbnail', { item_id: itemId, status: kept?.status ?? null });
      return null;
    }
    if (typeof address !== 'string' || !address.startsWith('/object/upload/sign/')) {
      console.error('storage signed nothing usable', { item_id: itemId });
      return null;
    }
    return { upload_path: `/storage/v1${address}` };
  } catch (error) {
    console.error('could not reach storage for the share card', { item_id: itemId, name: (error as Error).name });
    return null;
  }
}

// ------------------------------------------------------------------ create

/**
 * The answer to a capture over the day's limit. The row that was just made for it is removed for
 * good, with the server key and only for its owner, so nothing is left to read, file or show.
 */
async function overLimit(context: Context, itemId: string, limit: CaptureLimit): Promise<Response> {
  const removed = await context.server.remove(`items?id=eq.${itemId}&user_id=eq.${context.userId}`);
  if (!removed.ok) console.error('could not take back a capture over the limit', { item_id: itemId, status: removed.status });
  return json({ error: 'limit', limit }, 429);
}

async function create(context: Context, input: CaptureCreate): Promise<Response> {
  const { user, userId, deps } = context;
  // A link, sent as one or pasted where a chat goes. Its address decides what it is, not the request.
  const link = input.url !== undefined ? parseLink(input.url) : input.type === 'chat' ? parseLink(bareUrl(input.text ?? '') ?? '') : null;
  if (input.url !== undefined && !link) return json({ error: 'invalid request' }, 400);
  const type = link ? link.type : input.type;
  const isText = !link && (input.type === 'note' || input.type === 'chat');
  const paths = !link && input.original ? storagePaths(userId, input.id, input.original.mime) : null;
  /** With a link or a file, the words sent along are the person's note about it (a file's since M13). */
  const note = (link && input.url !== undefined) || paths ? input.text?.trim() || null : null;
  /** Photos saved together share a context: this one is a page of the save they become. */
  const shared = paths ? input.context?.trim() || null : null;
  /** A page of a save, to come or already there (M14, "Add to this save"): out of its Area, and suggested nothing. */
  const page = Boolean(shared) || input.joins !== undefined;

  // The card's picture comes with its thumbnail, which the server keeps with its own key. It is
  // looked at before anything is saved or counted: a small whole JPEG, or the request is refused.
  const claimFirst = context.card && paths !== null;
  if (claimFirst && !thumbnailOk(input.thumb)) return json({ error: 'invalid request' }, 400);

  // A token dates a save near the server's own clock or not at all: a save dated in another year
  // would sort and be told about as if it were from then. Nothing is refused for it, so a phone
  // whose clock is wrong loses no picture. The app says when (a photo taken offline last week).
  const nowMs = deps.now().getTime();
  const sentMs = Date.parse(input.captured_at);
  const near = sentMs >= nowMs - CARD_DATE_BACK_MS && sentMs <= nowMs + CARD_DATE_AHEAD_MS;

  const row: Row = {
    id: input.id,
    user_id: userId,
    type,
    status: 'queued',
    captured_at: context.card && !near ? deps.now().toISOString() : input.captured_at,
  };
  // Which phone's card made it. Everything a token may do later asks for this mark.
  if (context.card) row.card_device_id = context.deviceId;
  if (link) Object.assign(row, { source_url: link.url, source_platform: link.platform }, note ? { context_note: note } : {});
  else if (isText) row.raw_text = input.text;
  else if (note) row.context_note = note;
  // A page of a save to come never shows in its Area as a save of its own.
  if (page) row.hidden_in_areas = true;
  if (input.original && paths) {
    Object.assign(row, {
      original_path: paths.original,
      original_name: input.original.name,
      original_mime: input.original.mime,
      thumb_path: paths.thumb,
      original_width: input.original.width ?? null,
      original_height: input.original.height ?? null,
    });
  }
  // Photos shared in one go are a batch. A token names a batch of its own card's pictures only
  // (checked below), and a link from the card is never part of one.
  if (input.batch_id && !(context.card && !paths)) row.import_batch_id = input.batch_id;

  // The save itself and what triage needs to know, together. A card's picture is not saved yet:
  // it is counted first (below), so here it is only asked whether it is there already.
  const saveStarted = performance.now();
  const insert = () => user.insert('items', row, { ignoreDuplicates: 'id', returning: true });
  const [insertedNow, areasResult, profileResult, goalsResult, correctionsResult, factsResult, preview, before, foreign, remindersResult] = await Promise.all([
    claimFirst ? null : insert(),
    user.select(`areas?select=${AREA_REF}&deleted_at=is.null&order=sort.asc,created_at.asc`),
    user.select(`profiles?select=timezone,settings&id=eq.${userId}`),
    user.select('goals?select=text,emoji&active=is.true&order=sort.asc'),
    user.select('corrections?select=before,after&kind=eq.area&order=created_at.desc&limit=20'),
    user.select(FACTS),
    link ? linkPreview(context, link) : null,
    claimFirst ? user.select(`items?select=id&id=eq.${input.id}&limit=1`) : null,
    // Anything in the named batch that this phone's card did not make.
    claimFirst && input.batch_id ? user.select(`items?select=id&import_batch_id=eq.${input.batch_id}&or=(card_device_id.is.null,card_device_id.neq.${context.deviceId})&limit=1`) : null,
    user.select(KNOWN_REMINDERS),
  ]);
  if (insertedNow && !insertedNow.ok) {
    console.error('could not save the item', { item_id: input.id, status: insertedNow.status });
    return json({ error: 'could not save' }, 500);
  }
  if (insertedNow && insertedNow.rows.length === 0) return await existing(context, input);

  const areas: AreaRef[] = areasResult.rows.map(areaRef);
  const profile = profileResult.rows[0] as { timezone?: string; settings?: { suggestions_on?: boolean; language?: unknown } } | undefined;
  const suggestions = profile?.settings?.suggestions_on !== false;
  // The phone's time zone is the person's: the pipeline dates source lines and reminders with it.
  // Signed in, the app says where the phone is, and that is kept (as since M1). A token does not
  // say: its request could name any zone to move the day's limit to another date, so the stored
  // zone is used and is never written.
  const stored = typeof profile?.timezone === 'string' && knownZone(profile.timezone) ? profile.timezone : 'UTC';
  const zone = context.card ? stored : knownZone(input.timezone) ? input.timezone : (profile?.timezone ?? 'UTC');
  if (!context.card && profile && profile.timezone !== zone) {
    const moved = await user.update(`profiles?id=eq.${userId}`, { timezone: zone });
    if (!moved.ok) console.error('could not keep the time zone', { status: moved.status });
  }
  const today = localDate(deps.now(), zone);

  if (claimFirst) {
    // The card's picture: counted before it is saved. A save over the limit never exists, so a
    // second request for it finds nothing to be answered from and no address to be given.
    if (!before?.ok || (foreign && !foreign.ok)) {
      console.error('could not look for the card’s picture', { item_id: input.id, status: before?.status ?? null });
      return json({ error: 'try again' }, 503);
    }
    // Sent before (the answer was lost): the limit has no say over a save that is already made.
    if (before.rows.length > 0) return await existing(context, input);
    if (foreign && foreign.rows.length > 0) return json({ error: 'conflict' }, 409);
    const claim = await context.server.rpc('claim_capture', { p_user_id: userId, p_day: today, p_limit: CAPTURES_PER_DAY });
    if (!claim.ok) {
      // Not counted, so not saved: the card keeps the picture and Scribe sends it later.
      console.error('could not count the capture', { item_id: input.id, status: claim.status });
      return json({ error: 'try again' }, 503);
    }
    if (claim.data === false) {
      // The same picture, sent twice at once, may have been saved by the other request meanwhile.
      const again = await user.select(`items?select=id&id=eq.${input.id}&limit=1`);
      if (again.ok && again.rows.length > 0) return await existing(context, input);
      return json({ error: 'limit', limit: 'captures' }, 429);
    }
    const inserted = await insert();
    if (!inserted.ok || inserted.rows.length === 0) {
      // Not saved by this request (it failed, or the same picture got there first): the count goes back.
      const released = await context.server.rpc('release_capture', { p_user_id: userId, p_day: today });
      if (!released.ok) console.error('could not give a count back', { item_id: input.id, status: released.status });
      if (inserted.ok) return await existing(context, input);
      console.error('could not save the item', { item_id: input.id, status: inserted.status });
      return json({ error: 'could not save' }, 500);
    }
  } else {
    // The day's limit (PRD 14). The save is in already, so a capture sent twice is never counted
    // twice; a new one over the limit is taken out again before anything reads it.
    const claim = await context.server.rpc('claim_capture', { p_user_id: userId, p_day: today, p_limit: CAPTURES_PER_DAY });
    if (!claim.ok) console.error('could not count the capture', { item_id: input.id, status: claim.status });
    else if (claim.data === false) return await overLimit(context, input.id, 'captures');
  }

  // The card's picture: its thumbnail and its upload address, asked for while triage reads.
  const forCard = context.card && paths ? cardUpload(context, input.id, input.thumb) : null;

  const known = remindersResult.ok ? reminderTitles(remindersResult.rows) : [];
  const started = deps.now().getTime();
  const triageStarted = performance.now();
  const outcome = await triage(context, { ...input, type, note: paths ? [shared, note].filter(Boolean).join('\n') || null : null }, {
    areas,
    goals: goalsResult.rows.map((goal) => ({ text: String(goal.text), emoji: (goal.emoji as string | null) ?? null })),
    corrections: correctionsResult.rows.map(correction).filter((entry): entry is AreaCorrection => entry !== null),
    facts: factTexts(factsResult.rows),
    today,
    link: link ? { url: link.url, title: preview?.title ?? null, author: preview?.author ?? null, note } : null,
    language: languageOf(profile?.settings),
    reminders: known,
  });
  // No reminder for a page of a save to come: the one save its photos become gets the suggestion.
  // Nor one the person has already (M18), whatever the model said.
  const result: TriageResult | null = unlessKnown(outcome.result && (!suggestions || page) ? { ...outcome.result, reminder: null } : outcome.result, known);
  const writeStarted = performance.now();

  // Areas the person already picked win. Otherwise Scribe files only where it is confident.
  const chosen = (input.area_ids ?? []).filter((id) => areas.some((area) => area.id === id));
  const filed = chosen.length > 0 ? chosen : result ? confidentAreaIds(result) : [];
  const assignedBy = chosen.length > 0 ? 'user' : 'ai';
  // Always a day and a time, in the person's own zone, and the repeat the save asked for (M18).
  const reminder: CaptureReminder | null = result?.reminder ? { id: deps.uuid(), ...draftToRow(result.reminder, deps.now(), zone) } : null;

  const [areasWrite, reminderWrite, , , , queued] = await Promise.all([
    filed.length > 0
      ? user.insert('item_areas', filed.map((area_id) => ({ item_id: input.id, area_id, user_id: userId, assigned_by: assignedBy })), { ignoreDuplicates: 'item_id,area_id' })
      : null,
    reminder
      ? user.insert('reminders', { ...reminder, user_id: userId, status: 'suggested', created_via: 'suggestion', source_item_id: input.id })
      : null,
    result ? user.update(`items?id=eq.${input.id}`, { triage: result }) : null,
    null,
    context.server.insert('job_log', {
      id: deps.uuid(),
      user_id: userId,
      item_id: input.id,
      stage: 'triage',
      status: result ? 'done' : 'failed',
      model: context.settings.ai.mode === 'fake' ? 'stand-in' : MODELS.triage,
      input_tokens: outcome.usage?.input_tokens ?? null,
      output_tokens: outcome.usage?.output_tokens ?? null,
      duration_ms: Math.max(0, deps.now().getTime() - started),
      error: outcome.error,
      finished_at: deps.now().toISOString(),
    }),
    // Text and links are ready to read now. A file is queued once it is in Storage (`uploaded`).
    isText || link ? enqueue(context, input.id) : true,
  ]);
  if (areasWrite && !areasWrite.ok) console.error('could not file the save', { item_id: input.id, status: areasWrite.status });
  if (reminderWrite && !reminderWrite.ok) console.error('could not suggest a reminder', { item_id: input.id, status: reminderWrite.status });

  // Where the time went, for the 2-second budget on the card. Durations only.
  const ms = (value: number) => Math.max(0, Math.round(value));
  const timing = [
    `auth;dur=${ms(context.authMs)}`,
    `body;dur=${ms(context.bodyMs)}`,
    `save;dur=${ms(triageStarted - saveStarted)}`,
    `triage;dur=${ms(writeStarted - triageStarted)}`,
    `write;dur=${ms(performance.now() - writeStarted)}`,
  ].join(', ');

  // The save is made and filed, but the card has nowhere to put the file: it keeps the picture,
  // and the same request sent again (by the card or by Scribe) is answered from what is stored.
  const upload = forCard ? await forCard : null;
  if (forCard && !upload) return json({ error: 'try again' }, 503);

  return json(
    {
      id: input.id,
      status: queued ? 'queued' : 'failed',
      area_ids: areasWrite && !areasWrite.ok ? [] : filed,
      triage: result,
      reminder: reminderWrite && !reminderWrite.ok ? null : reminder,
      ...(link ? { type } : {}),
      ...(upload ?? {}),
      // The card's own list of Areas is what the app last wrote for it, which can be old (M17).
      ...(context.card ? { areas: areas.map(({ id, name, emoji }) => ({ id, name, emoji })) } : {}),
    },
    200,
    { 'Server-Timing': timing },
  );
}

/** The same capture sent again (a retry after a dropped connection): answer from what is stored. */
async function existing(context: Context, input: Pick<CaptureCreate, 'id' | 'url' | 'thumb'>): Promise<Response> {
  const { user, deps } = context;
  const id = input.id;
  const [item, filed, reminders] = await Promise.all([
    user.select(`items?select=id,status,triage,source_url,original_path,original_mime,created_at,deleted_at,card_device_id&id=eq.${id}`),
    user.select(`item_areas?select=area_id&item_id=eq.${id}`),
    user.select(`reminders?select=id,title,due_date,due_time,repeat_rule&source_item_id=eq.${id}&created_via=eq.suggestion&limit=1`),
  ]);
  // Not visible to the caller: the id belongs to someone else.
  if (item.rows.length === 0) return json({ error: 'conflict' }, 409);
  let upload: CardUpload | null = null;
  if (context.card) {
    // The card's token reaches the link or the picture it has just saved and nothing older: an id is not a way to read a save.
    const row = item.rows[0];
    // Only what this phone's card made (not a save the app made a moment ago, nor another phone's),
    // and not one its owner has deleted since. With a session a deleted save is still answered for,
    // as before: that answer is what lets the app's outbox finish a note that was sent and then deleted.
    if (row.card_device_id !== context.deviceId || (row.deleted_at ?? null) !== null) return json({ error: 'conflict' }, 409);
    const age = deps.now().getTime() - Date.parse(String(row.created_at));
    const picture = input.url === undefined;
    // A picture is answered as a picture and a link as a link: neither request reads the other kind.
    const same = picture ? row.original_mime === 'image/jpeg' && row.original_path === storagePaths(context.userId, id, 'image/jpeg').original : typeof row.source_url === 'string';
    if (!same || !(age < SETTLE_WINDOW_MS)) return json({ error: 'conflict' }, 409);
    if (picture) {
      // Queued to be read: the file got there and the card said so. Otherwise the address again.
      const jobs = await context.server.select(`job_log?select=id&item_id=eq.${id}&stage=eq.ingest&limit=1`);
      upload = jobs.rows.length > 0 ? { uploaded: true } : await cardUpload(context, id, input.thumb);
      if (!upload) return json({ error: 'try again' }, 503);
    }
  }
  const reminder = reminders.rows[0];
  return json({
    id,
    status: item.rows[0].status,
    area_ids: filed.rows.map((entry) => entry.area_id),
    triage: item.rows[0].triage ?? null,
    reminder: reminder ? { id: reminder.id, title: reminder.title, due_date: reminder.due_date ?? null, due_time: reminder.due_time ?? null, repeat_rule: reminder.repeat_rule ?? null } : null,
    duplicate: true,
    ...(upload ?? {}),
  });
}

/** Corrections are written by the app as { areas: [names] } before and after. */
function correction(row: Row): AreaCorrection | null {
  const names = (value: unknown) => {
    const list = (value as { areas?: unknown } | null)?.areas;
    return Array.isArray(list) ? list.filter((name): name is string => typeof name === 'string') : [];
  };
  const to = names(row.after);
  if (to.length === 0) return null;
  return { from: names(row.before).join(', ') || null, to: to.join(', ') };
}

export type TriageOutcome = { result: TriageResult | null; usage: { input_tokens: number; output_tokens: number } | null; error: string | null };
type KnownLink = { url: string; title: string | null; author: string | null; note: string | null };

/** The two video sites that say what a link is without an account. The addresses are fixed; the link only ever travels as a parameter. */
const PREVIEWS: Partial<Record<Link['platform'], string>> = { youtube: 'https://www.youtube.com/oembed', tiktok: 'https://www.tiktok.com/oembed' };

/** A link's title and who posted it, to file it by. Null when the site has no such service or does not answer in time: the pipeline reads the page itself later. */
async function linkPreview(context: Context, link: Link): Promise<{ title: string | null; author: string | null } | null> {
  if (context.settings.ai.mode === 'fake') return { title: fakeLinkTitle(link.url), author: null };
  const service = PREVIEWS[link.platform];
  if (!service) return null;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), PREVIEW_TIMEOUT_MS);
  try {
    const response = await context.deps.fetch(`${service}?format=json&url=${encodeURIComponent(link.url)}`, { signal: abort.signal, redirect: 'error', headers: { Accept: 'application/json' } });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const body = (await response.json()) as { title?: unknown; author_name?: unknown };
    const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 300) : null);
    return { title: text(body.title), author: text(body.author_name) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** What triage reads of a save: a capture as it was sent, or a recording by its title and first words. */
export type TriageSubject = Pick<CaptureCreate, 'id' | 'text' | 'original' | 'triage_image'> & {
  type: ItemType;
  /** What the person wrote about a file (M13). A link's note travels in `known.link`. */
  note?: string | null;
  /** The Areas the person put the save in: only a reminder is asked for (M13, moved.ts). */
  filed?: readonly AreaRef[];
};
/** `language`: the one chosen in Profile (M17); absent writes as the save does. `reminders`: the titles of the person's open and suggested ones (M18). */
export type TriageKnown = { areas: AreaRef[]; goals: { text: string; emoji: string | null }[]; corrections: AreaCorrection[]; facts: string[]; today: string; link: KnownLink | null; language?: string; reminders?: string[] };
export type Triage = (input: TriageSubject, known: TriageKnown) => Promise<TriageOutcome>;

async function triage(
  context: Context,
  input: TriageSubject,
  known: TriageKnown,
): Promise<TriageOutcome> {
  const { settings, deps } = context;
  if (settings.ai.mode === 'fake') {
    const raw = fakeTriageRaw({
      type: input.type,
      text: known.link ? known.link.title : input.text,
      url: known.link?.url,
      width: input.original?.width,
      height: input.original?.height,
      areas: known.areas,
      today: known.today,
      note: known.link ? known.link.note : input.note,
      filed: input.filed?.map((area) => area.name),
    });
    return { result: normalizeTriage(raw, known.areas), usage: null, error: null };
  }

  // What is known about a link before it is read: its title, who posted it, and the person's own note.
  const about = known.link
    ? [known.link.title && `Title: ${known.link.title}`, known.link.author && `By: ${known.link.author}`, known.link.note && `The person's note: ${known.link.note}`].filter(Boolean).join('\n') || null
    : null;
  const prompt = triagePrompt({
    type: input.type,
    text: known.link ? about : (input.text ?? null),
    url: known.link?.url ?? null,
    note: known.link ? null : (input.note ?? null),
    filed: input.filed?.map((area) => `${area.emoji} ${area.name}`),
    fileName: input.type === 'document' ? (input.original?.name ?? null) : null,
    image: input.triage_image ?? null,
    areas: known.areas,
    goals: known.goals,
    corrections: known.corrections,
    facts: known.facts,
    today: known.today,
    weekday: weekdayName(known.today),
    language: known.language,
    reminders: known.reminders,
  });
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), deps.triageTimeoutMs ?? TRIAGE_TIMEOUT_MS);
  try {
    const answer = await respondJson(
      { apiKey: settings.ai.apiKey, fetch: deps.fetch, signal: abort.signal },
      { model: MODELS.triage, instructions: prompt.instructions, content: prompt.content, schema: { name: 'triage', schema: TRIAGE_JSON_SCHEMA }, effort: 'none', maxOutputTokens: 400 },
    );
    const result = normalizeTriage(answer.json, known.areas);
    if (!result) console.error('triage answer was not usable', { item_id: input.id });
    return { result, usage: answer.usage, error: result ? null : 'answer was not usable' };
  } catch (error) {
    // AiError messages carry a status and an error code only, never the prompt or the answer.
    const reason = abort.signal.aborted ? 'timed out' : error instanceof Error && error.name === 'AiError' ? error.message : 'request failed';
    console.error('triage failed', { item_id: input.id, reason });
    return { result: null, usage: null, error: reason.slice(0, 200) };
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------------ the queue

/** Records the job, then sends it. Returns false when the save could not be queued (it is then marked failed). */
async function enqueue(context: Context, itemId: string): Promise<boolean> {
  const { settings, deps, server, user, userId } = context;
  const jobId = deps.uuid();
  // The row exists before the message does, so the worker always finds its job.
  const recorded = await server.insert('job_log', { id: jobId, user_id: userId, item_id: itemId, stage: 'ingest', status: 'queued' });
  let reason = recorded.ok ? null : `job_log insert failed with ${recorded.status}`;

  if (!reason && settings.queue.mode === 'sqs') {
    try {
      await sendMessage(settings.queue.config, JSON.stringify(ingestJob(jobId, itemId, userId)), { fetch: deps.fetch, now: deps.now });
    } catch (error) {
      reason = error instanceof Error ? error.message : 'queue send failed';
    }
  }
  // In local mode the queued job_log row is the queue: `npm run worker:local` picks it up.
  if (!reason) return true;

  console.error('could not queue the save', { item_id: itemId, job_id: jobId, reason });
  await Promise.all([
    recorded.ok ? server.update(`job_log?id=eq.${jobId}`, { status: 'failed', error: reason.slice(0, 500), finished_at: deps.now().toISOString() }) : null,
    user.update(`items?id=eq.${itemId}`, { status: 'failed', error: FAILED }),
  ]);
  return false;
}

// ------------------------------------------------------------------ uploaded

async function uploaded(context: Context, id: string): Promise<Response> {
  const { user, server, settings, deps, token } = context;
  const found = await user.select(`items?select=id,status,original_path,original_mime,created_at,card_device_id&id=eq.${id}&deleted_at=is.null`);
  const item = found.rows[0];
  if (!item) return json({ error: 'not found' }, 404);
  if (context.card) {
    // The card says this of the picture it has just saved, and of nothing else: not a picture the
    // app or another phone saved, not a PDF, not an older picture. Its path is the one the server
    // gave the save, so it lies in the owner's folder.
    if (item.card_device_id !== context.deviceId) return json({ error: 'not_a_share' }, 409);
    if (item.original_mime !== 'image/jpeg' || item.original_path !== storagePaths(context.userId, id, 'image/jpeg').original) return json({ error: 'not_a_share' }, 409);
    const age = deps.now().getTime() - Date.parse(String(item.created_at));
    if (!(age < SETTLE_WINDOW_MS)) return json({ error: 'too_late' }, 409);
  }
  if (typeof item.original_path !== 'string') return json({ error: 'not_a_file' }, 409);

  // Called twice (a retry after a dropped connection): the first call already queued it.
  const jobs = await server.select(`job_log?select=id&item_id=eq.${id}&stage=eq.ingest&limit=1`);
  if (jobs.rows.length > 0) return json({ id, status: item.status });

  // Asked as the caller, so Storage's own policies decide whether this file is theirs to see.
  // The card has no session to ask with: the server asks, for the path checked above.
  const path = item.original_path.split('/').map(encodeURIComponent).join('/');
  const check = context.card
    ? await deps.fetch(`${settings.supabaseUrl}/storage/v1/object/${BUCKET_ORIGINALS}/${path}`, { method: 'HEAD', headers: storageKeys(settings) })
    : await deps.fetch(`${settings.supabaseUrl}/storage/v1/object/authenticated/${BUCKET_ORIGINALS}/${path}`, {
        method: 'HEAD',
        headers: { apikey: settings.publishableKey, Authorization: `Bearer ${token}` },
      });
  await check.body?.cancel();
  if (!check.ok) return json({ error: 'original_missing' }, 409);
  // A signed address takes whatever the bucket takes (a PDF, a PNG), under the name original.jpg.
  // Storage says what the file was declared as; one that was not declared a JPEG is not read.
  if (context.card && !/^image\/jpeg\b/i.test(check.headers.get('content-type') ?? '')) return json({ error: 'not_a_picture' }, 409);

  const queued = await enqueue(context, id);
  return json({ id, status: queued ? 'queued' : 'failed' });
}

// ------------------------------------------------------------------ retry

async function retry(context: Context, id: string): Promise<Response> {
  const { user } = context;
  // One statement moves failed -> queued, so two taps on Retry cannot queue two jobs.
  const moved = await user.update(`items?id=eq.${id}&status=eq.failed&deleted_at=is.null`, { status: 'queued', error: null }, true);
  if (moved.rows.length === 0) {
    const found = await user.select(`items?select=id&id=eq.${id}&deleted_at=is.null`);
    return found.rows.length === 0 ? json({ error: 'not found' }, 404) : json({ error: 'not_failed' }, 409);
  }
  const queued = await enqueue(context, id);
  return json({ id, status: queued ? 'queued' : 'failed' });
}

// ------------------------------------------------------------------ M2 jobs: rewrite and cover

/** Records a job and sends it. Returns false when it could not be queued; the caller undoes its claim. */
async function queueJob(context: Context, jobId: string, stage: 'rewrite' | 'rewrite_original' | 'reindex' | 'cover' | 'segment' | 'retranscribe' | 'combine' | 'goal', subject: { item_id?: string; area_id?: string; goal_id?: string }, message: unknown): Promise<boolean> {
  const { settings, deps, server, userId } = context;
  const recorded = await server.insert('job_log', { id: jobId, user_id: userId, ...subject, stage, status: 'queued' });
  let reason = recorded.ok ? null : `job_log insert failed with ${recorded.status}`;
  if (!reason && settings.queue.mode === 'sqs') {
    try {
      await sendMessage(settings.queue.config, JSON.stringify(message), { fetch: deps.fetch, now: deps.now });
    } catch (error) {
      reason = error instanceof Error ? error.message : 'queue send failed';
    }
  }
  if (!reason) return true;
  console.error('could not queue the job', { stage, job_id: jobId, reason });
  if (recorded.ok) await server.update(`job_log?id=eq.${jobId}`, { status: 'failed', error: reason.slice(0, 500), finished_at: deps.now().toISOString() });
  return false;
}

/** The note as it is stored: trimmed, and no note at all rather than an empty one. */
const storedNote = (value: unknown): string | null => (typeof value === 'string' ? value.trim() || null : null);

/**
 * What a new note writes. A note that differs from the one the save has is marked
 * (`note_changed`): the read that follows files a save Scribe filed by it, once, and takes the
 * mark off (M13). The same note sent again changes nothing, and leaves a mark that is waiting.
 */
const notePatch = (before: unknown, text: string | null) => (storedNote(before) === text ? { context_note: text } : { context_note: text, note_changed: true });

async function rewrite(context: Context, id: string, note: string): Promise<Response> {
  const { user, userId, deps } = context;
  const text = note.trim() || null;
  const found = await user.select(`items?select=id,rewriting,context_note&id=eq.${id}&deleted_at=is.null`);
  const item = found.rows[0];
  if (!item) return json({ error: 'not found' }, 404);
  // One statement marks the save, so two taps on Save cannot queue two rewrites.
  const claimed = await user.update(`items?id=eq.${id}&status=eq.ready&rewriting=is.false&deleted_at=is.null`, { ...notePatch(item.context_note, text), rewriting: true }, true);
  if (claimed.rows.length === 0) {
    const now = (await user.select(`items?select=id,rewriting,context_note&id=eq.${id}&deleted_at=is.null`)).rows[0];
    if (!now) return json({ error: 'not found' }, 404);
    // Already being written again, for this note or for something else (the original asked for, a
    // page added, a linked chat). The read that is running may have passed the note by, so nothing
    // is stored: the same note sent twice (two taps on Save) is in and is told so, another note is
    // refused as an edit is, and the phone does not tell the person it was saved.
    if (now.rewriting === true) return storedNote(now.context_note) === text ? json({ id, status: 'rewriting' }) : json({ error: 'busy' }, 409);
    // Still being read: the pipeline reads the note itself when it gets there, and files by it
    // when it is not the note triage filed the save with.
    await user.update(`items?id=eq.${id}`, notePatch(now.context_note, text));
    return json({ id, status: 'saved' });
  }
  const jobId = deps.uuid();
  if (!(await queueJob(context, jobId, 'rewrite', { item_id: id }, rewriteJob(jobId, id, userId)))) {
    await user.update(`items?id=eq.${id}`, { rewriting: false });
    return json({ error: 'try again' }, 503);
  }
  return json({ id, status: 'rewriting' });
}

// ------------------------------------------------------------------ M12: editing what Scribe wrote

/**
 * Puts the words the person changed into a ready save and has it chunked again, so Ask finds the
 * new words. The summary line and the article's words are marked as the person's (`text_edited`),
 * which is what makes a later rewrite keep them. A transcript line is corrected where it is kept
 * and needs no mark: a rewrite never writes the transcript.
 */
async function edit(context: Context, id: string, edits: TextEdits): Promise<Response> {
  const { user, userId, deps } = context;
  const found = await user.select(`items?select=id,status,rewriting,dek,article,raw_text,text_edited&id=eq.${id}&deleted_at=is.null`);
  const item = found.rows[0];
  if (!item) return json({ error: 'not found' }, 404);
  // A save being read or written again is about to get new words: an edit now would be lost.
  if (item.status !== 'ready' || item.rewriting === true) return json({ error: 'busy' }, 409);
  const before = { dek: (item.dek as string | null) ?? null, article: item.article ?? null, raw_text: (item.raw_text as string | null) ?? null };
  // Each part names the words it was typed over. If the save holds other words there now (it was
  // written again, or edited from another phone), the places are not to be trusted: nothing is stored.
  if (!editsFit(before, edits)) return json({ error: 'changed' }, 409);
  const patch = applyTextEdits(before, edits);
  if (!patch) return json({ id, status: 'unchanged' });
  const marks = 'dek' in patch || 'article' in patch;
  const written = await user.update(`items?id=eq.${id}&status=eq.ready&rewriting=is.false&deleted_at=is.null`, { ...patch, ...(marks ? { text_edited: true } : {}) }, true);
  if (written.rows.length === 0) return json({ error: 'busy' }, 409);
  const jobId = deps.uuid();
  if (!(await queueJob(context, jobId, 'reindex', { item_id: id }, reindexJob(jobId, id, userId)))) {
    // Stored words that Ask cannot find would be half an edit, so the save goes back as it was.
    const back: Record<string, unknown> = marks ? { text_edited: item.text_edited === true } : {};
    for (const key of Object.keys(patch) as (keyof typeof before)[]) back[key] = before[key];
    await user.update(`items?id=eq.${id}`, back);
    return json({ error: 'try again' }, 503);
  }
  return json({ id, status: 'saved' });
}

// ------------------------------------------------------------------ M18: Undo on Ask's Edited card

/**
 * Puts back what a save said before Ask edited it (`item_revisions.before`), with the person's
 * token. Only while the save still says what that edit wrote (`after_digest`): a save changed
 * since (edited by hand, written again, edited by Ask once more) answers 409 "changed" and keeps
 * its words. The revision is claimed first, so two taps on Undo put the words back once; the save
 * is then chunked again, and when that cannot be queued both go back as they were.
 */
async function revisionUndo(context: Context, revisionId: string): Promise<Response> {
  const { user, userId, deps } = context;
  const revision = (await user.select(`item_revisions?id=eq.${revisionId}&select=id,item_id,before,after_digest,undone_at`)).rows[0];
  if (!revision) return json({ error: 'not found' }, 404);
  const id = String(revision.item_id);
  if (revision.undone_at) return json({ id, status: 'undone' });
  const item = (await user.select(`items?select=id,status,rewriting,updated_at,${WRITEUP_COLUMNS}&id=eq.${id}&deleted_at=is.null`)).rows[0];
  if (!item) return json({ error: 'not found' }, 404);
  if (item.status !== 'ready' || item.rewriting === true) return json({ error: 'busy' }, 409);
  if (writeupDigest(writeupOf(item)) !== revision.after_digest) return json({ error: 'changed' }, 409);
  const before = writeupOf((revision.before ?? {}) as Record<string, unknown>);
  const now = writeupOf(item);

  const claimed = await user.update(`item_revisions?id=eq.${revisionId}&undone_at=is.null`, { undone_at: deps.now().toISOString() }, true);
  if (!claimed.ok) return json({ error: 'try again' }, 503);
  if (claimed.rows.length === 0) return json({ id, status: 'undone' });
  const release = () => user.update(`item_revisions?id=eq.${revisionId}`, { undone_at: null });

  // Only while the save is as it was read just now.
  const unchanged = typeof item.updated_at === 'string' ? `&updated_at=eq.${encodeURIComponent(item.updated_at)}` : '';
  const written = await user.update(`items?id=eq.${id}&status=eq.ready&rewriting=is.false&deleted_at=is.null${unchanged}`, { ...before }, true);
  if (!written.ok || written.rows.length === 0) {
    await release();
    return json({ error: 'changed' }, 409);
  }
  const jobId = deps.uuid();
  if (!(await queueJob(context, jobId, 'reindex', { item_id: id }, reindexJob(jobId, id, userId)))) {
    await user.update(`items?id=eq.${id}`, { ...now });
    await release();
    return json({ error: 'try again' }, 503);
  }
  return json({ id, status: 'undone' });
}

/**
 * "Rewrite from the original": the person's edits to the summary line and the article go, and
 * Scribe writes them again. The edit mark stays on here: the worker takes it off in the write
 * that stores the new article, so a run that fails leaves the save as it was and the person can
 * ask again. The job's row says which rewrite this is (`rewrite_original`); the message is the
 * ordinary `rewrite`, which a worker that does not know better runs as one, keeping the edits.
 */
async function rewriteOriginal(context: Context, id: string): Promise<Response> {
  const { user, userId, deps } = context;
  const found = await user.select(`items?select=id,status,rewriting&id=eq.${id}&deleted_at=is.null`);
  const item = found.rows[0];
  if (!item) return json({ error: 'not found' }, 404);
  if (item.rewriting === true) return json({ id, status: 'rewriting' });
  if (item.status !== 'ready') return json({ error: 'busy' }, 409);
  // One statement claims the rewrite, so two taps cannot queue two.
  const claimed = await user.update(`items?id=eq.${id}&status=eq.ready&rewriting=is.false&deleted_at=is.null`, { rewriting: true }, true);
  if (claimed.rows.length === 0) return json({ id, status: 'rewriting' });
  const jobId = deps.uuid();
  if (!(await queueJob(context, jobId, 'rewrite_original', { item_id: id }, rewriteJob(jobId, id, userId)))) {
    await user.update(`items?id=eq.${id}`, { rewriting: false });
    return json({ error: 'try again' }, 503);
  }
  return json({ id, status: 'rewriting' });
}

// ------------------------------------------------------------------ share_settle (M5)

/**
 * The share card's two seconds are over: file the save where the chips were left and keep the
 * note. Only a link saved in the last few minutes can be settled, so a capture token can finish
 * the save it just made and reach nothing older.
 */
async function shareSettle(context: Context, input: CaptureShareSettle): Promise<Response> {
  const { user, userId, deps } = context;
  const id = input.id;
  const found = await user.select(`items?select=id,status,source_url,original_path,original_mime,created_at,context_note,card_device_id,hidden_in_areas,triage&id=eq.${id}&deleted_at=is.null`);
  const item = found.rows[0];
  if (!item) return json({ error: 'not found' }, 404);
  // A token settles what its own phone's card saved: not a save the app made, and not one that has
  // become a page of another save since (hidden in its Area). Answered as any save that is not the card's.
  // Since M14 a save is a page from the moment it is added to another, and hidden only once that
  // save has been written: both count.
  if (context.card && (item.card_device_id !== context.deviceId || item.hidden_in_areas === true || (await insideGuide(context, [id])).has(id))) return json({ error: 'not_a_link' }, 409);
  // What the card saves: a link, or since M15 a picture. (The error keeps its M5 name; the card reads it.)
  const picture = typeof item.original_path === 'string' && item.original_mime === 'image/jpeg';
  if (typeof item.source_url !== 'string' && !picture) return json({ error: 'not_a_link' }, 409);
  const age = deps.now().getTime() - Date.parse(String(item.created_at));
  if (!(age < SETTLE_WINDOW_MS)) return json({ error: 'too_late' }, 409);

  const [areasResult, filedResult] = await Promise.all([user.select('areas?select=id,name,sort&deleted_at=is.null'), user.select(`item_areas?select=area_id&item_id=eq.${id}`)]);
  const names = new Map(areasResult.rows.map((area) => [String(area.id), String(area.name)]));
  // A new Area named on the card (M17): made by the person, or the one of that name they have.
  let newAreaId: string | null = null;
  if (input.new_area_name) {
    newAreaId = await areaNamed(context, input.new_area_name, input.new_area_emoji ?? proposedEmoji(item.triage, input.new_area_name), areasResult.rows);
    if (!newAreaId) return json({ error: 'try again' }, 500);
    names.set(newAreaId, names.get(newAreaId) ?? input.new_area_name);
  }
  const wanted = [...new Set([...input.area_ids, ...(newAreaId ? [newAreaId] : [])])].filter((areaId) => names.has(areaId));
  const current = filedResult.rows.map((row) => String(row.area_id));
  const gone = current.filter((areaId) => !wanted.includes(areaId));
  const added = wanted.filter((areaId) => !current.includes(areaId));

  if (gone.length + added.length > 0) {
    const label = (ids: string[]) => ({ areas: ids.map((areaId) => names.get(areaId)).filter((name): name is string => typeof name === 'string') });
    const [removed, inserted] = await Promise.all([
      gone.length > 0 ? user.remove(`item_areas?item_id=eq.${id}&area_id=in.(${gone.join(',')})`) : null,
      added.length > 0 ? user.insert('item_areas', added.map((area_id) => ({ item_id: id, area_id, user_id: userId, assigned_by: 'user' })), { ignoreDuplicates: 'item_id,area_id' }) : null,
      // A move teaches triage, as it does when made in the app. From the card it teaches one thing
      // per save, however often the chips are moved or the request is sent.
      wanted.length === 0 ? null : context.card ? teachOnce(user, userId, id, label(current), label(wanted)) : user.insert('corrections', { user_id: userId, item_id: id, kind: 'area', before: label(current), after: label(wanted) }),
    ]);
    if ((removed && !removed.ok) || (inserted && !inserted.ok)) {
      console.error('could not settle the share', { item_id: id, removed: removed?.status ?? null, inserted: inserted?.status ?? null });
      return json({ error: 'try again' }, 500);
    }
  }

  const note = input.note?.trim() || null;
  if (note) {
    // Usually the link is still being read and the pipeline picks the note up. A page already written is written again.
    if (item.status === 'ready') await (await rewrite(context, id, note)).body?.cancel();
    else await user.update(`items?id=eq.${id}`, notePatch(item.context_note, note));
  }
  return json({ id, area_ids: wanted, ...(newAreaId ? { new_area_id: newAreaId } : {}) });
}

/** The emoji triage proposed for an Area of this name, when it proposed one; otherwise a folder. */
function proposedEmoji(triage: unknown, name: string): string {
  const proposal = TriageResult.safeParse(triage);
  const proposed = proposal.success ? proposal.data.new_area : null;
  return proposed && areaNameKey(proposed.name) === areaNameKey(name) ? proposed.emoji : '📁';
}

/**
 * The person's Area with this name: the one they have (or nearly have, as triage counts it), or a
 * new one made by them. Null when it could not be made.
 */
async function areaNamed(context: Context, name: string, emoji: string, areas: readonly Row[]): Promise<string | null> {
  const { user, userId, deps } = context;
  const have = findSimilarArea(name, areas.map((area) => ({ id: String(area.id), name: String(area.name) })));
  if (have) return have.id;
  const areaId = deps.uuid();
  const sort = areas.reduce((max, area) => Math.max(max, Number(area.sort ?? 0)), 0) + 1;
  const made = await user.insert('areas', { id: areaId, user_id: userId, name, emoji, created_by: 'user', cover_style: 'painting', sort });
  if (made.ok) return areaId;
  // Made a moment ago by the app or the pipeline (the unique index refused ours): use theirs.
  const again = await user.select('areas?select=id,name&deleted_at=is.null');
  const theirs = findSimilarArea(name, again.rows.map((area) => ({ id: String(area.id), name: String(area.name) })));
  if (!theirs) console.error('the card could not make an Area', { status: made.status });
  return theirs?.id ?? null;
}

// ------------------------------------------------------------------ share_cancel (M17)

/**
 * The share card's Cancel: the save it made a moment ago is taken back, with the reminder Scribe
 * suggested for it. A token reaches only what its own phone's card saved in the last few minutes,
 * as settling does, and only marks it deleted. The app may send it too, for a share it kept while offline.
 */
async function shareCancel(context: Context, id: string): Promise<Response> {
  const { user, deps } = context;
  const found = await user.select(`items?select=id,source_url,original_path,original_mime,created_at,card_device_id,deleted_at&id=eq.${id}`);
  const item = found.rows[0];
  if (!item) return json({ error: 'not found' }, 404);
  if (context.card && item.card_device_id !== context.deviceId) return json({ error: 'not_a_link' }, 409);
  const picture = typeof item.original_path === 'string' && item.original_mime === 'image/jpeg';
  if (typeof item.source_url !== 'string' && !picture) return json({ error: 'not_a_link' }, 409);
  // Sent again after the answer was lost: it is gone already.
  if ((item.deleted_at ?? null) !== null) return json({ id, cancelled: true });
  const age = deps.now().getTime() - Date.parse(String(item.created_at));
  if (!(age < SETTLE_WINDOW_MS)) return json({ error: 'too_late' }, 409);
  const now = deps.now().toISOString();
  const [gone, suggestions] = await Promise.all([
    user.update(`items?id=eq.${id}&deleted_at=is.null`, { deleted_at: now }),
    user.update(`reminders?source_item_id=eq.${id}&status=eq.suggested&deleted_at=is.null`, { deleted_at: now }),
  ]);
  if (!gone.ok) {
    console.error('could not take back the share', { item_id: id, status: gone.status });
    return json({ error: 'try again' }, 500);
  }
  if (!suggestions.ok) console.error('could not take back the share’s suggestion', { item_id: id, status: suggestions.status });
  return json({ id, cancelled: true });
}

/**
 * What the card's chips teach triage about one save: where Scribe had put it, and where it was
 * left. One row per save, with the save's own id as its key, so a second settle (or thirty)
 * changes that row instead of adding one, and two at the same moment cannot both add. Moved
 * back to where Scribe had put it, there is nothing to teach and the row goes.
 */
async function teachOnce(user: Rest, userId: string, itemId: string, before: { areas: string[] }, after: { areas: string[] }): Promise<void> {
  const made = await user.insert('corrections', { id: itemId, user_id: userId, item_id: itemId, kind: 'area', before, after }, { ignoreDuplicates: 'id', returning: true });
  if (!made.ok) return void console.error('could not keep what the card’s chips teach', { item_id: itemId, status: made.status });
  if (made.rows.length > 0) return;
  const kept = await user.select(`corrections?select=before&id=eq.${itemId}&limit=1`);
  const first = (kept.rows[0]?.before as { areas?: unknown } | undefined)?.areas;
  const same = Array.isArray(first) && first.length === after.areas.length && after.areas.every((name) => first.includes(name));
  const changed = same ? await user.remove(`corrections?id=eq.${itemId}`) : await user.update(`corrections?id=eq.${itemId}`, { after });
  if (!changed.ok) console.error('could not keep what the card’s chips teach', { item_id: itemId, status: changed.status });
}

function knownZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

async function cover(context: Context, areaId: string): Promise<Response> {
  const { user, server, userId, deps } = context;
  const [found, profile] = await Promise.all([
    user.select(`areas?select=id,cover_status,cover_path&id=eq.${areaId}&deleted_at=is.null`),
    user.select(`profiles?select=timezone&id=eq.${userId}`),
  ]);
  const area = found.rows[0];
  if (!area) return json({ error: 'not found' }, 404);

  // One statement takes the claim, so two taps paint once. A claim that went nowhere can be taken over.
  const jobId = deps.uuid();
  const now = deps.now();
  const stale = new Date(now.getTime() - COVER_CLAIM_STALE_MS).toISOString();
  const claimed = await user.update(
    `areas?id=eq.${areaId}&deleted_at=is.null&or=(cover_status.neq.painting,cover_claimed_at.is.null,cover_claimed_at.lt."${stale}")`,
    { cover_status: 'painting', cover_job_id: jobId, cover_claimed_at: now.toISOString() },
    true,
  );
  if (claimed.rows.length === 0) return json({ area_id: areaId, status: 'painting' });

  const release = () =>
    user.update(`areas?id=eq.${areaId}&cover_job_id=eq.${jobId}`, { cover_status: area.cover_path ? 'ready' : area.cover_status === 'failed' ? 'failed' : 'none', cover_job_id: null, cover_claimed_at: null });

  const day = localDate(now, String((profile.rows[0] as { timezone?: string } | undefined)?.timezone ?? 'UTC'));
  const counted = await server.rpc('claim_cover_generation', { p_user_id: userId, p_day: day, p_limit: COVER_DAILY_LIMIT });
  if (!counted.ok) {
    await release();
    return json({ error: 'try again' }, 503);
  }
  if (counted.data !== true) {
    await release();
    return json({ error: 'limit', message: COVER_LIMIT_MESSAGE }, 429);
  }
  if (!(await queueJob(context, jobId, 'cover', { area_id: areaId }, coverJob(jobId, areaId, userId)))) {
    await release();
    return json({ error: 'try again' }, 503);
  }
  return json({ area_id: areaId, status: 'painting' });
}

// ------------------------------------------------------------------ refile (PRD 6.4: Delete Area)

async function refile(context: Context, areaId: string, itemIds: string[]): Promise<Response> {
  const { user, server, settings, deps, userId } = context;
  const gone = await user.select(`areas?select=id,name,deleted_at&id=eq.${areaId}`);
  const deleted = gone.rows[0];
  if (!deleted) return json({ error: 'not found' }, 404);
  if (deleted.deleted_at === null || deleted.deleted_at === undefined) return json({ error: 'not_deleted' }, 409);

  const ids = [...new Set(itemIds)].join(',');
  const [itemsResult, linksResult, areasResult] = await Promise.all([
    user.select(`items?select=id,type,title,dek&id=in.(${ids})&deleted_at=is.null`),
    user.select(`item_areas?select=item_id,area_id&item_id=in.(${ids})`),
    user.select(`areas?select=${AREA_REF},sort&deleted_at=is.null&order=sort.asc,created_at.asc`),
  ]);
  // An Area Scribe makes goes after the ones the person already has.
  const lastSort = areasResult.rows.reduce((max, area) => Math.max(max, Number(area.sort) || 0), 0);
  let areas: AreaRef[] = areasResult.rows.map(areaRef);
  const live = new Set(areas.map((area) => area.id));
  const housed = new Set(linksResult.rows.filter((link) => live.has(String(link.area_id))).map((link) => String(link.item_id)));
  // In the order asked for, so the answer is stable. Only saves with no Area left are moved.
  const byId = new Map(itemsResult.rows.map((item) => [String(item.id), item]));
  const saves: RefileSave[] = [];
  for (const id of new Set(itemIds)) {
    const item = byId.get(id);
    if (item && !housed.has(id)) saves.push({ id, type: String(item.type), title: (item.title as string | null) ?? null, dek: (item.dek as string | null) ?? null });
  }
  if (saves.length === 0) return json({ moves: [], created: null });

  const started = deps.now().getTime();
  let raw: unknown = null;
  let usage: { input_tokens: number; output_tokens: number } | null = null;
  let failure: string | null = null;
  if (settings.ai.mode === 'fake') {
    raw = fakeRefileRaw({ saves, areas });
  } else {
    const prompt = refilePrompt({ saves, areas, deletedName: String(deleted.name), language: await userLanguage(context) });
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), REFILE_TIMEOUT_MS);
    try {
      const answer = await respondJson(
        { apiKey: settings.ai.apiKey, fetch: deps.fetch, signal: abort.signal },
        { model: MODELS.triage, instructions: prompt.instructions, content: [{ type: 'input_text', text: prompt.text }], schema: { name: 'refile', schema: REFILE_JSON_SCHEMA }, effort: 'none', maxOutputTokens: 4000 },
      );
      raw = answer.json;
      usage = answer.usage;
    } catch (error) {
      // The saves still get a home (see planRefile). AiError messages carry a status and a code only.
      failure = abort.signal.aborted ? 'timed out' : error instanceof Error && error.name === 'AiError' ? error.message : 'request failed';
      console.error('refile could not ask the model', { area_id: areaId, reason: failure });
    } finally {
      clearTimeout(timer);
    }
  }

  const plan = planRefile(raw, saves, areas, String(deleted.name));
  let created: { id: string; name: string; emoji: string } | null = null;
  let homeId: string | null = null;
  if (plan.home && 'existing' in plan.home) homeId = plan.home.existing.id;
  if (plan.home && 'create' in plan.home) {
    const proposal = plan.home.create;
    const id = deps.uuid();
    const made = await user.insert('areas', { id, user_id: userId, name: proposal.name, emoji: proposal.emoji, created_by: 'ai', cover_style: 'painting', sort: lastSort + 1 });
    if (made.ok) {
      created = { id, ...proposal };
      homeId = id;
    } else if (made.status === 409) {
      // Created a moment ago by the app or the pipeline (the unique index refused ours): use theirs.
      const again = await user.select(`areas?select=${AREA_REF}&deleted_at=is.null`);
      areas = again.rows.map(areaRef);
      homeId = findSimilarArea(proposal.name, areas)?.id ?? null;
    }
    if (!homeId) {
      console.error('refile could not create an Area', { area_id: areaId, status: made.status });
      return json({ error: 'try again' }, 500);
    }
  }

  const target = new Map(plan.moves.map((move) => [move.item_id, move.area_id]));
  const moves = saves.map((save) => ({ item_id: save.id, area_id: target.get(save.id) ?? homeId! }));
  const [written] = await Promise.all([
    user.insert('item_areas', moves.map((move) => ({ ...move, user_id: userId, assigned_by: 'ai' })), { ignoreDuplicates: 'item_id,area_id' }),
    server.insert('job_log', {
      id: deps.uuid(),
      user_id: userId,
      stage: 'refile',
      status: failure ? 'failed' : 'done',
      model: settings.ai.mode === 'fake' ? 'stand-in' : MODELS.triage,
      input_tokens: usage?.input_tokens ?? null,
      output_tokens: usage?.output_tokens ?? null,
      duration_ms: Math.max(0, deps.now().getTime() - started),
      error: failure,
      finished_at: deps.now().toISOString(),
    }),
  ]);
  if (!written.ok) {
    console.error('refile could not file the saves', { area_id: areaId, status: written.status });
    return json({ error: 'try again' }, 500);
  }
  // An Area made here already holds saves: its first cover is painted now. Never this call's problem.
  if (created) await cover(context, created.id).catch(() => null);
  return json({ moves, created });
}

// ------------------------------------------------------------------ recording (M6)

/** How much of a recording's start triage reads to file it. */
const TRIAGE_TRANSCRIPT_CHARS = 6000;

async function recordStart(context: Context, input: CaptureRecordStart): Promise<Response> {
  const { user, userId, deps } = context;
  const [inserted, profileResult] = await Promise.all([
    user.insert(
      'items',
      // A voice note recorded to be added to a save (M14) is a page of it: out of its Area from the first second.
      { id: input.id, user_id: userId, type: 'recording', status: 'recording', title: input.title, title_edited: input.title_edited ?? false, captured_at: input.captured_at, ...(input.joins ? { hidden_in_areas: true } : {}) },
      { ignoreDuplicates: 'id', returning: true },
    ),
    user.select(`profiles?select=timezone&id=eq.${userId}`),
  ]);
  if (!inserted.ok) {
    console.error('could not open the recording', { item_id: input.id, status: inserted.status });
    return json({ error: 'could not save' }, 500);
  }
  if (inserted.rows.length === 0) {
    // Sent again after a dropped connection. An id the caller cannot see belongs to someone else.
    const found = await user.select(`items?select=id,type,status&id=eq.${input.id}`);
    const item = found.rows[0];
    if (!item || item.type !== 'recording') return json({ error: 'conflict' }, 409);
    return json({ id: input.id, status: item.status, duplicate: true });
  }
  const profile = profileResult.rows[0] as { timezone?: string } | undefined;
  const zone = knownZone(input.timezone) ? input.timezone : (profile?.timezone ?? 'UTC');
  const [moved, claim] = await Promise.all([
    profile && profile.timezone !== zone ? user.update(`profiles?id=eq.${userId}`, { timezone: zone }) : null,
    // A recording is one capture, and none starts once the day has its eight hours (PRD 14).
    context.server.rpc('claim_recording_start', {
      p_user_id: userId,
      p_day: localDate(deps.now(), zone),
      p_capture_limit: CAPTURES_PER_DAY,
      p_seconds_limit: RECORDING_SECONDS_PER_DAY,
    }),
  ]);
  if (moved && !moved.ok) console.error('could not keep the time zone', { status: moved.status });
  if (!claim.ok) console.error('could not count the recording', { item_id: input.id, status: claim.status });
  else if (claim.data === 'captures' || claim.data === 'recording') return await overLimit(context, input.id, claim.data);
  return json({ id: input.id, status: 'recording' });
}

async function recordSegment(context: Context, input: CaptureRecordSegment): Promise<Response> {
  const { user, server, userId, settings, deps, token } = context;
  const { id, ord } = input;
  // Read as the caller: a recording that is not theirs is simply not there.
  const [found, known, profileResult] = await Promise.all([
    user.select(`items?select=id,type,status&id=eq.${id}&deleted_at=is.null`),
    user.select(`recording_segments?select=status&item_id=eq.${id}&ord=eq.${ord}&limit=1`),
    user.select(`profiles?select=timezone&id=eq.${userId}`),
  ]);
  const item = found.rows[0];
  if (!item) return json({ error: 'not found' }, 404);
  if (item.type !== 'recording') return json({ error: 'not_a_recording' }, 409);
  // Sent again after a dropped connection: the first call already took it.
  if (known.rows[0]) return json({ id, ord, status: known.rows[0].status === 'failed' ? 'failed' : 'queued', duplicate: true });
  if (item.status !== 'recording') return json({ error: 'closed' }, 409);

  // Where the audio must be is worked out here from who is calling; the phone never names a path.
  // Asked as the caller, so Storage's own policies decide whether this file is theirs to see.
  const path = audioPath(userId, id, ord);
  const check = await deps.fetch(`${settings.supabaseUrl}/storage/v1/object/authenticated/${BUCKET_AUDIO}/${path.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'HEAD',
    headers: { apikey: settings.publishableKey, Authorization: `Bearer ${token}` },
  });
  await check.body?.cancel();
  if (!check.ok) return json({ error: 'audio_missing' }, 409);

  // The app may read its segments but not write them, so the row is written with the server key,
  // for the caller and for the recording that was just read as the caller.
  const stored = await server.insert(
    'recording_segments',
    { item_id: id, user_id: userId, ord, t_start_seconds: input.t_start, t_end_seconds: input.t_end, overlap_seconds: input.overlap, gap_seconds: input.gap, audio_path: path, status: 'queued' },
    { ignoreDuplicates: 'item_id,ord', returning: true },
  );
  if (!stored.ok) {
    console.error('could not note the segment', { item_id: id, ord, status: stored.status });
    return json({ error: 'try again' }, 503);
  }
  if (stored.rows.length === 0) return json({ id, ord, status: 'queued', duplicate: true });

  const jobId = deps.uuid();
  const zone = (profileResult.rows[0] as { timezone?: string } | undefined)?.timezone ?? 'UTC';
  const seconds = Math.max(0, Math.round(input.t_end - input.t_start - input.overlap));
  const [queued, counted] = await Promise.all([
    queueJob(context, jobId, 'segment', { item_id: id }, segmentJob(jobId, id, userId, ord)),
    server.rpc('count_recording', { p_user_id: userId, p_day: localDate(deps.now(), knownZone(zone) ? zone : 'UTC'), p_seconds: seconds }),
  ]);
  if (!counted.ok) console.error('could not count the recorded seconds', { item_id: id, status: counted.status });
  // The segment is kept whatever the count says. Once the day has its eight hours the phone is
  // told, and stops the recording itself with everything it has (PRD 14).
  const usedUp = counted.ok && typeof counted.data === 'number' && counted.data >= RECORDING_SECONDS_PER_DAY ? { limit: true as const } : {};
  if (!queued) {
    // The audio is safe. The read at Stop transcribes whatever is still missing.
    await server.update(`recording_segments?item_id=eq.${id}&user_id=eq.${userId}&ord=eq.${ord}`, { status: 'failed', error: 'could not be queued' });
    return json({ id, ord, status: 'failed', ...usedUp });
  }
  return json({ id, ord, status: 'queued', ...usedUp });
}

async function recordStop(context: Context, input: CaptureRecordStop): Promise<Response> {
  const { user, userId, deps } = context;
  const { id } = input;
  const duration = Math.round(input.duration_seconds);
  // One statement closes it, so Stop sent twice queues one read.
  const closed = await user.update(
    `items?id=eq.${id}&type=eq.recording&status=eq.recording&deleted_at=is.null`,
    {
      status: 'queued',
      error: null,
      duration_seconds: duration,
      title: input.title,
      title_edited: input.title_edited,
      // Kept unless the person asked otherwise: that is read below, with the rest of their profile.
      audio_delete_after: null,
      ...(input.recovered ? { recovered_seconds: duration } : {}),
    },
    true,
  );
  if (!closed.ok) {
    console.error('could not close the recording', { item_id: id, status: closed.status });
    return json({ error: 'try again' }, 503);
  }
  if (closed.rows.length === 0) {
    const found = await user.select(`items?select=id,type&id=eq.${id}&deleted_at=is.null`);
    if (!found.rows[0]) return json({ error: 'not found' }, 404);
    if (found.rows[0].type !== 'recording') return json({ error: 'not_a_recording' }, 409);
    return await existing(context, { id });
  }

  const [areasResult, profileResult, goalsResult, correctionsResult, factsResult, heard, links] = await Promise.all([
    user.select(`areas?select=${AREA_REF}&deleted_at=is.null&order=sort.asc,created_at.asc`),
    user.select(`profiles?select=timezone,settings&id=eq.${userId}`),
    user.select('goals?select=text,emoji&active=is.true&order=sort.asc'),
    user.select('corrections?select=before,after&kind=eq.area&order=created_at.desc&limit=20'),
    user.select(FACTS),
    user.select(`recording_segments?select=ord,text&item_id=eq.${id}&status=eq.done&order=ord.asc&limit=8`),
    user.select(`item_areas?select=area_id,assigned_by&item_id=eq.${id}`),
  ]);
  const areas: AreaRef[] = areasResult.rows.map(areaRef);
  const zone = (profileResult.rows[0] as { timezone?: string } | undefined)?.timezone ?? 'UTC';
  // "Keep original audio" off (Profile): this recording's audio goes seven days after it ended.
  // If the write fails the audio is simply kept, which is the safe side to fail on.
  const goes = audioDeleteAfterFor(deps.now(), (profileResult.rows[0] as { settings?: { keep_audio?: boolean } | null } | undefined)?.settings);
  if (goes) {
    const dated = await user.update(`items?id=eq.${id}&type=eq.recording&audio_deleted_at=is.null`, { audio_delete_after: goes });
    if (!dated.ok) console.error('could not date the audio', { item_id: id, status: dated.status });
  }
  const said = heard.rows.map((row) => String(row.text ?? '').trim()).filter(Boolean).join(' ').slice(0, TRIAGE_TRANSCRIPT_CHARS);

  const started = deps.now().getTime();
  const outcome = await triage(context, { id, type: 'recording', text: said ? `${input.title}\n${said}` : input.title }, {
    areas,
    goals: goalsResult.rows.map((goal) => ({ text: String(goal.text), emoji: (goal.emoji as string | null) ?? null })),
    corrections: correctionsResult.rows.map(correction).filter((entry): entry is AreaCorrection => entry !== null),
    facts: factTexts(factsResult.rows),
    today: localDate(deps.now(), knownZone(zone) ? zone : 'UTC'),
    link: null,
    language: languageOf((profileResult.rows[0] as { settings?: { language?: unknown } | null } | undefined)?.settings),
  });
  // A recording's reminder comes from the full read, which hears all of it.
  const result: TriageResult | null = outcome.result ? { ...outcome.result, reminder: null } : null;

  // Where it was filed after its first minute stays unless the person chose, or Scribe is now sure of somewhere else.
  const current = links.rows.map((row) => ({ area_id: String(row.area_id), user: row.assigned_by === 'user' }));
  const confident = result ? confidentAreaIds(result) : [];
  const replace = confident.length > 0 && !current.some((link) => link.user);
  const filed = replace ? confident : current.map((link) => link.area_id);
  const stale = replace ? current.filter((link) => !confident.includes(link.area_id)).map((link) => link.area_id) : [];

  const [areasWrite, , , , queued] = await Promise.all([
    replace ? user.insert('item_areas', confident.map((area_id) => ({ item_id: id, area_id, user_id: userId, assigned_by: 'ai' })), { ignoreDuplicates: 'item_id,area_id' }) : null,
    stale.length > 0 ? user.remove(`item_areas?item_id=eq.${id}&area_id=in.(${stale.map((area) => `"${area}"`).join(',')})`) : null,
    result ? user.update(`items?id=eq.${id}`, { triage: result }) : null,
    context.server.insert('job_log', {
      id: deps.uuid(),
      user_id: userId,
      item_id: id,
      stage: 'triage',
      status: result ? 'done' : 'failed',
      model: context.settings.ai.mode === 'fake' ? 'stand-in' : MODELS.triage,
      input_tokens: outcome.usage?.input_tokens ?? null,
      output_tokens: outcome.usage?.output_tokens ?? null,
      duration_ms: Math.max(0, deps.now().getTime() - started),
      error: outcome.error,
      finished_at: deps.now().toISOString(),
    }),
    enqueue(context, id),
  ]);
  if (areasWrite && !areasWrite.ok) console.error('could not file the recording', { item_id: id, status: areasWrite.status });

  return json({ id, status: queued ? 'queued' : 'failed', area_ids: areasWrite && !areasWrite.ok ? current.map((link) => link.area_id) : filed, triage: result, reminder: null });
}

async function retranscribe(context: Context, id: string): Promise<Response> {
  const { user, server, userId, deps } = context;
  const found = await user.select(`items?select=id,type,status,rewriting,audio_delete_after,audio_deleted_at&id=eq.${id}&deleted_at=is.null`);
  const item = found.rows[0];
  if (!item) return json({ error: 'not found' }, 404);
  if (item.type !== 'recording') return json({ error: 'not_a_recording' }, 409);
  if (item.rewriting === true) {
    // A second tap while it runs starts nothing new. Written for another reason (something is
    // being added to it, M14), it cannot be transcribed now, and saying "transcribing" would be untrue.
    const running = await user.select(`job_log?select=id&item_id=eq.${id}&stage=eq.retranscribe&status=in.(queued,running)&limit=1`);
    return running.rows.length > 0 ? json({ id, status: 'transcribing' }) : json({ error: 'busy' }, 409);
  }
  if (item.status !== 'ready') return json({ error: 'not_ready' }, 409);
  // Audio with no day to go is kept for good (M10); with one, it is there until that day.
  const kept = !item.audio_deleted_at && (typeof item.audio_delete_after !== 'string' || Date.parse(item.audio_delete_after) > deps.now().getTime());
  if (!kept) return json({ error: 'audio_gone' }, 409);

  // One statement marks the save, so two taps cannot queue two passes. The save stays readable meanwhile.
  const claimed = await user.update(`items?id=eq.${id}&status=eq.ready&rewriting=is.false&deleted_at=is.null`, { rewriting: true }, true);
  if (claimed.rows.length === 0) return json({ error: 'busy' }, 409);

  const jobId = deps.uuid();
  // Each segment keeps its text until the new one is in.
  const reset = await server.update(`recording_segments?item_id=eq.${id}&user_id=eq.${userId}&audio_path=not.is.null`, { status: 'queued', attempts: 0, error: null });
  if (!reset.ok || !(await queueJob(context, jobId, 'retranscribe', { item_id: id }, retranscribeJob(jobId, id, userId)))) {
    await user.update(`items?id=eq.${id}`, { rewriting: false });
    return json({ error: 'try again' }, 503);
  }
  return json({ id, status: 'transcribing' });
}
