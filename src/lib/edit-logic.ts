// Edit mode on an opened save (M12): which words become fields, what Done sends, and how the
// save on the phone looks at once. The server applies the same edit with the same code
// (`applyTextEdits`), so the two cannot drift apart. Pure, so it is tested without a phone.
import { applyTextEdits, blockWords, type TextEdits } from '@scribe/shared/edits';
import { isMarkerLine } from '@scribe/shared/recording';

import type { SaveDetail, SaveView } from '@/lib/save-logic';
import { transcriptLines } from '@/lib/transcript-logic';

export type PartKind = 'dek' | 'block' | 'line';
/** One editable part. `index` is the block's place in the article or the line's place in the transcript; 0 for the summary line. */
export type EditablePart = { key: string; kind: PartKind; index: number; text: string };
/** What has been typed so far, by part key. A part with no draft is as it was. */
export type Drafts = Readonly<Record<string, string>>;

export const draftKey = (kind: PartKind, index: number): string => (kind === 'dek' ? 'dek' : `${kind}-${index}`);

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * The words that become fields in edit mode. In the article: the summary line and every block
 * that has running words. In the transcript: every line that was said, not the lines that mark a
 * gap and not the notes typed during a recording. Nothing in the other views.
 */
export function editableParts(detail: SaveDetail, view: SaveView): EditablePart[] {
  const { item } = detail;
  if (view === 'article') {
    const parts: EditablePart[] = [];
    if (item.dek) parts.push({ key: draftKey('dek', 0), kind: 'dek', index: 0, text: item.dek });
    (item.article?.blocks ?? []).forEach((block, index) => {
      const text = blockWords(block);
      if (text !== null) parts.push({ key: draftKey('block', index), kind: 'block', index, text });
    });
    return parts;
  }
  if (view === 'transcript') {
    const parts: EditablePart[] = [];
    transcriptLines(item.raw_text).forEach((line, index) => {
      if (!isMarkerLine(line.text)) parts.push({ key: draftKey('line', index), kind: 'line', index, text: line.text });
    });
    return parts;
  }
  return [];
}

/** Edit mode can be entered on a save that has been read, is not being written again, and has words on this view. */
export function canEdit(detail: SaveDetail, view: SaveView): boolean {
  return detail.item.status === 'ready' && !detail.item.rewriting && editableParts(detail, view).length > 0;
}

/** What Done sends: only the parts whose words changed. Null when none did. An emptied line of a transcript is not an edit. */
export function draftEdits(detail: SaveDetail, view: SaveView, drafts: Drafts): TextEdits | null {
  const edits: TextEdits = {};
  for (const part of editableParts(detail, view)) {
    const draft = drafts[part.key];
    if (draft === undefined) continue;
    const text = oneLine(draft);
    if (text === oneLine(part.text)) continue;
    if (part.kind === 'dek') edits.dek = text;
    else if (part.kind === 'block') (edits.blocks ??= []).push({ index: part.index, text });
    else if (text) (edits.lines ??= []).push({ index: part.index, text });
  }
  return Object.keys(edits).length > 0 ? edits : null;
}

/**
 * The save as it is once the edit is stored. The summary line and the article are marked as the
 * person's; a transcript line is corrected where it is kept and needs no mark. The same object
 * comes back when the edit changes nothing.
 */
export function withEdits(detail: SaveDetail, edits: TextEdits): SaveDetail {
  const { item } = detail;
  const patch = applyTextEdits({ dek: item.dek, article: item.article, raw_text: item.raw_text }, edits);
  if (!patch) return detail;
  const marks = 'dek' in patch || 'article' in patch;
  return { ...detail, item: { ...item, ...(patch as Partial<SaveDetail['item']>), ...(marks ? { text_edited: true } : {}) } };
}
