// The stages of reading one save (PRD 10.3): extract, understand, embed, finish, then settle
// where it is filed. Cover art is in cover.ts, rewrites in rewrite.ts. `relate` arrives with M7.
//
// Rules every stage keeps:
//   * It names the owner in every read and write of the person's data. The server key bypasses
//     row-level security, so this filter is what keeps one person's job off another's rows.
//   * It can run twice and leave the same rows (a retried step, a redelivered job).
//   * It writes what it produced itself and returns only ids and counts. In the durable
//     function the return value is checkpointed, and nothing a person saved belongs there.
//   * A failure the person should be told about is returned as { failed: message }; anything
//     else is thrown, and the caller decides whether to try again.
import { findSimilarArea } from '@scribe/shared/areas';
import { BUCKET_ORIGINALS } from '@scribe/shared/capture';
import { parseChatTurns } from '@scribe/shared/chat';
import { chunkText } from '@scribe/shared/chunk';
import { localDate } from '@scribe/shared/dates';
import { isImageType, type ItemType, sourceLine } from '@scribe/shared/items';
import { normalizeNewArea, type AreaRef, type ProposedArea } from '@scribe/shared/triage';
import { normalizeUnderstand } from '@scribe/shared/understand';

import { type PipelineDeps, PermanentError, type Row, type Usage } from './types';

export type Job = { job_id: string; item_id: string; user_id: string };

/** The review card stays up for 10 seconds. The pipeline files an unplaced save only after that. */
export const SETTLE_AFTER_SECONDS = 15;
export const FAILED = 'Something went wrong while reading this.';
const FALLBACK_AREA: ProposedArea = { name: 'Unsorted', emoji: '📁' };

export type Understood = { area_ids: string[]; new_area: ProposedArea | null; context: string };
export type StageResult<T = object> = ({ ok: true } & T) | { skipped: true } | { failed: string };

type Item = {
  id: string;
  user_id: string;
  type: ItemType;
  status: string;
  raw_text: string | null;
  context_note: string | null;
  article?: { hero?: { path: string; focus: string | null } | null } | null;
  title: string | null;
  title_edited: boolean;
  dek: string | null;
  original_path: string | null;
  original_mime: string | null;
  original_name: string | null;
  original_width: number | null;
  original_height: number | null;
  triage: { areas?: { area_id?: string }[]; new_area?: unknown } | null;
  captured_at: string;
  created_at: string;
};

const ITEM_COLUMNS =
  'id,user_id,type,status,raw_text,context_note,title,title_edited,dek,article,original_path,original_mime,original_name,original_width,original_height,triage,captured_at,created_at';

/** The save, if it still exists and belongs to the job's owner. A removed save is simply skipped. */
export async function loadItem(job: Job, deps: PipelineDeps): Promise<Item | null> {
  const rows = await deps.db.select<Item>('items', { id: job.item_id, user_id: job.user_id, deleted_at: null }, { columns: ITEM_COLUMNS, limit: 1 });
  return rows[0] ?? null;
}

const owned = (job: Job) => ({ id: job.item_id, user_id: job.user_id });

export async function logStage(job: Job, deps: PipelineDeps, stage: string, startedMs: number, usage: Usage | null): Promise<void> {
  const finished = deps.now();
  await deps.db.insert('job_log', {
    user_id: job.user_id,
    item_id: job.item_id,
    stage,
    status: 'done',
    model: usage?.model ?? null,
    input_tokens: usage?.input_tokens ?? null,
    output_tokens: usage?.output_tokens ?? null,
    duration_ms: Math.max(0, Date.parse(finished) - startedMs),
    finished_at: finished,
  });
}

/** Runs a stage body and turns a PermanentError into a result, so the caller need not know the class. */
async function guarded<T>(body: () => Promise<StageResult<T>>): Promise<StageResult<T>> {
  try {
    return await body();
  } catch (error) {
    if (error instanceof PermanentError) return { failed: error.message };
    throw error;
  }
}

/** A short fingerprint of the context note, to notice a note typed while the save was being read. */
function fingerprint(text: string | null): string {
  let hash = 2166136261;
  for (const char of text ?? '') hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return `${(text ?? '').length}:${hash.toString(36)}`;
}

// ------------------------------------------------------------------ extract

export function extract(job: Job, deps: PipelineDeps): Promise<StageResult<{ chars: number }>> {
  return guarded<{ chars: number }>(async () => {
    const item = await loadItem(job, deps);
    if (!item) return { skipped: true };
    const started = Date.parse(deps.now());
    await deps.db.update('job_log', { id: job.job_id }, { status: 'running' });
    await deps.db.update('items', owned(job), { status: 'extracting', error: null });
    const attempt = Math.max(1, (await deps.db.select('job_log', { item_id: job.item_id, stage: 'ingest' }, { columns: 'id' })).length);

    if (item.type === 'note' || item.type === 'chat') {
      if (!item.raw_text?.trim()) {
        throw new PermanentError(item.type === 'chat' ? 'Links to AI chats can’t be read yet. Paste the conversation instead.' : 'This note is empty.');
      }
      deps.ai.checkText?.({ type: item.type, text: item.raw_text, attempt });
      await logStage(job, deps, 'extract', started, null);
      return { ok: true, chars: item.raw_text.length };
    }

    // Already read by an earlier run of this job or by a run that failed later: keep that text.
    if (item.raw_text !== null) {
      await logStage(job, deps, 'extract', started, null);
      return { ok: true, chars: item.raw_text.length };
    }
    if (!item.original_path) throw new PermanentError('The file for this save is missing.');
    let bytes: Uint8Array;
    try {
      bytes = await deps.db.download(BUCKET_ORIGINALS, item.original_path);
    } catch (error) {
      // Storage answers 400 or 404 for a file that is not there. Anything else may pass.
      if (/failed with 40[04]$/.test((error as Error).message)) throw new PermanentError('The file didn’t finish uploading. Save it again.');
      throw error;
    }
    const read = await deps.ai.read({
      kind: item.original_mime === 'application/pdf' ? 'pdf' : 'image',
      bytes,
      name: item.original_name,
      type: item.type,
      width: item.original_width,
      height: item.original_height,
      attempt,
    });
    await deps.db.update('items', owned(job), { raw_text: read.text });
    await logStage(job, deps, 'extract', started, read.usage);
    return { ok: true, chars: read.text.length };
  });
}

// ------------------------------------------------------------------ understand

export function understand(job: Job, deps: PipelineDeps, options: { again?: boolean } = {}): Promise<StageResult<Understood>> {
  return guarded<Understood>(async () => {
    const item = await loadItem(job, deps);
    if (!item) return { skipped: true };
    const started = Date.parse(deps.now());
    if (!options.again) await deps.db.update('items', owned(job), { status: 'understanding' });

    const [areas, goals, profiles] = await Promise.all([
      deps.db.select<AreaRef>('areas', { user_id: job.user_id, deleted_at: null }, { columns: 'id,name,emoji' }),
      deps.db.select<{ id: string; text: string; emoji: string | null }>('goals', { user_id: job.user_id, active: true }, { columns: 'id,text,emoji' }),
      deps.db.select<{ timezone: string | null; settings: { suggestions_on?: boolean } | null }>('profiles', { id: job.user_id }, { columns: 'timezone,settings', limit: 1 }),
    ]);
    const timeZone = profiles[0]?.timezone ?? 'UTC';
    const rawText = item.raw_text ?? '';
    const turns = item.type === 'chat' ? parseChatTurns(rawText) : [];

    const answer = await deps.ai.understand({
      type: item.type,
      rawText,
      contextNote: item.context_note,
      areas,
      goals,
      today: localDate(new Date(deps.now()), timeZone),
      hasTurns: turns.length > 0,
      width: item.original_width,
      height: item.original_height,
    });
    // An image save's article opens with the picture itself. A screenshot is read from the top.
    // A rewrite never loses the picture the article already opened with.
    const saved = isImageType(item.type) && item.original_path ? { path: item.original_path, focus: item.type === 'screenshot' ? 'top' : 'center' } : null;
    const kept = options.again && item.article?.hero?.path ? { path: item.article.hero.path, focus: item.article.hero.focus ?? null } : null;
    const hero = saved ?? kept;
    const result = normalizeUnderstand(answer.raw, { type: item.type, areas, goals, turns, hero });
    if (!result) throw new Error('understand answer was not usable');

    // A headline the person edited stays theirs (PRD 10.3, rewrites).
    const title = item.title_edited && item.title ? item.title : result.title;
    const source = sourceLine(item.type, item.captured_at, timeZone);
    await deps.db.update('items', owned(job), {
      title,
      dek: result.dek,
      view: result.view,
      view_data: result.view_data,
      article: result.article ? { ...result.article, headline: title, source_line: source } : null,
      source_line: source,
    });

    const mine = { item_id: job.item_id, user_id: job.user_id };
    const existing = await deps.db.select<{ user_edited: boolean }>('actionables', mine, { columns: 'user_edited' });
    if (!existing.some((row) => row.user_edited)) {
      await deps.db.remove('actionables', mine);
      await deps.db.insert('actionables', result.actionables.map((entry, ord) => ({ ...mine, ord, ...entry })));
    }
    await deps.db.remove('places', mine);
    await deps.db.insert('places', result.places.map((entry, ord) => ({ ...mine, ord, ...entry })));
    await deps.db.insert('item_goals', result.goal_ids.map((goal_id) => ({ ...mine, goal_id })), { onConflict: 'item_id,goal_id' });

    // One suggestion per save. If triage already made one, or the person dealt with it, leave it.
    if (result.reminder && profiles[0]?.settings?.suggestions_on !== false) {
      const suggested = await deps.db.select('reminders', { user_id: job.user_id, source_item_id: job.item_id }, { columns: 'id', limit: 1 });
      if (suggested.length === 0) {
        await deps.db.insert('reminders', { user_id: job.user_id, ...result.reminder, status: 'suggested', created_via: 'suggestion', source_item_id: job.item_id });
      }
    }

    await logStage(job, deps, options.again ? 'understand-again' : 'understand', started, answer.usage);
    return { ok: true, area_ids: result.area_ids, new_area: result.new_area, context: fingerprint(item.context_note) };
  });
}

// ------------------------------------------------------------------ embed

/** `quiet` leaves the status alone: a rewrite must not turn a readable save back into "Reading…". */
export function embed(job: Job, deps: PipelineDeps, options: { quiet?: boolean } = {}): Promise<StageResult<{ chunks: number }>> {
  return guarded<{ chunks: number }>(async () => {
    const item = await loadItem(job, deps);
    if (!item) return { skipped: true };
    const started = Date.parse(deps.now());
    if (!options.quiet) await deps.db.update('items', owned(job), { status: 'embedding' });

    // A photo with nothing to read is still findable by what Scribe called it.
    const text = item.raw_text?.trim() || [item.title, item.dek].filter(Boolean).join('. ');
    const chunks = chunkText(text);
    const mine = { item_id: job.item_id, user_id: job.user_id };
    let usage: Usage | null = null;
    let vectors: number[][] = [];
    if (chunks.length > 0) ({ vectors, usage } = await deps.ai.embed(chunks.map((chunk) => chunk.content)));
    await deps.db.remove('item_chunks', mine);
    await deps.db.insert('item_chunks', chunks.map((chunk, index) => ({ ...mine, ord: chunk.ord, content: chunk.content, embedding: JSON.stringify(vectors[index]) })));
    await logStage(job, deps, 'embed', started, usage);
    return { ok: true, chunks: chunks.length };
  });
}

// ------------------------------------------------------------------ finish

/** Marks the save ready, unless the context note changed since it was read: then it asks for another read. */
export function finish(job: Job, deps: PipelineDeps, readWith: string | null): Promise<StageResult<{ reread: boolean }>> {
  return guarded<{ reread: boolean }>(async () => {
    const item = await loadItem(job, deps);
    if (!item) return { skipped: true };
    if (readWith !== null && fingerprint(item.context_note) !== readWith) return { ok: true, reread: true };
    await deps.db.update('items', owned(job), { status: 'ready', error: null });
    await deps.db.update('job_log', { id: job.job_id }, { status: 'done', finished_at: deps.now() });
    return { ok: true, reread: false };
  });
}

export async function fail(job: Job, deps: PipelineDeps, message: string, detail: string): Promise<void> {
  await deps.db.update('items', { ...owned(job), deleted_at: null }, { status: 'failed', error: message });
  await deps.db.update('job_log', { id: job.job_id }, { status: 'failed', error: detail.slice(0, 500), finished_at: deps.now() });
}

// ------------------------------------------------------------------ settle (PRD 6.13, "when nothing fits")

type AreaRow = AreaRef & { created_by?: string; sort?: number };

/**
 * Decides where the save lives once it has been read.
 *   * Nobody placed it (Scribe was unsure and the card was skipped, ignored or never seen):
 *     file it where the full read points, or create the proposed Area. If the review card may
 *     still be open, ask to be called again later instead (`wait_seconds`).
 *   * It sits alone in an Area Scribe created, and the full read found an existing Area that
 *     fits: move it there and remove the empty Area.
 *   * The person placed it: leave it.
 */
export async function settle(job: Job, deps: PipelineDeps, understood: Understood, late: boolean): Promise<{ wait_seconds: number }> {
  const done = { wait_seconds: 0 };
  const item = await loadItem(job, deps);
  if (!item) return done;
  const mine = { item_id: job.item_id, user_id: job.user_id };
  const links = await deps.db.select<{ area_id: string; assigned_by: string }>('item_areas', mine, { columns: 'area_id,assigned_by' });

  if (links.length === 0) {
    if (!late) {
      const age = (Date.parse(deps.now()) - Date.parse(item.created_at)) / 1000;
      if (age < SETTLE_AFTER_SECONDS) return { wait_seconds: Math.ceil(SETTLE_AFTER_SECONDS - age) };
    }
    await fileUnplaced(job, deps, item, understood);
    return done;
  }

  if (links.length !== 1 || links[0].assigned_by !== 'ai' || understood.area_ids.length === 0 || understood.area_ids.includes(links[0].area_id)) return done;
  const [current] = await deps.db.select<AreaRow>('areas', { id: links[0].area_id, user_id: job.user_id, deleted_at: null }, { columns: 'id,name,emoji,created_by', limit: 1 });
  if (current?.created_by !== 'ai') return done;
  const held = await deps.db.select('item_areas', { area_id: current.id, user_id: job.user_id }, { columns: 'item_id', limit: 2 });
  if (held.length !== 1) return done;
  const targets = await deps.db.select<AreaRow>('areas', { id: understood.area_ids, user_id: job.user_id, deleted_at: null }, { columns: 'id' });
  if (targets.length === 0) return done;

  await deps.db.insert('item_areas', targets.map((area) => ({ ...mine, area_id: area.id, assigned_by: 'ai' })), { onConflict: 'item_id,area_id' });
  await deps.db.remove('item_areas', { ...mine, area_id: current.id });
  await deps.db.update('areas', { id: current.id, user_id: job.user_id }, { deleted_at: deps.now() });
  return done;
}

async function fileUnplaced(job: Job, deps: PipelineDeps, item: Item, understood: Understood): Promise<void> {
  const liveAreas = () => deps.db.select<AreaRow>('areas', { user_id: job.user_id, deleted_at: null }, { columns: 'id,name,emoji,sort' });
  let live = await liveAreas();
  let targets = understood.area_ids.filter((id) => live.some((area) => area.id === id));

  if (targets.length === 0) {
    const guess = item.triage?.areas?.[0]?.area_id;
    const proposal = understood.new_area ?? normalizeNewArea(item.triage?.new_area) ?? (guess && live.some((area) => area.id === guess) ? null : FALLBACK_AREA);
    if (!proposal) {
      targets = [guess!];
    } else {
      // Never an Area whose name repeats or nearly repeats one the person already has.
      let home = findSimilarArea(proposal.name, live);
      if (!home) {
        const id = crypto.randomUUID();
        try {
          // After the Areas the person already has, not among them.
          const sort = live.reduce((max, area) => Math.max(max, Number(area.sort) || 0), 0) + 1;
          await deps.db.insert('areas', { id, user_id: job.user_id, name: proposal.name, emoji: proposal.emoji, created_by: 'ai', cover_style: 'painting', sort });
          home = { id, ...proposal };
        } catch (error) {
          // The app created the same Area a moment ago (the unique index refused ours): use theirs.
          if (!/failed with 409$/.test((error as Error).message)) throw error;
          live = await liveAreas();
          home = findSimilarArea(proposal.name, live);
          if (!home) throw error;
        }
      }
      targets = [home.id];
    }
  }
  await deps.db.insert('item_areas', targets.map((area_id) => ({ item_id: job.item_id, area_id, user_id: job.user_id, assigned_by: 'ai' })), { onConflict: 'item_id,area_id' });
}

export type { Row };
