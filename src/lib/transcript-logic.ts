// The transcript view (PRD 7.5): the timed lines of a video or a recording, searching them, and
// following the player through them. Pure, so it is tested without a phone.
import { readLinkRawText, type Segment } from '@scribe/shared/links';
import { isMarkerLine } from '@scribe/shared/recording';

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
/** `line` is the row's place among the spoken lines, which is what search and the player count in; -1 for a typed note. */
export type TranscriptRow = { key: string; kind: 'said' | 'note' | 'gap'; t: number; text: string; line: number };

/**
 * A recording's lines with the notes typed during it in place (PRD 8.2): each note comes after
 * what was being said when it was typed. A line that marks an interruption or a lost minute is
 * its own kind, drawn quietly.
 */
export function transcriptRows(lines: readonly Line[], notes: readonly TranscriptNote[]): TranscriptRow[] {
  const rows: TranscriptRow[] = lines.map((line, index) => ({ key: `line-${index}`, kind: isMarkerLine(line.text) ? 'gap' : 'said', t: line.t, text: line.text, line: index }));
  for (const note of [...notes].sort((a, b) => a.t_seconds - b.t_seconds)) {
    let at = rows.length;
    for (let index = rows.length - 1; index >= 0; index--) {
      if (rows[index].t <= note.t_seconds) break;
      at = index;
    }
    rows.splice(at, 0, { key: `note-${note.id}`, kind: 'note', t: note.t_seconds, text: note.text, line: -1 });
  }
  return rows;
}
