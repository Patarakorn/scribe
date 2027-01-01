// The stages of reading one save (PRD 10.3): extract, understand, embed, finish, then settle
// where it is filed. Cover art is in cover.ts, rewrites in rewrite.ts, proposals to combine or
// link saves in relate.ts, and the guide a combination becomes in combine.ts.
//
// Rules every stage keeps:
//   * It names the owner in every read and write of the person's data. The server key bypasses
//     row-level security, so this filter is what keeps one person's job off another's rows.
//   * It can run twice and leave the same rows (a retried step, a redelivered job).
//   * It writes what it produced itself and returns only ids and counts. In the durable
//     function the return value is checkpointed, and nothing a person saved belongs there.
//   * A failure the person should be told about is returned as { failed: message }; anything
//     else is thrown, and the caller decides whether to try again.
import { BUCKET_DERIVED, BUCKET_ORIGINALS } from '@scribe/shared/capture';
import { parseChatTurns } from '@scribe/shared/chat';
import { languageOf } from '@scribe/shared/language';
import { chunkText, chunkTranscript } from '@scribe/shared/chunk';
import { localDate, shortDate } from '@scribe/shared/dates';
import { articleWords } from '@scribe/shared/edits';
import { isImageType, isLinkType, isVideoType, type ItemType, sourceLine } from '@scribe/shared/items';
import { startsLikeJpeg } from '@scribe/shared/jpeg';
import { isLinkPlatform, linkPreamble, linkRawText, linkSourceLine, parseLink, parseTimedText, readLinkRawText, type ResolvedLink } from '@scribe/shared/links';
import { draftToRow } from '@scribe/shared/reminder-draft';
import { isDuplicateReminder, MAX_KNOWN_REMINDERS } from '@scribe/shared/reminder-duplicates';
import type { AreaRef, ProposedArea } from '@scribe/shared/triage';
import { type Article, DeckData, FollowAlongData, normalizeUnderstand } from '@scribe/shared/understand';

import { readSlides } from './deck';
import { fileShown, fileUnplaced } from './filing';
import { filedWhere, followReminders } from './follow';
import { loadKnownPlaces, storePlaces } from './places';
import { attachedView, attachedWords, chapterLong, loadAttached, loadNotes, LONG_TRANSCRIPT_CHARS, matchSlides, type Note, readRecording, recordingView, searchLines } from './recording';
import { type LinkPending, type LinkStep, type PipelineDeps, PermanentError, type Row, type Usage } from './types';

export type Job = { job_id: string; item_id: string; user_id: string };
export { fileShown };

/** The review card stays up for 10 seconds. The pipeline files an unplaced save only after that. */
export const SETTLE_AFTER_SECONDS = 15;
export const FAILED = 'Something went wrong while reading this.';
export const LINK_UNREADABLE = 'Couldn’t read this link.';
/** A file from the share card that is not the JPEG it was saved as. */
export const NOT_A_PICTURE = 'This isn’t a picture Scribe can read.';
/** Ends the text kept for a link while its reader is still working: what is there is only part of it. */
export const READING_MARK = '\n\n[[reading]]';
const LINK_READER = 'link-reader';

/** `deck_pages` is how many pages the deck stages have to draw: 0 for anything that is not a deck. */
export type Understood = {
  area_ids: string[];
  new_area: ProposedArea | null;
  context: string;
  deck_pages: number;
  /** The save was moved away while the model was reading, so its suggestion was left for a read that knows where it is. */
  unsettled: boolean;
};
export type StageResult<T = object> = ({ ok: true } & T) | { skipped: true } | { failed: string };

type Item = {
  id: string;
  user_id: string;
  type: ItemType;
  status: string;
  raw_text: string | null;
  context_note: string | null;
  /** `pages` is filled for a combined guide: its sources, which a rewrite keeps. */
  article?: { hero?: { path: string; focus: string | null } | null; pages?: Article['pages']; blocks?: Article['blocks']; marks?: Article['marks'] } | null;
  source_line?: string | null;
  view?: string | null;
  view_data?: unknown;
  title: string | null;
  title_edited: boolean;
  /** The person edited the summary line or the article's words (M12): a rewrite keeps them. */
  text_edited?: boolean;
  dek: string | null;
  original_path: string | null;
  original_mime: string | null;
  original_name: string | null;
  original_width: number | null;
  original_height: number | null;
  source_url: string | null;
  source_platform: string | null;
  source_author: string | null;
  duration_seconds: number | null;
  /** A recording whose audio the sweeper has deleted. */
  audio_deleted_at: string | null;
  thumb_path: string | null;
  /** The phone whose share card made this save with its capture token (M15). Null when the app made it. */
  card_device_id?: string | null;
  /** A page of a guide (M7, M13): not shown in its Areas as a save, and so not filed or painted for by itself. */
  hidden_in_areas: boolean | null;
  /** The context note changed after Scribe filed the save: the next read files it again by the note (M13). */
  note_changed: boolean | null;
  triage: { areas?: { area_id?: string }[]; new_area?: unknown } | null;
  captured_at: string;
  created_at: string;
};

const ITEM_COLUMNS =
  'id,user_id,type,status,raw_text,context_note,title,title_edited,text_edited,dek,article,source_line,view,view_data,original_path,original_mime,original_name,original_width,original_height,source_url,source_platform,source_author,duration_seconds,audio_deleted_at,thumb_path,hidden_in_areas,note_changed,triage,captured_at,created_at,card_device_id';

/** The save, if it still exists and belongs to the job's owner. A removed save is simply skipped. */
export async function loadItem(job: Pick<Job, 'item_id' | 'user_id'>, deps: Pick<PipelineDeps, 'db'>): Promise<Item | null> {
  const rows = await deps.db.select<Item>('items', { id: job.item_id, user_id: job.user_id, deleted_at: null }, { columns: ITEM_COLUMNS, limit: 1 });
  return rows[0] ?? null;
}

const owned = (job: Job) => ({ id: job.item_id, user_id: job.user_id });

export const DELETED_MEANWHILE = 'deleted while it was being read';

/**
 * A job found its save deleted. A deleted save can still come back (Undo, for an hour), so it is
 * not left as the job found it: one that was being written again is not any more, and one that
 * was never read says it could not be read, which is what offers "Try again". Nothing is written
 * to a save that is there, or to one that is gone for good.
 */
export async function leaveDeleted(job: Pick<Job, 'item_id' | 'user_id'>, deps: Pick<PipelineDeps, 'db'>): Promise<void> {
  const [row] = await deps.db.select<{ status: string; rewriting: boolean | null; deleted_at: string | null }>('items', owned(job as Job), { columns: 'status,rewriting,deleted_at', limit: 1 });
  if (!row || row.deleted_at === null) return;
  if (row.rewriting === true) await deps.db.update('items', owned(job as Job), { rewriting: false });
  else if (row.status !== 'ready' && row.status !== 'failed' && row.status !== 'recording') await deps.db.update('items', owned(job as Job), { status: 'failed', error: DELETED_MEANWHILE });
}

export async function logStage(job: Job, deps: PipelineDeps, stage: string, startedMs: number, usage: Usage | null, credits: number | null = null): Promise<void> {
  const finished = deps.now();
  await deps.db.insert('job_log', {
    user_id: job.user_id,
    item_id: job.item_id,
    stage,
    status: 'done',
    model: usage?.model ?? null,
    input_tokens: usage?.input_tokens ?? null,
    output_tokens: usage?.output_tokens ?? null,
    ...(credits === null ? {} : { credits }),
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
export function fingerprint(text: string | null): string {
  let hash = 2166136261;
  for (const char of text ?? '') hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return `${(text ?? '').length}:${hash.toString(36)}`;
}

// ------------------------------------------------------------------ extract

/** A save made from a link: a reel, a video, a web page, or a shared AI chat with nothing pasted. */
const isLinkSave = (item: Item) => Boolean(item.source_url) && (isLinkType(item.type) || (item.type === 'chat' && (!item.raw_text?.trim() || item.raw_text.endsWith(READING_MARK))));
const linkOf = (item: Item) => (item.source_url ? parseLink(item.source_url) : null);
/** What the row holds of a link read so far: the inverse of `keepLink`. */
function knownLink(item: Item): ResolvedLink {
  const raw = (item.raw_text ?? '').replace(READING_MARK, '');
  return { ...readLinkRawText(raw), duration_seconds: item.duration_seconds, thumbnail_url: null, credits: 0 };
}

export type Extracted = { chars: number; pending?: LinkPending };

/**
 * Writes down what the link reader has so far. While it is still working the text ends with
 * READING_MARK, so a run that starts over knows the text is partial and reads the link again.
 */
async function keepLink(job: Job, deps: PipelineDeps, item: Item, step: LinkStep, started: number): Promise<StageResult<Extracted>> {
  const { media } = step;
  // A shared chat is kept as its turns, exactly like a pasted one.
  const text = item.type === 'chat' && step.status === 'done' ? (media.text ?? '') : linkRawText(media);
  const patch: Row = { raw_text: step.status === 'waiting' ? text + READING_MARK : text };
  if (media.author) patch.source_author = media.author.slice(0, 200);
  if (media.duration_seconds !== null) patch.duration_seconds = media.duration_seconds;
  if (media.thumbnail_url && !item.thumb_path) {
    const picture = await deps.links.picture(media.thumbnail_url);
    if (picture) {
      const path = `${job.user_id}/${job.item_id}/thumb.jpg`;
      await deps.db.upload(BUCKET_DERIVED, path, picture.bytes, picture.contentType);
      patch.thumb_path = path;
    }
  }
  await deps.db.update('items', owned(job), patch);
  await logStage(job, deps, 'extract', started, { model: LINK_READER, input_tokens: 0, output_tokens: 0 }, media.credits);
  return step.status === 'waiting' ? { ok: true, chars: text.length, pending: step.pending } : { ok: true, chars: text.length };
}

/** Asks the link reader about a job it left running. Runs after a wait, as its own step. */
export function extractPoll(job: Job, deps: PipelineDeps, pending: LinkPending): Promise<StageResult<Extracted>> {
  return guarded<Extracted>(async () => {
    const item = await loadItem(job, deps);
    if (!item) return { skipped: true };
    const started = Date.parse(deps.now());
    // Already finished by an earlier try of this step.
    if (item.raw_text !== null && !item.raw_text.endsWith(READING_MARK)) return { ok: true, chars: item.raw_text.length };
    if (item.type === 'recording') return keepRecording(job, deps, pending.polls + 1, started);
    const link = linkOf(item);
    if (!link) throw new PermanentError(LINK_UNREADABLE);
    return keepLink(job, deps, item, await deps.links.resume(link, pending, knownLink(item)), started);
  });
}

/** One look at a recording's segments: still waiting for some, or stitched into its transcript. */
async function keepRecording(job: Job, deps: PipelineDeps, round: number, started: number): Promise<StageResult<Extracted>> {
  const read = await readRecording(job, deps, round);
  if (!read.pending) await logStage(job, deps, 'extract', started, null);
  return read;
}

export function extract(job: Job, deps: PipelineDeps): Promise<StageResult<Extracted>> {
  return guarded<Extracted>(async () => {
    const item = await loadItem(job, deps);
    if (!item) return { skipped: true };
    const started = Date.parse(deps.now());
    await deps.db.update('job_log', { id: job.job_id }, { status: 'running' });
    await deps.db.update('items', owned(job), { status: 'extracting', error: null });
    const attempt = Math.max(1, (await deps.db.select('job_log', { item_id: job.item_id, stage: 'ingest' }, { columns: 'id' })).length);

    if (isLinkSave(item)) {
      // Already read by an earlier run: keep that text. Partial text (a wait that was cut short) is read again.
      if (item.raw_text !== null && !item.raw_text.endsWith(READING_MARK)) {
        await logStage(job, deps, 'extract', started, null);
        return { ok: true, chars: item.raw_text.length };
      }
      const link = linkOf(item);
      if (!link) throw new PermanentError(LINK_UNREADABLE);
      return keepLink(job, deps, item, await deps.links.read(link), started);
    }

    if (item.type === 'note' || item.type === 'chat') {
      if (!item.raw_text?.trim()) throw new PermanentError(item.type === 'chat' ? 'This chat is empty.' : 'This note is empty.');
      deps.ai.checkText?.({ type: item.type, text: item.raw_text, attempt });
      await logStage(job, deps, 'extract', started, null);
      return { ok: true, chars: item.raw_text.length };
    }

    // Already read by an earlier run of this job or by a run that failed later: keep that text.
    if (item.raw_text !== null) {
      await logStage(job, deps, 'extract', started, null);
      return { ok: true, chars: item.raw_text.length };
    }
    // A recording is read from its segments, most of them transcribed while it was being made.
    if (item.type === 'recording') return keepRecording(job, deps, 0, started);
    if (!item.original_path) throw new PermanentError(isLinkType(item.type) ? LINK_UNREADABLE : 'The file for this save is missing.');
    let bytes: Uint8Array;
    try {
      bytes = await deps.db.download(BUCKET_ORIGINALS, item.original_path);
    } catch (error) {
      // Storage answers 400 or 404 for a file that is not there. Anything else may pass.
      if (/failed with 40[04]$/.test((error as Error).message)) throw new PermanentError('The file didn’t finish uploading. Save it again.');
      throw error;
    }
    // A picture from the share card (M15) was put at an address the server signed, without a
    // session, and Storage checked only what it was declared as. Whatever does not begin as a
    // JPEG does is not read by a model: it fails here, as what it is.
    if (item.card_device_id && !startsLikeJpeg(bytes)) throw new PermanentError(NOT_A_PICTURE);
    const pdf = item.original_mime === 'application/pdf';
    // A PDF of slides is counted here too: the stand-in model reads the words the file holds.
    const slides = pdf ? await readSlides(deps, bytes) : null;
    const read = await deps.ai.read({
      kind: pdf ? 'pdf' : 'image',
      ...(slides ? { pages: slides.texts } : {}),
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

/** How many open and suggested reminders are read to find the newest (the store reads oldest first). */
const KNOWN_REMINDER_ROWS = 1000;

/**
 * `again`: the save has been read before (a rewrite, or a second read by the pipeline), so what
 * only a first read does is skipped and its suggestion is this read's to decide. `last`: no read
 * follows this one, so a suggestion it cannot vouch for is dropped rather than left open.
 * `original`: "Rewrite from the original" (M12), the one rewrite that lets the person's edited words go.
 */
export function understand(job: Job, deps: PipelineDeps, options: { again?: boolean; last?: boolean; original?: boolean } = {}): Promise<StageResult<Understood>> {
  return guarded<Understood>(async () => {
    const item = await loadItem(job, deps);
    if (!item) return { skipped: true };
    const started = Date.parse(deps.now());
    if (!options.again) await deps.db.update('items', owned(job), { status: 'understanding' });

    const [areas, goals, profiles, facts, links, reminderRows] = await Promise.all([
      deps.db.select<AreaRef>('areas', { user_id: job.user_id, deleted_at: null }, { columns: 'id,name,emoji,summary', order: 'sort' }),
      deps.db.select<{ id: string; text: string; emoji: string | null }>('goals', { user_id: job.user_id, active: true }, { columns: 'id,text,emoji' }),
      deps.db.select<{ timezone: string | null; settings: { suggestions_on?: boolean; language?: unknown } | null }>('profiles', { id: job.user_id }, { columns: 'timezone,settings', limit: 1 }),
      // What the person told Scribe about themselves, and the AI chats they linked to this save.
      deps.db.select<{ text: string }>('memory_facts', { user_id: job.user_id, active: true }, { columns: 'text', limit: 20 }),
      deps.db.select<{ child_item_id: string }>('item_relations', { user_id: job.user_id, parent_item_id: job.item_id, kind: 'linked', status: 'accepted' }, { columns: 'child_item_id', limit: 3 }),
      // The reminders the person has, open or suggested (M18), so none is suggested again.
      deps.db.select<{ title: string; source_item_id: string | null }>('reminders', { user_id: job.user_id, status: ['open', 'suggested'], deleted_at: null }, { columns: 'title,source_item_id', order: 'created_at', limit: KNOWN_REMINDER_ROWS }),
    ]);
    const timeZone = profiles[0]?.timezone ?? 'UTC';
    // Newest first, at most thirty. This save's own suggestion is not one of them: it is this read's to decide.
    const knownReminders = reminderRows
      .filter((row) => row.source_item_id !== job.item_id && row.title)
      .map((row) => row.title)
      .reverse()
      .slice(0, MAX_KNOWN_REMINDERS);
    const chats =
      links.length > 0
        ? await deps.db.select<{ id: string; title: string | null; raw_text: string | null; captured_at: string }>(
            'items',
            { id: links.map((row) => row.child_item_id), user_id: job.user_id, deleted_at: null },
            { columns: 'id,title,raw_text,captured_at' },
          )
        : [];
    const linkedChats = chats.filter((chat) => chat.raw_text?.trim()).map((chat) => ({ title: chat.title, text: chat.raw_text!, date: shortDate(new Date(chat.captured_at), timeZone) }));
    // A combined guide lists its sources as pages. They, its source line and its picture are
    // decided when it is combined, so a read or a rewrite keeps them as they are.
    const pages = item.article?.pages ?? [];
    const guide = pages.length > 0;
    const rawText = item.raw_text ?? '';
    const turns = item.type === 'chat' ? parseChatTurns(rawText) : [];
    const link = isLinkType(item.type) ? readLinkRawText(rawText) : null;
    // Times are only trusted when the text has them: a transcript, not a caption.
    const recording = item.type === 'recording';
    const timed = recording || (isVideoType(item.type) && Boolean(link?.segments?.length));

    // A recording is written up with the notes typed while it ran. A long one is chaptered in
    // parts first, and its page is written from the chapters: two hours of words do not fit one call.
    const spoken = recording ? parseTimedText(rawText) : [];
    const notes: Note[] = recording ? await loadNotes({ item_id: job.item_id, user_id: job.user_id }, deps) : [];
    const language = languageOf(profiles[0]?.settings);
    const long = recording && rawText.length > LONG_TRANSCRIPT_CHARS ? await chapterLong(deps, spoken, item.title, language) : null;
    if (long) await logStage(job, deps, 'chapter', started, long.usage);
    // What the person added to the recording (M14): shown to the model beside the transcript, each
    // thing with the second it was attached at. One still being read joins on the next write.
    const things = recording ? (await loadAttached({ item_id: job.item_id, user_id: job.user_id }, deps)).filter((thing) => thing.status === 'ready') : [];
    // A lecture with its slides among them: which slide was up when. Asked once, kept after that.
    const matchStarted = Date.parse(deps.now());
    const matched = things.length > 0 ? await matchSlides(deps, { things, spoken, title: item.title, before: item.view_data }) : null;
    if (matched?.usage) await logStage(job, deps, 'slides', matchStarted, matched.usage);

    // A deck is possible for a PDF of slides. On a first read its pages are counted from the
    // file; when only the article is written again, the deck is the one already drawn (its pages
    // are not drawn twice), and a save that has none does not become one.
    const drawn = DeckData.safeParse(item.view_data);
    const oldDeck = item.view === 'deck' && drawn.success && drawn.data.pages.length > 0 ? drawn.data : null;
    const slides = !options.again && item.type === 'document' && item.original_mime === 'application/pdf' && item.original_path ? await readSlides(deps, item.original_path) : null;
    const deckPages = oldDeck?.page_count ?? slides?.count ?? null;

    // Where the person moved the save, if they did (M13): the read is told, so what it suggests fits a save that belongs there.
    const before = await filedWhere(job, deps);
    const movedTo = before.moved;
    const filed = areas.filter((area) => movedTo.includes(area.id)).map((area) => area.name);
    // The places the person already has, so the model can say a place in this save is one of them (M11).
    const mine = { item_id: job.item_id, user_id: job.user_id };
    const places = await loadKnownPlaces(deps.db, mine, before.all.length > 0 ? before.all : (item.triage?.areas ?? []).flatMap((area) => (area.area_id ? [area.area_id] : [])));

    const answer = await deps.ai.understand({
      type: item.type,
      rawText: long ? long.digest : rawText,
      ...(recording ? { title: item.title, notes, digest: long !== null } : {}),
      contextNote: item.context_note,
      ...(filed.length > 0 ? { filed } : {}),
      areas,
      goals,
      facts: facts.map((fact) => fact.text),
      ...(guide ? { combined: pages.length } : {}),
      ...(things.length > 0 ? { attached: attachedWords(things) } : {}),
      ...(linkedChats.length > 0 ? { linkedChats } : {}),
      today: localDate(new Date(deps.now()), timeZone),
      hasTurns: turns.length > 0,
      timed,
      durationSeconds: item.duration_seconds,
      width: item.original_width,
      height: item.original_height,
      ...(deckPages ? { deckPages } : {}),
      ...(places.length > 0 ? { places } : {}),
      ...(knownReminders.length > 0 ? { reminders: knownReminders } : {}),
      language,
    });
    // An image save's article opens with the picture itself. A screenshot is read from the top.
    // A rewrite never loses the picture the article already opened with.
    const saved = isImageType(item.type) && item.original_path ? { path: item.original_path, focus: item.type === 'screenshot' ? 'top' : 'center' } : null;
    const kept = (options.again || guide) && item.article?.hero?.path ? { path: item.article.hero.path, focus: item.article.hero.focus ?? null } : null;
    const hero = saved ?? kept;
    const result = normalizeUnderstand(answer.raw, { type: item.type, areas, goals, turns, hero, timed, deckPages, places });
    if (!result) throw new Error('understand answer was not usable');
    // What the person and the deck stages already put into the view is kept: a drawn deck keeps
    // its pages and notes, and a recipe keeps the ingredients that were ticked.
    let viewData: unknown = result.view_data;
    if (result.view === 'deck' && oldDeck) viewData = { ...oldDeck, key_points: (result.view_data as DeckData).key_points };
    const oldFollow = result.view === 'follow_along' ? FollowAlongData.safeParse(item.view_data) : null;
    if (oldFollow?.success) {
      const fresh = result.view_data as FollowAlongData;
      const ticked = new Set(oldFollow.data.ingredients.filter((entry) => entry.done).map((entry) => entry.text));
      viewData = { ...fresh, ingredients: fresh.ingredients.map((entry) => ({ ...entry, done: ticked.has(entry.text) })) };
    }

    // A headline the person edited stays theirs (PRD 10.3, rewrites).
    const title = item.title_edited && item.title ? item.title : result.title;
    // So do the words they edited (M12): the summary line, and the article's blocks with their marks.
    // "Rewrite from the original" is the one rewrite that lets them go.
    const edited = item.text_edited === true && !options.original;
    const dek = edited ? item.dek : result.dek;
    const keptWords = edited && item.article?.blocks ? { blocks: item.article.blocks, marks: item.article.marks ?? [] } : {};
    const platform = item.source_platform && isLinkPlatform(item.source_platform) ? item.source_platform : 'web';
    const source =
      guide && item.source_line
        ? item.source_line
        : item.source_url && (link || item.type === 'chat')
        ? linkSourceLine({ type: item.type, platform, author: item.type === 'article' ? null : item.source_author, capturedAt: item.captured_at, timeZone, basis: link && isVideoType(item.type) ? link.basis : undefined })
        : sourceLine(item.type, item.captured_at, timeZone);
    await deps.db.update('items', owned(job), {
      title,
      dek,
      // A recording always opens on its transcript, with chapters.
      view: recording ? 'transcript' : result.view,
      view_data: recording ? { ...recordingView(result.view_data, long?.chapters ?? null, spoken, title, dek), ...(things.length > 0 ? { attached: attachedView(things) } : {}), ...(matched ? { slides: matched.slides } : {}) } : viewData,
      article: result.article ? { ...result.article, ...keptWords, dek, headline: title, source_line: source, pages } : null,
      source_line: source,
      ...(options.original ? { text_edited: false } : {}),
    });

    const existing = await deps.db.select<{ user_edited: boolean }>('actionables', mine, { columns: 'user_edited' });
    if (!existing.some((row) => row.user_edited)) {
      await deps.db.remove('actionables', mine);
      await deps.db.insert('actionables', result.actionables.map((entry, ord) => ({ ...mine, ord, ...entry })));
    }
    // Where a place is was found out on the phone (PRD section 12). A place that is still named
    // the same keeps that, so writing the article again does not send every pin back to "pending".
    // A place the model says the person already has joins it, and places they edited stay theirs (M11).
    await storePlaces(deps.db, mine, result.places);
    await deps.db.insert('item_goals', result.goal_ids.map((goal_id) => ({ ...mine, goal_id })), { onConflict: 'item_id,goal_id' });

    // One suggestion per save. If triage already made one, or the person dealt with it, leave it.
    // A reminder that came from this save belongs to the goal the save helps, unless it has one.
    const goalId = result.goal_ids[0] ?? null;
    if (goalId) await deps.db.update('reminders', { user_id: job.user_id, source_item_id: job.item_id, goal_id: null }, { goal_id: goalId });
    // A photo that is a page of a save to come is suggested nothing: that one save gets the suggestion.
    const stillSuggested = { user_id: job.user_id, source_item_id: job.item_id, status: 'suggested', created_via: 'suggestion', deleted_at: null };
    const [shown] = await deps.db.select<{ hidden_in_areas: boolean | null }>('items', owned(job), { columns: 'hidden_in_areas', limit: 1 });
    // What the read suggests, it suggests for a save that is where the read took it to be: where
    // it was told the person put it, else where Scribe first filed it. The suggestion is decided
    // by where the save is now that the read has ended: it still fits when the save is still
    // there, whatever else happened meanwhile (an Area added beside it).
    const after = await filedWhere(job, deps);
    const assumed = movedTo.length > 0 ? movedTo : before.first;
    const fits = after.moved.join() === movedTo.join() || assumed.every((areaId) => after.all.includes(areaId));
    // Never one the person has already (M18), and always a day and a time, with the repeat the save asked for.
    const drafted = fits && shown?.hidden_in_areas !== true && profiles[0]?.settings?.suggestions_on !== false ? result.reminder : null;
    const reminder = drafted && !isDuplicateReminder(drafted.title, knownReminders) ? draftToRow(drafted, new Date(deps.now()), timeZone) : null;
    // A suggestion that is still only a suggestion is this read's to decide when the save was
    // read before (the note changed, or something was added), when the person moved it before it
    // was read (what triage suggested was for where Scribe had put it), and when its note arrived
    // after triage had filed it (M13). It is changed where it is, under the same id (the card
    // that follows a capture may still be showing it), or goes when nothing fits. One the person
    // added or dismissed is theirs and stays. Otherwise triage's suggestion is left alone.
    const decide = options.again === true || after.moved.length > 0 || item.note_changed === true;
    const suggest = async (proposed: NonNullable<typeof reminder>) => {
      const known = await deps.db.select('reminders', { user_id: job.user_id, source_item_id: job.item_id }, { columns: 'id', limit: 1 });
      if (known.length === 0) await deps.db.insert('reminders', { user_id: job.user_id, ...proposed, status: 'suggested', created_via: 'suggestion', source_item_id: job.item_id, goal_id: goalId });
    };
    if (!fits && !options.last) {
      // Moved away while the model was reading: it did not know where the save is. The suggestion
      // is left as it is, and the pipeline reads once more, telling the model (see `finish`).
    } else if (decide || !fits) {
      if (!reminder) await deps.db.remove('reminders', stillSuggested);
      else if ((await deps.db.update('reminders', stillSuggested, { ...reminder })) === 0) await suggest(reminder);
    } else if (reminder) {
      // One suggestion per save. If triage already made one, or the person dealt with it, leave it.
      await suggest(reminder);
    }

    await logStage(job, deps, options.again ? 'understand-again' : 'understand', started, answer.usage);
    // Only a first read draws pages: a deck that is kept has them already.
    const toDraw = result.view === 'deck' && !oldDeck ? (result.view_data as DeckData).page_count : 0;
    return { ok: true, area_ids: result.area_ids, new_area: result.new_area, context: fingerprint(item.context_note), deck_pages: toDraw, unsettled: !fits };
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
    // A transcript is split by its lines and never overlaps, so a search hit points at one moment.
    // A recording is found by its title and its typed notes too, each note where it was typed.
    const recording = item.type === 'recording';
    const mine = { item_id: job.item_id, user_id: job.user_id };
    const spoken = recording
      ? searchLines(parseTimedText(item.raw_text ?? ''), await loadNotes(mine, deps), attachedWords((await loadAttached(mine, deps)).filter((thing) => thing.status === 'ready')))
      : isVideoType(item.type)
        ? readLinkRawText(item.raw_text ?? '').segments
        : null;
    const chunks = spoken ? chunkTranscript(spoken, recording ? (item.title ? `Title: ${item.title}` : '') : linkPreamble(item.raw_text ?? '')) : chunkText(text);
    // Words the person edited are not in what was read, so they are chunked beside it (M12).
    if (item.text_edited) chunks.push(...chunkText(articleWords({ dek: item.dek, article: item.article })).map((chunk, index) => ({ ...chunk, ord: (chunks.at(-1)?.ord ?? -1) + 1 + index })));
    let usage: Usage | null = null;
    let vectors: number[][] = [];
    if (chunks.length > 0) ({ vectors, usage } = await deps.ai.embed(chunks.map((chunk) => chunk.content)));
    await deps.db.remove('item_chunks', mine);
    await deps.db.insert('item_chunks', chunks.map((chunk, index) => ({ ...mine, ord: chunk.ord, content: chunk.content, embedding: JSON.stringify(vectors[index]), ...(chunk.t_start_seconds == null ? {} : { t_start_seconds: chunk.t_start_seconds }) })));
    await logStage(job, deps, 'embed', started, usage);
    return { ok: true, chunks: chunks.length };
  });
}

// ------------------------------------------------------------------ finish

/**
 * Marks the save ready, unless it has to be read once more: the context note changed since it was
 * read, or the person moved the save away while the model was reading (`unsettled`).
 */
export function finish(job: Job, deps: PipelineDeps, readWith: string | null, unsettled = false): Promise<StageResult<{ reread: boolean }>> {
  return guarded<{ reread: boolean }>(async () => {
    const item = await loadItem(job, deps);
    if (!item) return { skipped: true };
    if (readWith !== null && (unsettled || fingerprint(item.context_note) !== readWith)) return { ok: true, reread: true };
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
 *   * It is a page of a guide (photos saved as one, M13): leave it. The guide is the save that is
 *     filed; a page filed by its picture alone would land somewhere else, or make an Area. If it
 *     becomes a save of its own again it is filed then (`fileShown`).
 */
export async function settle(job: Job, deps: PipelineDeps, understood: Understood, late: boolean): Promise<{ wait_seconds: number }> {
  const done = { wait_seconds: 0 };
  const item = await loadItem(job, deps);
  if (!item || item.hidden_in_areas === true) return done;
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
  // A reminder already added from this save was given the Area it is leaving: it goes along (M13).
  await followReminders(job, deps, [current.id], targets.map((area) => area.id));
  await deps.db.update('areas', { id: current.id, user_id: job.user_id }, { deleted_at: deps.now() });
  return done;
}

export type { Row };
