// GENERATED from packages/shared/src/edits.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// Editing what Scribe wrote (M12): the summary line, the words of the article and the lines of a
// transcript. The app works out which parts changed, the `capture` function puts them into the
// stored save, and the worker keeps them when it writes the save again. Pure, zod only.
import { z } from 'zod';

import { formatTimedText, parseTimedText, TRANSCRIPT_HEADING } from './links.ts';
import { isMarkerLine } from './recording.ts';

/** The longest one edited part may be: a long paragraph. */
export const MAX_EDIT_CHARS = 4000;
const MAX_EDITED_PARTS = 2000;

/** The longest stretch of stored words an edit may name as what it was typed over. */
const MAX_WAS_CHARS = 20_000;
const Was = z.string().max(MAX_WAS_CHARS);

const Part = z.object({ index: z.number().int().min(0).max(100_000), text: z.string().max(MAX_EDIT_CHARS), was: Was });

/**
 * The parts that changed. `blocks` counts the article's blocks as they are stored, and `lines`
 * the timed lines of the transcript as they are read, both before this edit. Every part says
 * what it was typed over (`was`; for a summary line the save did not have, the empty string):
 * a place is only a number, and the save may have been written again since the person began.
 */
export const TextEdits = z.object({
  dek: z.object({ text: z.string().max(MAX_EDIT_CHARS), was: Was }).optional(),
  blocks: z.array(Part).max(MAX_EDITED_PARTS).optional(),
  lines: z.array(Part).max(MAX_EDITED_PARTS).optional(),
});
export type TextEdits = z.infer<typeof TextEdits>;

/** What an edit is applied to: the columns of `items` that hold words. */
export type EditableText = { dek: string | null; article: unknown; raw_text: string | null };
/** The columns an edit changes. Only those that changed are present. */
export type TextPatch = { dek?: string | null; article?: Record<string, unknown>; raw_text?: string };

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const words = (value: unknown) => (typeof value === 'string' ? value : '');

/** Blocks that are only their words: emptied, they go. */
const PLAIN = new Set(['p', 'h', 'q']);
/** Blocks whose words sit beside a name or a time: emptied, the block stays. */
const NOTED = new Set(['ts', 'place']);

/** The running words of a block, the part that can be edited. Null for a picture and an exercise, which have none. */
export function blockWords(block: unknown): string | null {
  if (!isRecord(block) || typeof block.type !== 'string') return null;
  return PLAIN.has(block.type) || NOTED.has(block.type) ? words(block.text) : null;
}

/**
 * Puts the edited parts into the stored save and returns the columns to write, or null when
 * nothing would change. The article is handled as it is stored, so whatever else it carries is
 * kept. Every text becomes one line.
 */
export function applyTextEdits(stored: EditableText, edits: TextEdits): TextPatch | null {
  const patch: TextPatch = {};
  const article = isRecord(stored.article) ? stored.article : null;
  let nextArticle = article;

  if (edits.dek !== undefined) {
    const dek = oneLine(edits.dek.text) || null;
    if (dek !== (stored.dek ?? null)) {
      patch.dek = dek;
      if (article) nextArticle = { ...article, dek };
    }
  }

  if (article && Array.isArray(article.blocks) && edits.blocks?.length) {
    const changed = new Map<number, string>();
    for (const edit of edits.blocks) {
      const now = blockWords(article.blocks[edit.index]);
      if (now === null) continue;
      const text = oneLine(edit.text);
      // An edit that only repeats the stored words (give or take the space around them) is no edit.
      if (text !== oneLine(now)) changed.set(edit.index, text);
    }
    if (changed.size > 0) {
      const blocks: unknown[] = [];
      article.blocks.forEach((block, index) => {
        const text = changed.get(index);
        if (text === undefined) blocks.push(block);
        else if (text || NOTED.has((block as { type: string }).type)) blocks.push({ ...(block as Record<string, unknown>), text });
      });
      nextArticle = { ...(nextArticle ?? article), blocks };
    }
  }
  if (nextArticle && nextArticle !== article) patch.article = nextArticle;

  if (stored.raw_text && edits.lines?.length) {
    const rawText = editedTranscript(stored.raw_text, edits.lines);
    if (rawText !== null) patch.raw_text = rawText;
  }

  return Object.keys(patch).length > 0 ? patch : null;
}

/** The timed lines of a stored text, or null when it has no transcript. */
function timedLines(rawText: string | null): { text: string }[] | null {
  if (!rawText) return null;
  const at = rawText.indexOf(`${TRANSCRIPT_HEADING}\n`);
  return at < 0 ? null : parseTimedText(rawText.slice(at + TRANSCRIPT_HEADING.length + 1));
}

/**
 * True when every part of an edit is still what the person typed over: the summary line, each
 * block and each line holds the words the edit names, give or take the space around them. When
 * it is false the save changed underneath (it was written again, or edited elsewhere) and the
 * edit must not be applied: its places would point at other words.
 */
export function editsFit(stored: EditableText, edits: TextEdits): boolean {
  if (edits.dek !== undefined && oneLine(edits.dek.was) !== oneLine(stored.dek ?? '')) return false;
  if (edits.blocks?.length) {
    const blocks = isRecord(stored.article) && Array.isArray(stored.article.blocks) ? stored.article.blocks : [];
    for (const edit of edits.blocks) {
      const now = blockWords(blocks[edit.index]);
      if (now === null || oneLine(now) !== oneLine(edit.was)) return false;
    }
  }
  if (edits.lines?.length) {
    const lines = timedLines(stored.raw_text);
    if (!lines) return false;
    for (const edit of edits.lines) {
      const line = lines[edit.index];
      if (!line || isMarkerLine(line.text) || oneLine(line.text) !== oneLine(edit.was)) return false;
    }
  }
  return true;
}

/** The stored text with some of its timed lines changed, or null when none would change. What comes before the transcript is left as it is. */
function editedTranscript(rawText: string, edits: readonly { index: number; text: string }[]): string | null {
  const at = rawText.indexOf(`${TRANSCRIPT_HEADING}\n`);
  if (at < 0) return null;
  const head = rawText.slice(0, at + TRANSCRIPT_HEADING.length + 1);
  const lines = parseTimedText(rawText.slice(head.length));
  let changed = false;
  for (const edit of edits) {
    const line = lines[edit.index];
    const text = oneLine(edit.text);
    // A line that marks a gap is Scribe's, and an emptied line would lose its place in the recording.
    if (!line || !text || isMarkerLine(line.text) || text === line.text) continue;
    line.text = text;
    changed = true;
  }
  return changed ? `${head}${formatTimedText(lines)}` : null;
}

/**
 * The words of an article as Ask should find them: the summary line, then every block's words
 * with the names beside them. Used for a save whose text was edited, where the article says
 * something the original does not.
 */
export function articleWords(item: { dek: string | null; article: unknown }): string {
  const parts: string[] = [];
  if (item.dek?.trim()) parts.push(oneLine(item.dek));
  const blocks = isRecord(item.article) && Array.isArray(item.article.blocks) ? item.article.blocks : [];
  for (const block of blocks) {
    if (!isRecord(block)) continue;
    const line = [block.title, block.name, block.text, block.cue].map(words).map(oneLine).filter(Boolean).join('. ').replace(/\.\. /g, '. ');
    if (line) parts.push(line);
  }
  return parts.join('\n\n');
}
