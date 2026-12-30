// GENERATED from packages/shared/src/mixed.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// Saves made of more than one kind of thing (M14).
//
// Two shapes, one list of pages (item_relations, kind 'combined', `in_guide`):
//   * A guide: a new save written from its sources (M7, M13). Since M14 a source can be a PDF,
//     a note or a recording as well as a photo, so what the guide is given of each is decided
//     here: a long recording as its write-up, and the words a person edited beside what was read.
//   * A recording that something was added to. It stays a recording: its transcript is its own,
//     and what was added is shown to the model beside it, each thing with the second it was
//     attached at when it was attached while recording.
import { articleWords } from './edits.ts';
import { clockLabel } from './links.ts';

/**
 * The picture a page is shown by: a photo is shown as itself, a link by its thumbnail, a PDF of
 * slides by its first slide, and anything else by its name alone.
 */
export function pagePicture(source: { type: string; original_path: string | null; thumb_path: string | null; view_data?: unknown }): { path: string | null; bucket: 'originals' | 'derived' | null } {
  if ((source.type === 'photo' || source.type === 'screenshot') && source.original_path) return { path: source.original_path, bucket: 'originals' };
  if (source.thumb_path) return { path: source.thumb_path, bucket: 'derived' };
  const slides = isRecord(source.view_data) && Array.isArray(source.view_data.pages) ? source.view_data.pages : [];
  const first = isRecord(slides[0]) && typeof slides[0].thumb_path === 'string' ? slides[0].thumb_path : null;
  return first ? { path: first, bucket: 'derived' } : { path: null, bucket: null };
}

/** The most pages one save holds: a guide's sources, or what is added to a recording. */
export const MAX_GUIDE_PAGES = 20;

/** From here on a recording is given to a guide as its write-up: about ten minutes of speech. */
export const WRITE_UP_FROM_CHARS = 8000;
const EDITED_HEAD = 'The person rewrote Scribe’s write-up of this one. Their words:';
const WRITE_UP_HEAD = 'A recording, given here as its write-up.';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const line = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

export type SourceWords = { type: string; raw_text: string | null; text_edited?: boolean | null; dek: string | null; article: unknown; view_data: unknown };

/** A long recording as the page Scribe wrote of it: the summary line, the summary, the key points, the chapters with their times. */
function writeUp(source: SourceWords): string | null {
  const data = isRecord(source.view_data) ? source.view_data : {};
  const list = (value: unknown) => (Array.isArray(value) ? value : []);
  const parts = [
    line(source.dek),
    ...list(data.summary).map(line),
    ...list(data.key_points).map(line).filter(Boolean).map((point) => `- ${point}`),
    ...list(data.chapters).flatMap((chapter) => {
      if (!isRecord(chapter) || !line(chapter.title)) return [];
      const summary = line(chapter.summary);
      return [`[${clockLabel(Number(chapter.t_start) || 0)}] ${line(chapter.title)}${summary ? `: ${summary}` : ''}`];
    }),
  ].filter(Boolean);
  return parts.length > 0 ? [WRITE_UP_HEAD, ...parts].join('\n') : null;
}

/**
 * What a guide is given of one source: what Scribe read in it, and, when the person changed
 * Scribe's write-up of it (M12), their words too. Null when there is nothing to read.
 */
export function sourceText(source: SourceWords): string | null {
  let read = source.raw_text?.trim() || null;
  if (read && source.type === 'recording' && read.length > WRITE_UP_FROM_CHARS) read = writeUp(source) ?? `${read.slice(0, WRITE_UP_FROM_CHARS).trimEnd()}…`;
  const own = source.text_edited ? articleWords({ dek: source.dek, article: source.article }).replace(/\n{2,}/g, '\n').trim() : '';
  if (!own) return read;
  return [read, EDITED_HEAD, own].filter(Boolean).join('\n');
}

// ------------------------------------------------------------------ added to a recording

/** How much of one attached thing, and of all of them together, the model is shown. */
export const ATTACHED_TEXT_MAX = 1500;
export const ATTACHED_TOTAL_MAX = 12_000;

/** One thing added to a recording, as the model is shown it. `at` is the second it was attached at, or null for one added afterwards. */
export type AttachedInput = { label: string; at: number | null; text: string; note: string | null };

export function attachedInputs(things: readonly { label: string; t: number | null; text: string | null; note: string | null }[]): AttachedInput[] {
  let room = ATTACHED_TOTAL_MAX;
  return things.slice(0, MAX_GUIDE_PAGES).map((thing) => {
    const text = (thing.text?.trim() ?? '').slice(0, Math.min(ATTACHED_TEXT_MAX, room));
    room -= text.length;
    return { label: thing.label, at: thing.t === null ? null : Math.max(0, Math.floor(thing.t)), text, note: line(thing.note) || null };
  });
}

/** "Attached at 12:40", or "Added later" for something added after the recording ended. */
export const attachedWhen = (at: number | null): string => (at === null ? 'Added later' : `Attached at ${clockLabel(at)}`);

/** One attached thing as a line search reads, where it was attached. */
export function attachedLine(thing: AttachedInput): string {
  const text = line(thing.text);
  return `(${attachedWhen(thing.at)}. ${thing.label}${thing.note ? ` (${thing.note})` : ''}${text ? `: ${text}` : ''})`;
}

/** What the person is shown for an attachment in a transcript: "Photo · 12:40". */
export function attachedRowLabel(label: string, t: number | null): string {
  const kind = label.split(':')[0].trim() || 'Attachment';
  return t === null ? kind : `${kind} · ${clockLabel(t)}`;
}
