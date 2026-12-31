// What every part of reading a recording shares (PRD 7.3, 8.3): loading its segments, hearing
// one, stitching them into one timed transcript, and chaptering a long one in parts.
//
// The same rules as stages.ts: the owner is named in every read and write, and everything can
// run twice and leave the same rows.
import { clockLabel, clockSeconds, formatTimedText, type Segment } from '@scribe/shared/links';
import { attachedInputs, attachedLine, type AttachedInput, MAX_GUIDE_PAGES, pagePicture } from '@scribe/shared/mixed';
import { pageLabel } from '@scribe/shared/relate';
import { BUCKET_AUDIO, isMarkerLine, lastSentence, NO_SPEECH, NOTHING_RECORDED, recordingRawText, stitchSegments, transcriptWindows } from '@scribe/shared/recording';
import { normalizeSlideSpans, SLIDE_SPANS_MAX, slideInputs, slideLines, type SlidesData, slidesKey, slideTime, slideWindows } from '@scribe/shared/slides';
import { DeckData, TranscriptData } from '@scribe/shared/understand';

import { type LinkPending, type PipelineDeps, PermanentError, type Usage } from './types';

type Ids = { item_id: string; user_id: string };

export type SegmentRow = {
  id: string;
  item_id: string;
  user_id: string;
  ord: number;
  t_start_seconds: number | null;
  t_end_seconds: number | null;
  overlap_seconds: number | null;
  gap_seconds: number | null;
  audio_path: string | null;
  status: 'queued' | 'transcribing' | 'done' | 'failed';
  attempts: number | null;
  text: string | null;
  error: string | null;
};
export const SEGMENT_COLUMNS = 'id,item_id,user_id,ord,t_start_seconds,t_end_seconds,overlap_seconds,gap_seconds,audio_path,status,attempts,text,error';

/** Set on a segment the final read tried itself and could not transcribe: it is not tried again. */
export const GAVE_UP = 'gave up';
/** How long the final read waits for segments that are still being transcribed, and how often it looks. */
const WAIT_SECONDS = 15;
const MAX_WAITS = 8;
/** Segments the final read transcribes itself in one step, and how many at a time. */
const BATCH = 24;
export const SIDE_BY_SIDE = 6;
/** After this many looks the transcript is made from what there is. */
const MAX_ROUNDS = 60;

export async function loadSegments(ids: Ids, deps: PipelineDeps): Promise<SegmentRow[]> {
  const rows = await deps.db.select<SegmentRow>('recording_segments', { item_id: ids.item_id, user_id: ids.user_id }, { columns: SEGMENT_COLUMNS });
  return rows.sort((a, b) => Number(a.ord) - Number(b.ord));
}

/** Runs `work` over the list, a few at a time, and keeps the order of the answers. */
export async function sideBySide<T, R>(list: readonly T[], width: number, work: (entry: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(list.length);
  let next = 0;
  const lane = async () => {
    for (let index = next++; index < list.length; index = next++) results[index] = await work(list[index], index);
  };
  await Promise.all(Array.from({ length: Math.min(width, list.length) }, lane));
  return results;
}

/** Sends one segment's audio to the model. `prompt` is the end of the segment before, when there is one. */
export async function hear(segment: SegmentRow, deps: PipelineDeps, prompt: string | null): Promise<{ text: string; usage: Usage }> {
  if (!segment.audio_path) throw new PermanentError('The audio for this part is gone.');
  let bytes: Uint8Array;
  try {
    bytes = await deps.db.download(BUCKET_AUDIO, segment.audio_path);
  } catch (error) {
    // Storage answers 400 or 404 for a file that is not there. Anything else may pass.
    if (/failed with 40[04]$/.test((error as Error).message)) throw new PermanentError('The audio for this part never arrived.');
    throw error;
  }
  return deps.ai.transcribe({ bytes, name: segment.audio_path.split('/').at(-1) ?? 'segment.m4a', prompt, ord: Number(segment.ord), overlap: Number(segment.overlap_seconds) || 0 });
}

/** The context for a segment's transcription: how the one before it ended. */
export const promptFrom = (previous: Pick<SegmentRow, 'text'> | undefined): string | null => (previous?.text ? lastSentence(previous.text) || null : null);

/** One try and, when the model only hiccuped, one more. */
async function hearTwice(segment: SegmentRow, deps: PipelineDeps, prompt: string | null): Promise<{ text: string; usage: Usage } | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await hear(segment, deps, prompt);
    } catch (error) {
      if (error instanceof PermanentError) return null;
    }
  }
  return null;
}

const ended = (segment: SegmentRow) => segment.status === 'done' || segment.error === GAVE_UP || !segment.audio_path;

/**
 * The extract stage of a recording. Segments are transcribed while the recording runs, so most
 * are done by now. It waits a while for the ones still on their way, then transcribes what is
 * missing itself, a batch a step, and stitches everything into `items.raw_text`.
 */
export async function readRecording(ids: Ids & { job_id: string }, deps: PipelineDeps, round: number): Promise<{ ok: true; chars: number; pending?: LinkPending }> {
  let segments = await loadSegments(ids, deps);
  if (segments.length === 0) throw new PermanentError(NOTHING_RECORDED);
  const again = (seconds: number) => ({ ok: true as const, chars: 0, pending: { kind: 'segments' as const, job_id: ids.job_id, polls: round, wait_seconds: seconds } });

  const onTheirWay = segments.filter((segment) => segment.status === 'queued' || segment.status === 'transcribing');
  if (onTheirWay.length > 0 && round < MAX_WAITS) return again(WAIT_SECONDS);

  if (round < MAX_ROUNDS) {
    const missing = segments.filter((segment) => !ended(segment)).slice(0, BATCH);
    await sideBySide(missing, SIDE_BY_SIDE, async (segment) => {
      // Taken over from whoever had it. If it changed hands in between, the next look sees how it ended.
      const mine = { id: segment.id, user_id: ids.user_id };
      if ((await deps.db.update('recording_segments', { ...mine, status: segment.status }, { status: 'transcribing', attempts: (Number(segment.attempts) || 0) + 1 })) !== 1) return;
      const heard = await hearTwice(segment, deps, promptFrom(segments.find((other) => Number(other.ord) === Number(segment.ord) - 1)));
      await deps.db.update('recording_segments', mine, heard ? { status: 'done', text: heard.text, error: null } : { status: 'failed', error: GAVE_UP });
    });
    if (missing.length > 0) {
      segments = await loadSegments(ids, deps);
      if (segments.some((segment) => !ended(segment))) return again(1);
    }
  }
  return { ok: true, chars: await stitch(ids, deps, segments) };
}

/** Writes the transcript from the segments as they are. A segment without text is marked in it. */
export async function stitch(ids: Ids, deps: PipelineDeps, known?: SegmentRow[]): Promise<number> {
  const segments = known ?? (await loadSegments(ids, deps));
  if (segments.length === 0) throw new PermanentError(NOTHING_RECORDED);
  // Nothing was transcribed at all: that is the model being away, not a silent room.
  if (!segments.some((segment) => segment.status === 'done')) throw new Error('no segment of the recording could be transcribed');
  const lines = stitchSegments(
    segments.map((segment) => ({
      ord: Number(segment.ord),
      t_start: Number(segment.t_start_seconds) || 0,
      t_end: Number(segment.t_end_seconds) || 0,
      overlap: Number(segment.overlap_seconds) || 0,
      gap: Number(segment.gap_seconds) || 0,
      text: segment.status === 'done' || segment.text ? (segment.text ?? '') : null,
    })),
  );
  if (!lines.some((line) => !isMarkerLine(line.text))) throw new PermanentError(NO_SPEECH);
  const raw = recordingRawText(lines);
  await deps.db.update('items', { id: ids.item_id, user_id: ids.user_id }, { raw_text: raw });
  return raw.length;
}

// ------------------------------------------------------------------ typed notes

export type Note = { t: number; text: string };

export async function loadNotes(ids: Ids, deps: PipelineDeps): Promise<Note[]> {
  const rows = await deps.db.select<{ t_seconds: number; text: string }>('recording_notes', { item_id: ids.item_id, user_id: ids.user_id }, { columns: 't_seconds,text' });
  return rows.map((row) => ({ t: Number(row.t_seconds) || 0, text: String(row.text).trim() })).filter((note) => note.text).sort((a, b) => a.t - b.t);
}

/**
 * What search reads of a recording: what was said, with each typed note where it was typed and
 * each thing attached while it ran where it was attached (M14). What was added afterwards comes last.
 */
export function searchLines(spoken: readonly Segment[], notes: readonly Note[], attached: readonly AttachedInput[] = []): Segment[] {
  const extra: Segment[] = [
    ...notes.map((note) => ({ t: Math.floor(note.t), text: `(Typed note: ${note.text})` })),
    ...attached.filter((thing) => thing.at !== null).map((thing) => ({ t: thing.at!, text: attachedLine(thing) })),
  ].sort((a, b) => a.t - b.t);
  const lines: Segment[] = [];
  let next = 0;
  for (const line of spoken.filter((entry) => !isMarkerLine(entry.text))) {
    for (; next < extra.length && extra[next].t < line.t; next++) lines.push(extra[next]);
    lines.push(line);
  }
  for (; next < extra.length; next++) lines.push(extra[next]);
  const end = lines.at(-1)?.t ?? 0;
  for (const thing of attached.filter((entry) => entry.at === null)) lines.push({ t: end, text: attachedLine(thing) });
  return lines;
}

// ------------------------------------------------------------------ what was added to a recording (M14)

type AttachedRow = { id: string; type: string; status: string; title: string | null; raw_text: string | null; context_note: string | null; original_path: string | null; original_mime: string | null; thumb_path: string | null; view_data: unknown; captured_at: string };
/** One thing added to a recording: the save it is, and the second it was attached at (null when added afterwards). */
export type Attached = AttachedRow & { t: number | null };
const ATTACHED_COLUMNS = 'id,type,status,title,raw_text,context_note,original_path,original_mime,thumb_path,view_data,captured_at';

/**
 * The rows that list what was added to a recording, whether or not the saves still exist. Only
 * rows the capture function marked as pages (`in_guide`): a recording can also be the save an
 * accepted offer was on, and that offer's rows name saves that are not its attachments.
 */
export async function attachedRows(ids: Ids, deps: PipelineDeps): Promise<{ child_item_id: string; t_seconds: number | null }[]> {
  return deps.db.select<{ child_item_id: string; t_seconds: number | null }>('item_relations', { user_id: ids.user_id, parent_item_id: ids.item_id, kind: 'combined', status: 'accepted', in_guide: true }, { columns: 'child_item_id,t_seconds' });
}

/** Every listed attachment that still exists, read or not: by the second it was attached at, then what was added afterwards in the order it was saved. */
export async function loadAttached(ids: Ids, deps: PipelineDeps): Promise<Attached[]> {
  const rows = await attachedRows(ids, deps);
  if (rows.length === 0) return [];
  const found = await deps.db.select<AttachedRow>('items', { id: rows.map((row) => row.child_item_id), user_id: ids.user_id, deleted_at: null }, { columns: ATTACHED_COLUMNS });
  const second = (id: string) => {
    const t = rows.find((row) => row.child_item_id === id)?.t_seconds;
    return t === null || t === undefined || !Number.isFinite(Number(t)) ? null : Math.max(0, Math.floor(Number(t)));
  };
  return found
    .map((row) => ({ ...row, t: second(row.id) }))
    .sort((a, b) => (a.t ?? Infinity) - (b.t ?? Infinity) || a.captured_at.localeCompare(b.captured_at) || a.id.localeCompare(b.id))
    .slice(0, MAX_GUIDE_PAGES);
}

/** What the transcript view lists of them, shaped like a guide's pages. */
export function attachedView(things: readonly Attached[]): NonNullable<TranscriptData['attached']> {
  return things.map((thing) => ({ item_id: thing.id, label: pageLabel(thing), t: thing.t, ...pagePicture(thing), note: thing.context_note?.trim() || null }));
}

/** What the model and search are shown of them. */
export function attachedWords(things: readonly Attached[]): AttachedInput[] {
  return attachedInputs(things.map((thing) => ({ label: pageLabel(thing), t: thing.t, text: thing.raw_text, note: thing.context_note })));
}

// ------------------------------------------------------------------ a lecture with its slides (M14)

/**
 * Which slide was up when, for a recording that has a deck among what was added to it (the first
 * one, when there are two). Null when it has none. The answer the recording already has is kept
 * while the deck and the transcript are what it was made from, so writing the recording again
 * for another reason costs nothing; "Transcribe again" asks again.
 *
 * It never fails the recording: when the model cannot be asked or its answer cannot be used,
 * the slides are listed with no times (`key` empty), and the next write asks again.
 */
export async function matchSlides(deps: PipelineDeps, input: { things: readonly Attached[]; spoken: readonly Segment[]; title: string | null; before: unknown }): Promise<{ slides: SlidesData; usage: Usage | null } | null> {
  let found: { id: string; deck: DeckData } | null = null;
  for (const thing of input.things) {
    const deck = DeckData.safeParse(thing.view_data);
    if (deck.success && deck.data.pages.length > 0) {
      found = { id: thing.id, deck: deck.data };
      break;
    }
  }
  if (!found) return null;
  const slides = slideInputs(found.deck.pages);
  const lines = slideLines(input.spoken);
  const key = slidesKey(found.id, slides, lines);
  const before = TranscriptData.safeParse(input.before);
  const kept = before.success ? before.data.slides : undefined;
  if (kept && kept.item_id === found.id && kept.key === key) return { slides: kept, usage: null };
  const untimed: SlidesData = { item_id: found.id, key: '', spans: [] };
  if (!deps.ai.matchSlides || lines.length === 0 || slides.length === 0) return { slides: untimed, usage: null };
  const count = Math.max(...slides.map((slide) => slide.n));
  // A long lecture is asked about in parts, so its end is read with the same care as its start.
  const parts = slideWindows(lines);
  try {
    const answered: { n: unknown; at: number }[] = [];
    let usage: Usage | null = null;
    for (const [index, part] of parts.entries()) {
      // The slide the speaker was on when this part began: the last one matched in what came before.
      const on = parts.length > 1 ? (normalizeSlideSpans({ slides: answered }, { lines, slides: count }).at(-1)?.n ?? null) : null;
      const answer = await deps.ai.matchSlides({ title: input.title, slides, lines: part, ...(parts.length > 1 ? { part: index + 1, parts: parts.length, on } : {}) });
      const given = (answer.raw as { slides?: unknown } | null)?.slides;
      const until = parts[index + 1]?.[0].t ?? Infinity;
      for (const entry of Array.isArray(given) ? given.slice(0, SLIDE_SPANS_MAX * 2) : []) {
        const at = slideTime((entry as { at?: unknown } | null)?.at);
        // A part answers for its own lines only. (In a recording asked about whole, a time before the first line is that line.)
        if (at === null || at >= until || (index > 0 && at < part[0].t)) continue;
        answered.push({ n: (entry as { n?: unknown }).n, at });
      }
      usage = usage ? { model: answer.usage.model, input_tokens: (usage.input_tokens ?? 0) + (answer.usage.input_tokens ?? 0), output_tokens: (usage.output_tokens ?? 0) + (answer.usage.output_tokens ?? 0) } : answer.usage;
    }
    const spans = normalizeSlideSpans({ slides: answered }, { lines, slides: count });
    return { slides: { item_id: found.id, key, spans }, usage };
  } catch (error) {
    console.warn('could not match the slides to the recording', { deck: found.id, error: error instanceof Error ? error.message : 'unknown error' });
    return { slides: untimed, usage: null };
  }
}

// ------------------------------------------------------------------ chapters of a long recording

/** From here on a transcript is chaptered in parts and its page written from the chapters (about an hour of speech). */
export const LONG_TRANSCRIPT_CHARS = 48_000;
const WINDOW_CHARS = 24_000;
export const MAX_CHAPTERS = 40;

type Chapter = TranscriptData['chapters'][number];
type Drafted = Chapter & { points: string[] };

const str = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

/** The line at or before a time, so a chapter always opens on a line that exists. */
function snap(seconds: number, lines: readonly Segment[]): number {
  let found = lines[0]?.t ?? 0;
  for (const line of lines) if (line.t <= seconds) found = line.t;
  return found;
}

/** The chapters a model gave for one part, each moved onto a line of that part. Never empty. */
export function readChapters(raw: unknown, lines: readonly Segment[], max: number): Drafted[] {
  const found: Drafted[] = [];
  const list = (raw as { chapters?: unknown } | null)?.chapters;
  for (const entry of Array.isArray(list) ? list : []) {
    const at = clockSeconds(str((entry as { at?: unknown })?.at));
    const title = str((entry as { title?: unknown })?.title);
    if (at === null || !title) continue;
    const t_start = snap(at, lines);
    if (found.some((chapter) => chapter.t_start === t_start)) continue;
    const points = (entry as { points?: unknown }).points;
    found.push({ t_start, title: title.slice(0, 80), summary: str((entry as { summary?: unknown }).summary) || null, points: (Array.isArray(points) ? points : []).map(str).filter(Boolean).slice(0, 4) });
  }
  found.sort((a, b) => a.t_start - b.t_start);
  if (found.length === 0) return [{ t_start: lines[0]?.t ?? 0, title: (lines[0]?.text ?? '').split(/[.:?!]/)[0].trim().slice(0, 48) || 'Recording', summary: null, points: [] }];
  // A part is covered from its first line on.
  found[0].t_start = lines[0]?.t ?? found[0].t_start;
  return found.slice(0, max);
}

/**
 * Chapters a long transcript part by part, the parts side by side, and returns the chapters and
 * a digest of them: what the page of a two-hour recording is written from.
 */
export async function chapterLong(deps: PipelineDeps, lines: readonly Segment[], title: string | null, language?: string): Promise<{ chapters: Chapter[]; digest: string; usage: Usage | null }> {
  const windows = transcriptWindows(lines.filter((line) => !isMarkerLine(line.text)), WINDOW_CHARS);
  const max = Math.max(1, Math.min(5, Math.floor(MAX_CHAPTERS / Math.max(1, windows.length))));
  const answers = await sideBySide(windows, 4, (window, index) => deps.ai.chapter({ text: formatTimedText(window), title, part: index + 1, parts: windows.length, max, language }));
  const drafted = windows.flatMap((window, index) => readChapters(answers[index].raw, window, max)).slice(0, MAX_CHAPTERS);
  const digest = drafted
    .map((chapter) => [`[${clockLabel(chapter.t_start)}] ${chapter.title}${chapter.summary ? `: ${chapter.summary}` : ''}`, ...chapter.points.map((point) => `- ${point}`)].join('\n'))
    .join('\n');
  const usage = answers.reduce<Usage | null>((sum, answer) => ({ model: answer.usage.model, input_tokens: (sum?.input_tokens ?? 0) + answer.usage.input_tokens, output_tokens: (sum?.output_tokens ?? 0) + answer.usage.output_tokens }), null);
  return { chapters: drafted.map(({ t_start, title: name, summary }) => ({ t_start, title: name, summary })), digest, usage };
}

/** What the transcript view shows above the lines of a recording. A recording always has chapters. */
export function recordingView(read: unknown, made: Chapter[] | null, lines: readonly Segment[], title: string, dek: string | null): TranscriptData {
  const base = read && typeof read === 'object' && 'chapters' in read ? (read as TranscriptData) : { summary: dek ? [dek] : [], key_points: [], chapters: [] };
  const spoken = lines.filter((line) => !isMarkerLine(line.text));
  const chapters: Chapter[] = [];
  for (const chapter of made ?? base.chapters) {
    const t_start = snap(chapter.t_start, spoken);
    if (!chapters.some((kept) => kept.t_start === t_start)) chapters.push({ ...chapter, t_start });
  }
  if (chapters.length === 0) chapters.push({ t_start: spoken[0]?.t ?? 0, title, summary: null });
  return { summary: base.summary, key_points: base.key_points, chapters: chapters.sort((a, b) => a.t_start - b.t_start).slice(0, MAX_CHAPTERS) };
}
