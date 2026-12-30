// The transcript view (PRD 7.5): the timed lines of a video or a recording, searching them, and
// following the player through them. Pure, so it is tested without a phone.
import { readLinkRawText, type Segment } from '@scribe/shared/links';
import { attachedRowLabel } from '@scribe/shared/mixed';
import { isMarkerLine } from '@scribe/shared/recording';
import { slideSaid, type SlideSaid, type SlideSpan } from '@scribe/shared/slides';
import type { TranscriptData } from '@scribe/shared/understand';

export type Line = Segment;
export type Hit = { line: number; start: number; end: number };
export type LinePart = { text: string; hit: boolean; current: boolean };

/** The timed lines kept for a link save. None for a save without a transcript. */
export function transcriptLines(rawText: string | null | undefined): Line[] {
  return (rawText && readLinkRawText(rawText).segments) || [];
}

/** Every place the words appear, top to bottom, whatever the capitals. */
export function searchHits(lines: readonly Line[], query: string): Hit[] {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return [];
  const hits: Hit[] = [];
  lines.forEach((entry, line) => {
    const text = entry.text.toLowerCase();
    for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + wanted.length)) hits.push({ line, start: at, end: at + wanted.length });
  });
  return hits;
}

/** "1 of 3", or "No matches". */
export const hitLabel = (count: number, current: number): string => (count > 0 ? `${Math.min(current, count - 1) + 1} of ${count}` : 'No matches');

/** The next (1) or previous (-1) match, going round at the ends. */
export const stepHit = (current: number, count: number, direction: 1 | -1): number => (count > 0 ? (current + direction + count) % count : 0);

/** One line cut around its matches, for drawing them marked. `current` is the match the reader is on, counted over all lines. */
export function splitLine(text: string, line: number, hits: readonly Hit[], current: number): LinePart[] {
  const parts: LinePart[] = [];
  let at = 0;
  hits.forEach((hit, index) => {
    if (hit.line !== line) return;
    if (hit.start > at) parts.push({ text: text.slice(at, hit.start), hit: false, current: false });
    parts.push({ text: text.slice(hit.start, hit.end), hit: true, current: index === current });
    at = hit.end;
  });
  if (at < text.length || parts.length === 0) parts.push({ text: text.slice(at), hit: false, current: false });
  return parts;
}

/** The line a chapter starts at: the first one at or after its time, else the last line. */
export function chapterLine(lines: readonly Line[], start: number): number {
  if (lines.length === 0) return -1;
  const at = lines.findIndex((line) => line.t >= start);
  return at >= 0 ? at : lines.length - 1;
}

/** The line being spoken at a moment. */
export function activeLine(lines: readonly Line[], seconds: number): number {
  let found = lines.length > 0 ? 0 : -1;
  for (let index = 0; index < lines.length && lines[index].t <= seconds; index++) found = index;
  return found;
}

/** The chapter being played at a moment, or -1 before the first one. */
export function activeChapter(chapters: readonly { t_start: number }[], seconds: number): number {
  let found = -1;
  for (let index = 0; index < chapters.length && chapters[index].t_start <= seconds; index++) found = index;
  return found;
}

export type TranscriptNote = { id: string; t_seconds: number; text: string };
/** Something added to a recording (M14), as the recording's view lists it. */
export type Attached = NonNullable<TranscriptData['attached']>[number];
/**
 * `line` is the row's place among the spoken lines, which is what search and the player count in;
 * -1 for a typed note, for something attached and for a slide mark. `attached` is the thing an
 * `attached` row shows; `slide` the number of the slide a `slide` row marks.
 */
export type TranscriptRow = { key: string; kind: 'said' | 'note' | 'gap' | 'attached' | 'slide'; t: number; text: string; line: number; attached?: Attached; slide?: number };

/** "Slide 7": where a slide came up, in the transcript of a lecture with slides (M14). */
export const slideRowLabel = (n: number): string => `Slide ${n}`;

/** What was said while each slide was up, for the slides that came up and had something said. */
export function saidBySlide(spans: readonly SlideSpan[], lines: readonly Line[]): Map<number, SlideSaid> {
  const said = new Map<number, SlideSaid>();
  for (const span of spans) {
    const words = slideSaid(spans, lines, span.n);
    if (words) said.set(span.n, words);
  }
  return said;
}

/**
 * A recording's lines with the notes typed during it in place (PRD 8.2): each note comes after
 * what was being said when it was typed. A line that marks an interruption or a lost minute is
 * its own kind, drawn quietly. What was attached while recording (M14) sits the same way, after
 * what was being said then and after a note of the same moment. Where a slide came up (a lecture
 * with slides) is marked before the line it came up at: the line is what was said about it.
 */
export function transcriptRows(lines: readonly Line[], notes: readonly TranscriptNote[], attached: readonly Attached[] = [], slides: readonly SlideSpan[] = []): TranscriptRow[] {
  const rows: TranscriptRow[] = lines.map((line, index) => ({ key: `line-${index}`, kind: isMarkerLine(line.text) ? 'gap' : 'said', t: line.t, text: line.text, line: index }));
  const place = (row: TranscriptRow) => {
    let at = rows.length;
    for (let index = rows.length - 1; index >= 0; index--) {
      if (rows[index].t <= row.t) break;
      at = index;
    }
    rows.splice(at, 0, row);
  };
  for (const note of [...notes].sort((a, b) => a.t_seconds - b.t_seconds)) place({ key: `note-${note.id}`, kind: 'note', t: note.t_seconds, text: note.text, line: -1 });
  if (lines.length === 0) return rows;
  const timed = attached.filter((thing): thing is Attached & { t: number } => thing.t !== null);
  for (const thing of [...timed].sort((a, b) => a.t - b.t)) place({ key: `attached-${thing.item_id}`, kind: 'attached', t: thing.t, text: attachedRowLabel(thing.label, thing.t), line: -1, attached: thing });
  for (const span of slides) {
    // Every span is the start of a line; one that is not (the transcript changed since) is left out.
    const at = rows.findIndex((row) => row.line >= 0 && row.t === span.t);
    if (at < 0) continue;
    rows.splice(at, 0, { key: `slide-${span.n}`, kind: 'slide', t: span.t, text: slideRowLabel(span.n), line: -1, slide: span.n });
  }
  return rows;
}

/**
 * What is listed under the transcript: the things added after the recording was made, and, when
 * nothing was said at all, the things attached during it too (there is no line to sit after).
 */
export function addedLater(attached: readonly Attached[] | undefined, spokenLines: number): { key: string; text: string; attached: Attached }[] {
  return (attached ?? [])
    .filter((thing) => thing.t === null || spokenLines === 0)
    .map((thing) => ({ key: `attached-${thing.item_id}`, text: attachedRowLabel(thing.label, thing.t), attached: thing }));
}

/** The thing's own title, from "Photo: Whiteboard": the kind is already said on the row. */
export function attachedTitle(label: string): string {
  const at = label.indexOf(':');
  return at < 0 ? '' : label.slice(at + 1).trim();
}
