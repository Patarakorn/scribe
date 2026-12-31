// Edit mode on an opened save (M12): which words become fields, what Done sends, and how the
// save on the phone looks at once. The server applies the same edit with the same code
// (`applyTextEdits`), so the two cannot drift apart. Pure, so it is tested without a phone.
import { applyTextEdits, blockWords, editsFit, type TextEdits } from '@scribe/shared/edits';
import { isMarkerLine } from '@scribe/shared/recording';

import type { SaveDetail, SaveView } from '@/lib/save-logic';
import type { ToastInput } from '@/lib/toast-logic';
import { transcriptLines } from '@/lib/transcript-logic';

export type PartKind = 'dek' | 'block' | 'line';
/** One editable part. `index` is the block's place in the article or the line's place in the transcript; 0 for the summary line. */
export type EditablePart = { key: string; kind: PartKind; index: number; text: string };
/** What was typed into one part, and the words it was typed over. */
export type Draft = { text: string; was: string };
/** What has been typed so far, by part key. A part with no draft is as it was. */
export type Drafts = Readonly<Record<string, Draft>>;

export const draftKey = (kind: PartKind, index: number): string => (kind === 'dek' ? 'dek' : `${kind}-${index}`);

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * The words that become fields in edit mode. In the article: the summary line (also where the
 * save has none, so one that was emptied can be written again) and every block that has running
 * words. In the transcript: every line that was said, not the lines that mark a gap and not the
 * notes typed during a recording. Nothing in the other views.
 */
export function editableParts(detail: SaveDetail, view: SaveView): EditablePart[] {
  const { item } = detail;
  if (view === 'article') {
    const parts: EditablePart[] = [{ key: draftKey('dek', 0), kind: 'dek', index: 0, text: item.dek ?? '' }];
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

/**
 * Whether something that has the save written again (a change to "Your context", "Transcribe
 * again") can be started now. Not while its words are being edited: what was typed would be
 * sitting over words about to be replaced.
 */
export function canStartRewrite(detail: SaveDetail, editing: { on: boolean }): boolean {
  return !editing.on && !detail.item.rewriting;
}

/**
 * What became of a context note sent to the server. `rewriting`: stored, and the save is being
 * written again around it. `saved`: stored for a save that is still being read. `busy`: the save
 * was already being written again, so nothing was stored. `failed`: not reached, or refused.
 */
export type ContextOutcome = 'rewriting' | 'saved' | 'busy' | 'failed';

export function contextOutcome(sent: { ok: true; data: { status: 'rewriting' | 'saved' } } | { ok: false; status: number | null; code?: string }): ContextOutcome {
  if (sent.ok) return sent.data.status === 'saved' ? 'saved' : 'rewriting';
  return sent.status === 409 ? 'busy' : 'failed';
}

/** Whether the server has the note. Only then may the screen go on showing it. */
export const contextKept = (outcome: ContextOutcome): boolean => outcome === 'rewriting' || outcome === 'saved';

/** Under a Save that is off: why a note cannot be saved this moment. */
export const NOTE_WAITS = 'Scribe is writing this save again. You can save your context when it’s done.';

/**
 * What the person is told when the note was not kept. Nothing when it was. The toast's first line
 * is one line long, so what to do about a save being written again goes on the second.
 */
export function contextToast(outcome: ContextOutcome): ToastInput | null {
  if (contextKept(outcome)) return null;
  return outcome === 'busy' ? { text: 'Scribe is writing this save again.', sub: 'Add your context when it’s done.', subReads: true } : { text: 'Couldn’t save your context. Try again.' };
}

/**
 * What is typed into a part. The words it is typed over (`was`, the part as it is on screen at
 * that moment) are remembered from the first key on and never replaced: they are how a draft is
 * known to belong to the words it sits on.
 */
export function typedInto(drafts: Drafts, key: string, text: string, was: string): Drafts {
  return { ...drafts, [key]: { text, was: drafts[key]?.was ?? was } };
}

/**
 * The drafts that still belong to the save as it is now. A part is only a place (the third
 * block, the twelfth line), and the save can change while it is being edited: a rewrite or a
 * new transcription puts other words at the same place. A draft whose part no longer holds the
 * words it was typed over is dropped, so it is neither shown in nor sent for the wrong words.
 */
export function fittingDrafts(detail: SaveDetail, view: SaveView, drafts: Drafts): Drafts {
  const parts = new Map(editableParts(detail, view).map((part) => [part.key, part.text]));
  const kept = Object.entries(drafts).filter(([key, draft]) => parts.has(key) && oneLine(parts.get(key) ?? '') === oneLine(draft.was));
  return kept.length === Object.keys(drafts).length ? drafts : Object.fromEntries(kept);
}

/**
 * What Done sends: only the parts whose words changed, each with the words it was typed over, so
 * the server can refuse an edit whose place now holds something else. Null when none changed.
 * An emptied line of a transcript is not an edit.
 */
export function draftEdits(detail: SaveDetail, view: SaveView, drafts: Drafts): TextEdits | null {
  const fitting = fittingDrafts(detail, view, drafts);
  const edits: TextEdits = {};
  for (const part of editableParts(detail, view)) {
    const draft = fitting[part.key];
    if (draft === undefined) continue;
    const text = oneLine(draft.text);
    if (text === oneLine(part.text)) continue;
    if (part.kind === 'dek') edits.dek = { text, was: part.text };
    else if (part.kind === 'block') (edits.blocks ??= []).push({ index: part.index, text, was: part.text });
    else if (text) (edits.lines ??= []).push({ index: part.index, text, was: part.text });
  }
  return Object.keys(edits).length > 0 ? edits : null;
}

/**
 * The save as it is once the edit is stored. The summary line and the article are marked as the
 * person's; a transcript line is corrected where it is kept and needs no mark. The same object
 * comes back when the edit changes nothing, or no longer fits the save.
 */
export function withEdits(detail: SaveDetail, edits: TextEdits): SaveDetail {
  const { item } = detail;
  const stored = { dek: item.dek, article: item.article, raw_text: item.raw_text };
  // The server refuses an edit typed over words that are no longer there; so does the phone.
  if (!editsFit(stored, edits)) return detail;
  const patch = applyTextEdits(stored, edits);
  if (!patch) return detail;
  const marks = 'dek' in patch || 'article' in patch;
  return { ...detail, item: { ...item, ...(patch as Partial<SaveDetail['item']>), ...(marks ? { text_edited: true } : {}) } };
}

/**
 * Done sends the headline and the words as two writes, shown at once and each put back if it is
 * refused. Putting back the whole save as it was would also take away what the other write
 * stored, so each puts back only its own columns.
 */
export function headlineBack(now: SaveDetail, before: SaveDetail): SaveDetail {
  return { ...now, item: { ...now.item, title: before.item.title, title_edited: before.item.title_edited } };
}

/** The words as they were before an edit that was refused; everything else as it is now. */
export function wordsBack(now: SaveDetail, before: SaveDetail): SaveDetail {
  const { dek, article, raw_text, text_edited } = before.item;
  return { ...now, item: { ...now.item, dek, article, raw_text, text_edited } };
}
