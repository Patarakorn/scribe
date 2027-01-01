// GENERATED from packages/shared/src/writeup-edit.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// Ask edits a save's write-up (M18): the person says "make the summary one sentence" or "add a
// section on cardio", the chat model sends the new title, summary line or the whole new list of
// blocks, and this puts it into the stored save. What was there before is kept for Undo, with a
// digest of what the edit wrote: Undo goes ahead only while the save still holds exactly that.
//
// What an edit may change: the title, the summary line (`dek`) and the article's blocks (reword,
// add, remove, reorder). Never the transcript or the original (`raw_text`), the places list, the
// actionables, or a picture's file: a picture or a place may be kept, moved or re-captioned, not
// invented. Pure, zod only, shared by the chat function, the capture function and the tests.
//
// The moments under a video (`article.marks`) do not point at blocks; they are made from the
// timestamped notes (or the exercises) when Scribe writes the article. When every mark is one of
// those notes, they are made again from the edited blocks, the same way; marks that came from
// somewhere else (places, chapters) are left as they are.
import { z } from 'zod';

import { MAX_EDIT_CHARS } from './edits.ts';
import { clockSeconds } from './links.ts';
import { ArticleBlock, TITLE_MAX } from './understand.ts';

/** The most blocks an edited write-up may have. */
export const WRITEUP_BLOCKS_MAX = 200;
/** The longest summary line an edit may write. */
export const WRITEUP_DEK_MAX = 600;
const MAX_MARKS = 12;
const BLOCK_TYPES = ['p', 'h', 'q', 'place', 'img', 'ts', 'ex'] as const;

/**
 * One block of the edited write-up, as the model sends it. `keep` names a block of the stored
 * article by its index (as `writeupBlocks` numbers them): alone, that block as it is; with other
 * fields, that block with those fields changed. Without `keep`, a whole block of `type`.
 */
export const EditedBlock = z.object({
  keep: z.number().int().min(0).max(10_000).nullable().optional().describe('The index (i) of a block of the write-up to keep. Alone it keeps the block exactly; with other fields it changes only those.'),
  type: z.enum(BLOCK_TYPES).nullable().optional().describe('p paragraph, h heading, q quote, place, img picture, ts timestamped note, ex exercise. Needed for a new block.'),
  text: z.string().max(MAX_EDIT_CHARS).nullable().optional(),
  attribution: z.string().max(200).nullable().optional().describe('q: who said it.'),
  title: z.string().max(200).nullable().optional().describe('ts: the note’s title.'),
  at: z.string().max(20).nullable().optional().describe('ts, ex: where in the video, as 2:14.'),
  name: z.string().max(200).nullable().optional().describe('place, ex: its name.'),
  neighborhood: z.string().max(200).nullable().optional(),
  number: z.number().int().positive().max(1000).nullable().optional().describe('place: its number on the map.'),
  path: z.string().max(500).nullable().optional().describe('img: never set this; keep a picture with keep.'),
  caption: z.string().max(MAX_EDIT_CHARS).nullable().optional(),
  sets: z.string().max(200).nullable().optional(),
  cue: z.string().max(MAX_EDIT_CHARS).nullable().optional(),
});
export type EditedBlock = z.infer<typeof EditedBlock>;

/** What an edit asks for. Absent or null: as it is. `dek: ''`: no summary line. `blocks`: the whole new list. */
export type WriteupEdit = { title?: string | null; dek?: string | null; blocks?: readonly EditedBlock[] | null };

/** The columns of `items` an edit reads and writes, and what `item_revisions.before` keeps. */
export type Writeup = { title: string | null; title_edited: boolean; dek: string | null; article: unknown; text_edited: boolean };
/** The columns `writeupOf` reads, for a select. */
export const WRITEUP_COLUMNS = 'title,title_edited,dek,article,text_edited';

export type WriteupResult = { ok: true; after: Writeup; changed: { title: boolean; dek: boolean; blocks: boolean } } | { ok: false; reason: string };

type Loose = Record<string, unknown>;
const isRecord = (value: unknown): value is Loose => typeof value === 'object' && value !== null && !Array.isArray(value);
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const stringOr = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** The write-up columns of a row of `items`, and nothing else. */
export function writeupOf(row: Loose): Writeup {
  return {
    title: stringOr(row.title),
    title_edited: row.title_edited === true,
    dek: stringOr(row.dek),
    article: row.article ?? null,
    text_edited: row.text_edited === true,
  };
}

const storedBlocks = (article: unknown): Loose[] => (isRecord(article) && Array.isArray(article.blocks) ? (article.blocks as unknown[]).filter(isRecord) : []);

/**
 * The article's blocks as the model reads them before an edit: each with its index and its
 * fields, a picture by its caption only (its file stays where it is).
 */
export function writeupBlocks(article: unknown): Loose[] {
  return storedBlocks(article).map((block, i) => {
    const { path: _path, ...rest } = block;
    return { i, ...(block.type === 'img' ? rest : block) };
  });
}

const FIELDS: Record<(typeof BLOCK_TYPES)[number], readonly string[]> = {
  p: ['text'],
  h: ['text'],
  q: ['text', 'attribution'],
  place: ['number', 'name', 'neighborhood', 'text'],
  img: ['path', 'caption'],
  ts: ['at', 'title', 'text'],
  ex: ['name', 'sets', 'cue', 'at'],
};
/** Fields a block of this type must have, filled with null when the model leaves them out. */
const NULLABLE = new Set(['attribution', 'neighborhood', 'caption', 'sets', 'cue', 'at']);
const WORDY = new Set(['text', 'title', 'name', 'caption', 'cue', 'attribution', 'neighborhood', 'sets', 'at']);

/** One block of the new list, or why it cannot be. */
function resolveBlock(entry: EditedBlock, index: number, stored: readonly Loose[]): { block: Loose } | { reason: string } {
  let base: Loose | null = null;
  if (entry.keep !== undefined && entry.keep !== null) {
    base = stored[entry.keep] ?? null;
    if (!base) return { reason: `Block ${index} keeps block ${entry.keep}, which the write-up does not have. Read it again with get_writeup.` };
    if (entry.type && entry.type !== base.type) return { reason: `Block ${index} keeps block ${entry.keep} but gives it another kind. Write a new block instead.` };
  }
  const type = (base?.type ?? entry.type) as string | undefined;
  if (!type || !(BLOCK_TYPES as readonly string[]).includes(type)) return { reason: `Block ${index} is of a kind the write-up does not have. Use p, h, q, place, img, ts or ex.` };
  const block: Loose = { type };
  for (const field of FIELDS[type as keyof typeof FIELDS]) {
    const given = (entry as Loose)[field];
    let value = given !== undefined && given !== null ? given : (base?.[field] ?? null);
    if (typeof value === 'string' && WORDY.has(field)) value = field === 'text' || field === 'caption' || field === 'cue' ? value.trim() : oneLine(value);
    if (value === null && !NULLABLE.has(field) && field !== 'text') return { reason: `Block ${index} (${type}) needs a ${field}.` };
    block[field] = value ?? (field === 'text' ? '' : null);
  }
  for (const field of FIELDS[type as keyof typeof FIELDS]) {
    const value = block[field];
    if (typeof value === 'string' && value.length > MAX_EDIT_CHARS) return { reason: `Block ${index} is too long. Keep each block under ${MAX_EDIT_CHARS} characters.` };
  }
  const parsed = ArticleBlock.safeParse(block);
  if (!parsed.success) return { reason: `Block ${index} (${type}) has no words, or is missing what a ${type} block needs.` };
  return { block: parsed.data as Loose };
}

const same = (a: unknown, b: unknown) => stableJson(a) === stableJson(b);

type Mark = { time: number; label: string };
function timedOf(blocks: readonly Loose[], type: 'ts' | 'ex'): Mark[] {
  return blocks.flatMap((block) => {
    if (block.type !== type || typeof block.at !== 'string') return [];
    const time = clockSeconds(block.at);
    const label = type === 'ts' ? block.title : block.name;
    return time === null || typeof label !== 'string' ? [] : [{ time, label }];
  });
}

/** The marks after the blocks changed (see the note at the top of this file). */
function marksAfter(marks: unknown, before: readonly Loose[], after: readonly Loose[]): unknown {
  if (!Array.isArray(marks) || marks.length === 0) return marks;
  for (const type of ['ts', 'ex'] as const) {
    const made = timedOf(before, type).slice(0, MAX_MARKS);
    const fromThese = marks.length === made.length && marks.every((mark, index) => isRecord(mark) && mark.time === made[index].time && mark.label === made[index].label);
    if (fromThese) return timedOf(after, type).slice(0, MAX_MARKS);
  }
  return marks;
}

/**
 * Puts an edit into the write-up, or says why it cannot. The new summary line also goes into
 * the article, and a new title into its headline. The summary line and the blocks are marked as
 * the person's (`text_edited`) and a new title too (`title_edited`), so a later rewrite keeps them.
 */
export function applyWriteupEdit(before: Writeup, edit: WriteupEdit, known: { places?: readonly string[] } = {}): WriteupResult {
  if (!isRecord(before.article)) return { ok: false, reason: 'This save has no write-up to edit.' };
  let article: Loose = before.article;
  const changed = { title: false, dek: false, blocks: false };
  let title = before.title;
  let dek = before.dek;

  if (edit.title !== undefined && edit.title !== null) {
    const next = oneLine(edit.title);
    if (!next) return { ok: false, reason: 'The title cannot be empty.' };
    if (next.length > TITLE_MAX) return { ok: false, reason: `The title is too long. Keep it under ${TITLE_MAX} characters.` };
    if (next !== before.title) {
      title = next;
      changed.title = true;
      article = { ...article, headline: next };
    }
  }

  if (edit.dek !== undefined && edit.dek !== null) {
    const next = oneLine(edit.dek) || null;
    if (next && next.length > WRITEUP_DEK_MAX) return { ok: false, reason: `The summary line is too long. Keep it under ${WRITEUP_DEK_MAX} characters.` };
    if (next !== (before.dek ?? null)) {
      dek = next;
      changed.dek = true;
      article = { ...article, dek: next };
    }
  }

  if (edit.blocks !== undefined && edit.blocks !== null) {
    const stored = storedBlocks(before.article);
    if (edit.blocks.length === 0) return { ok: false, reason: 'That would leave the write-up empty. Keep at least one block.' };
    if (edit.blocks.length > WRITEUP_BLOCKS_MAX) return { ok: false, reason: `That is too many blocks. Keep it under ${WRITEUP_BLOCKS_MAX}.` };
    const pictures = new Set(stored.flatMap((block) => (block.type === 'img' && typeof block.path === 'string' ? [block.path] : [])));
    const places = new Set([...stored.flatMap((block) => (block.type === 'place' && typeof block.name === 'string' ? [block.name] : [])), ...(known.places ?? [])].map((name) => oneLine(name).toLowerCase()));
    const blocks: Loose[] = [];
    for (const [index, entry] of edit.blocks.entries()) {
      const resolved = resolveBlock(entry, index, stored);
      if ('reason' in resolved) return { ok: false, reason: resolved.reason };
      const block = resolved.block;
      if (block.type === 'img' && !pictures.has(String(block.path))) return { ok: false, reason: `Block ${index} is a picture the save does not have. Keep its own pictures with keep; never add one.` };
      if (block.type === 'place' && !places.has(oneLine(String(block.name)).toLowerCase())) return { ok: false, reason: `Block ${index} names a place the save does not have. Only its own places can be in the write-up.` };
      blocks.push(block);
    }
    if (!same(blocks, stored)) {
      changed.blocks = true;
      article = { ...article, blocks, ...(Array.isArray(article.marks) ? { marks: marksAfter(article.marks, stored, blocks) } : {}) };
    }
  }

  if (!changed.title && !changed.dek && !changed.blocks) return { ok: false, reason: 'Nothing would change: the write-up already says that.' };
  return {
    ok: true,
    changed,
    after: {
      title,
      title_edited: before.title_edited || changed.title,
      dek,
      article,
      text_edited: before.text_edited || changed.dek || changed.blocks,
    },
  };
}

/** JSON with every object's keys in order: the database hands `jsonb` back with its keys reordered. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((entry) => stableJson(entry === undefined ? null : entry)).join(',')}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** cyrb53: a fast 53-bit string hash. Not for secrets: it tells one write-up from another. */
function cyrb53(text: string, seed: number): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

/**
 * What the write-up says, as a short string: its title, summary line and article. Two hashes and
 * the length, so a write-up that changed in any way reads differently. The marks that say whose
 * words they are (`title_edited`, `text_edited`) are not part of it.
 */
export function writeupDigest(writeup: Pick<Writeup, 'title' | 'dek' | 'article'>): string {
  const text = stableJson({ title: writeup.title ?? null, dek: writeup.dek ?? null, article: writeup.article ?? null });
  return `w1:${text.length.toString(16)}:${cyrb53(text, 1)}${cyrb53(text, 7)}`;
}
