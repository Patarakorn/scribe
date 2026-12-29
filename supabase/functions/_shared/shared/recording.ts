// GENERATED from packages/shared/src/recording.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// Recordings (PRD 6.3, 7.3): the limits, where the audio is kept, and how the transcripts of
// the one-minute segments become one transcript. Shared by the app (the recorder and its rows),
// the capture function (what it accepts) and the workers (stitching).
import { shortDate } from './dates.ts';
import { formatTimedText, TRANSCRIPT_HEADING, type Segment } from './links.ts';

/** A new audio file is started this often. */
export const SEGMENT_SECONDS = 60;
/** The next file starts this long before the one before it ends, so no word falls in a cut. */
export const OVERLAP_SECONDS = 1;
/** A segment can run long when the phone was slow to start the next one. Anything longer is refused. */
export const MAX_SEGMENT_SECONDS = 180;
export const MAX_OVERLAP_SECONDS = 10;
/** A recording stops itself here (PRD section 14). */
export const MAX_RECORDING_SECONDS = 6 * 60 * 60;
/** How far past the limit a time may be and still be believed: the last segment closes a little late. */
export const RECORDING_SLACK_SECONDS = 300;
/** Audio is kept this long after the recording ends, then only the transcript. */
export const AUDIO_KEEP_DAYS = 7;
export const BUCKET_AUDIO = 'audio';
export const SEGMENT_MIME = 'audio/mp4';

/** Where one segment's audio lives: under the owner's folder, which is what the storage policies check. */
export function audioPath(userId: string, itemId: string, ord: number): string {
  return `${userId}/${itemId}/seg-${String(ord).padStart(4, '0')}.m4a`;
}

export function audioDeleteAfter(endedAt: Date): string {
  return new Date(endedAt.getTime() + AUDIO_KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

/**
 * When a recording's audio goes. It is kept for good unless the person turned "Keep original
 * audio" off on Profile: then it goes seven days after the recording ends (PRD 8.4, changed in M10).
 */
export function audioDeleteAfterFor(endedAt: Date, settings: { keep_audio?: boolean } | null | undefined): string | null {
  return settings?.keep_audio === false ? audioDeleteAfter(endedAt) : null;
}

export type RecorderKind = 'record' | 'voice';

/** "Recording Dec 20" (PRD 6.3) and "Voice note, Dec 20" (the design's saved name). */
export function defaultRecordingTitle(kind: RecorderKind, at: Date, timeZone: string): string {
  const date = shortDate(at, timeZone);
  return kind === 'voice' ? `Voice note, ${date}` : `Recording ${date}`;
}

/** "20 sec", "48 min", "2 h 10 min": how long a recording runs, as a row shows it. */
export function lengthLabel(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  if (whole < 60) return `${whole} sec`;
  const minutes = Math.floor(whole / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest > 0 ? `${Math.floor(minutes / 60)} h ${rest} min` : `${Math.floor(minutes / 60)} h`;
}

const GAP_START = 'Recording was interrupted here for ';
/** The line that marks where a call or another app took the microphone. */
export const gapLine = (seconds: number): string => `${GAP_START}${lengthLabel(seconds)}.`;
export const isGapLine = (text: string): boolean => text.startsWith(GAP_START) && text.endsWith('.');
/** The line that stands in for a segment whose audio could not be transcribed. */
export const MISSING_LINE = 'A minute here could not be transcribed.';
/** A line Scribe wrote, not something that was said. */
export const isMarkerLine = (text: string): boolean => text === MISSING_LINE || isGapLine(text);

/** What a failed recording says. */
export const NOTHING_RECORDED = 'Nothing was recorded.';
export const NO_SPEECH = 'Scribe heard no speech in this recording.';

const words = (text: string): string[] => text.trim().split(/\s+/).filter(Boolean);
const plain = (word: string): string => word.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const MAX_REPEAT_WORDS = 40;

/** How many words at the start of `next` repeat the end of `previous`. */
function repeated(previous: readonly string[], next: readonly string[], least: number): number {
  for (let count = Math.min(previous.length, next.length, MAX_REPEAT_WORDS); count >= least; count--) {
    let same = true;
    for (let index = 0; index < count && same; index++) same = previous[previous.length - count + index] === next[index];
    if (same) return count;
  }
  return 0;
}

/**
 * Two segments overlap by a second, so the next one starts with words the one before already has.
 * Returns `next` without them. The last word or two of the earlier segment may be cut mid-word and
 * heard wrongly, so those are allowed to differ when at least two words before them match.
 */
export function trimOverlap(previous: string, next: string): string {
  const before = words(previous).map(plain).filter(Boolean);
  const after = words(next);
  const heard = after.map(plain);
  // Words that are only punctuation count for nothing: compare on the ones with letters.
  const at = heard.map((word, index) => (word ? index : -1)).filter((index) => index >= 0);
  const spoken = at.map((index) => heard[index]);
  let count = repeated(before, spoken, 1);
  for (let dropped = 1; count === 0 && dropped <= 2 && dropped < before.length; dropped++) count = repeated(before.slice(0, -dropped), spoken, 2);
  if (count === 0) return next.trim();
  const from = count < at.length ? at[count] : after.length;
  return after.slice(from).join(' ');
}

function sentences(text: string): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const found: string[] = [];
  let from = 0;
  for (const match of clean.matchAll(/[.!?…]+["'”’)\]]*\s+/g)) {
    const end = match.index + match[0].length;
    found.push(clean.slice(from, end).trim());
    from = end;
  }
  if (from < clean.length) found.push(clean.slice(from).trim());
  return found;
}

const MAX_PROMPT_CHARS = 200;

/** The end of a segment's transcript, handed to the next segment's transcription so names and terms carry over. */
export function lastSentence(text: string): string {
  const last = sentences(text).at(-1) ?? '';
  if (last.length <= MAX_PROMPT_CHARS) return last;
  const tail = last.slice(-MAX_PROMPT_CHARS);
  const space = tail.indexOf(' ');
  return space >= 0 && space < 40 ? tail.slice(space + 1) : tail;
}

/** One segment as the stitcher needs it. `text` is null when it could not be transcribed. */
export type SegmentText = { ord: number; t_start: number; t_end: number; overlap: number; gap: number; text: string | null };

const LINE_CHARS = 220;

/**
 * One transcript from the segments, as timed lines. The transcription gives no times, so a line's
 * time is worked out from where its words sit in the segment.
 */
export function stitchSegments(segments: readonly SegmentText[]): Segment[] {
  const lines: Segment[] = [];
  let last = 0;
  const push = (t: number, text: string) => {
    last = Math.max(last, Math.floor(Math.max(0, t)));
    lines.push({ t: last, text });
  };
  let previous = '';
  for (const segment of [...segments].sort((a, b) => a.ord - b.ord)) {
    if (segment.gap > 0) push(segment.t_start, gapLine(segment.gap));
    if (segment.text === null) {
      push(segment.t_start, MISSING_LINE);
      previous = '';
      continue;
    }
    const trimmed = segment.overlap > 0 && previous;
    const body = (trimmed ? trimOverlap(previous, segment.text) : segment.text).replace(/\s+/g, ' ').trim();
    previous = segment.text;
    if (!body) continue;
    const from = trimmed ? Math.min(segment.t_start + segment.overlap, segment.t_end) : segment.t_start;
    const span = Math.max(0, segment.t_end - from);
    let offset = 0;
    let line = '';
    let lineAt = 0;
    for (const sentence of sentences(body)) {
      if (line && line.length + 1 + sentence.length > LINE_CHARS) {
        push(from + (lineAt / body.length) * span, line);
        line = '';
      }
      if (!line) lineAt = offset;
      line = line ? `${line} ${sentence}` : sentence;
      offset += sentence.length + 1;
    }
    if (line) push(from + (lineAt / body.length) * span, line);
  }
  return lines;
}

/** A recording's transcript as it is kept in `items.raw_text`: the format a video's transcript uses. */
export function recordingRawText(lines: readonly Segment[]): string {
  const text = formatTimedText(lines);
  return text ? `${TRANSCRIPT_HEADING}\n${text}` : '';
}

/** A long transcript cut into pieces of whole lines, each small enough to be chaptered in one call. */
export function transcriptWindows(lines: readonly Segment[], maxChars: number): Segment[][] {
  const windows: Segment[][] = [];
  let size = 0;
  for (const line of lines) {
    const current = windows.at(-1);
    if (!current || size + 1 + line.text.length > maxChars) {
      windows.push([line]);
      size = line.text.length;
    } else {
      current.push(line);
      size += 1 + line.text.length;
    }
  }
  return windows;
}
