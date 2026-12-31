// M12 edit mode: which words of an opened save become fields, what Done sends, and how the save
// on the phone looks at once.
import { describe, expect, it } from 'vitest';

import { canEdit, canStartRewrite, contextKept, contextOutcome, contextToast, draftEdits, draftKey, editableParts, fittingDrafts, headlineBack, typedInto, withEdits, wordsBack, type Drafts } from '@/lib/edit-logic';
import { gapLine } from '@scribe/shared/recording';
import type { SaveDetail } from '@/lib/save-logic';
import { transcriptLines } from '@/lib/transcript-logic';

const BLOCKS = [
  { type: 'p' as const, text: 'One mild broth and one spicy.' },
  { type: 'h' as const, text: 'What to buy' },
  { type: 'img' as const, path: 'u/i/pic.jpg', caption: null },
  { type: 'ts' as const, at: '0:14', title: 'The broth', text: 'Simmer for an hour.' },
  { type: 'ex' as const, name: 'Bench press', sets: '4 × 8', cue: null, at: null },
];
const VIDEO = `Title: Graphs\n\nTranscript:\n[0:00] Welcome to the lecture.\n[1:00] ${gapLine(75)}\n[2:15] Today is cruise calls algorithm.`;
const detail = (over: Partial<SaveDetail['item']> = {}): SaveDetail => ({
  item: {
    id: 'i1',
    type: 'note',
    status: 'ready',
    title: 'Hot pot Saturday',
    title_edited: false,
    text_edited: false,
    dek: 'Two broths.',
    view: 'article',
    view_data: null,
    article: { kicker: null, headline: 'Hot pot Saturday', dek: 'Two broths.', source_line: null, hero: null, blocks: BLOCKS, marks: [], pages: [] },
    context_note: null,
    rewriting: false,
    source_line: null,
    source_url: null,
    source_platform: null,
    source_author: null,
    duration_seconds: null,
    original_path: null,
    original_name: null,
    original_mime: null,
    thumb_path: null,
    raw_text: 'Hot pot Saturday: two broths.',
    captured_at: '2026-12-18T17:00:00.000Z',
    calendar_added_at: null,
    audio_delete_after: null,
    audio_deleted_at: null,
    recovered_seconds: null,
    ...over,
  },
  actionables: [],
  reminders: [],
  places: [],
  segments: [],
  notes: [],
});
const video = (over: Partial<SaveDetail['item']> = {}) => detail({ type: 'video', view: 'transcript', raw_text: VIDEO, view_data: { summary: ['About graphs.'], key_points: [], chapters: [] }, ...over });

describe('what becomes a field in edit mode', () => {
  it('in the article: the summary line and every block that has words', () => {
    expect(editableParts(detail(), 'article')).toEqual([
      { key: 'dek', kind: 'dek', index: 0, text: 'Two broths.' },
      { key: 'block-0', kind: 'block', index: 0, text: 'One mild broth and one spicy.' },
      { key: 'block-1', kind: 'block', index: 1, text: 'What to buy' },
      { key: 'block-3', kind: 'block', index: 3, text: 'Simmer for an hour.' },
    ]);
  });

  it('a summary line to type into where the save has none, so one that was emptied can be written again', () => {
    const parts = editableParts(detail({ dek: null }), 'article');
    expect(parts.map((part) => part.key)).toEqual(['dek', 'block-0', 'block-1', 'block-3']);
    expect(parts[0]).toEqual({ key: 'dek', kind: 'dek', index: 0, text: '' });
  });

  it('in the transcript: every line that was said, and not the line that marks a gap', () => {
    expect(editableParts(video(), 'transcript')).toEqual([
      { key: 'line-0', kind: 'line', index: 0, text: 'Welcome to the lecture.' },
      { key: 'line-2', kind: 'line', index: 2, text: 'Today is cruise calls algorithm.' },
    ]);
  });

  it('nothing in the other views', () => {
    for (const view of ['list', 'thread', 'event', 'media_only', 'map', 'follow_along', 'deck'] as const) expect(editableParts(video(), view)).toEqual([]);
  });

  it('names a part the same way the screen does', () => {
    expect([draftKey('dek', 0), draftKey('block', 3), draftKey('line', 12)]).toEqual(['dek', 'block-3', 'line-12']);
  });

  it('can be entered only on a save that has been read and is not being written again', () => {
    expect(canEdit(detail(), 'article')).toBe(true);
    expect(canEdit(video(), 'transcript')).toBe(true);
    expect(canEdit(detail({ rewriting: true }), 'article')).toBe(false);
    expect(canEdit(detail({ status: 'understanding' }), 'article')).toBe(false);
    expect(canEdit(detail(), 'list')).toBe(false);
    expect(canEdit(detail({ dek: null, article: null }), 'media_only')).toBe(false);
  });
});

/** Drafts typed over the save as `detail()` and `video()` hold it. */
const over = (save: SaveDetail, view: 'article' | 'transcript', texts: Record<string, string>): Drafts => {
  const parts = new Map(editableParts(save, view).map((part) => [part.key, part.text]));
  return Object.fromEntries(Object.entries(texts).map(([key, text]) => [key, { text, was: parts.get(key) ?? 'Words that were never there.' }]));
};

describe('what is typed', () => {
  it('remembers the words it was typed over, from the first key on', () => {
    const first = typedInto({}, 'block-0', 'One mild broth and one spicy!', 'One mild broth and one spicy.');
    expect(first).toEqual({ 'block-0': { text: 'One mild broth and one spicy!', was: 'One mild broth and one spicy.' } });
    // The part may be different by the time the next key lands; what the draft was typed over does not change.
    const second = typedInto(first, 'block-0', 'One mild broth and one spicy!!', 'With your note in mind: Ana is vegetarian');
    expect(second['block-0']).toEqual({ text: 'One mild broth and one spicy!!', was: 'One mild broth and one spicy.' });
    expect(typedInto(second, 'dek', 'Two.', 'Two broths.')).toMatchObject({ 'block-0': second['block-0'], dek: { text: 'Two.', was: 'Two broths.' } });
  });

  it('is kept while the save is as it was', () => {
    const drafts = over(detail(), 'article', { dek: 'Two broths, one mild.', 'block-3': 'Simmer for two hours.' });
    expect(fittingDrafts(detail(), 'article', drafts)).toEqual(drafts);
  });

  it('is dropped for a part whose words changed underneath, and kept for the others', () => {
    const drafts = over(detail(), 'article', { dek: 'Two broths, one mild.', 'block-0': 'One mild broth, one spicy, and a quokka.', 'block-3': 'Simmer for two hours.' });
    // The save was written again: a new paragraph is first and every block after it moved down one.
    const rewritten = detail({ article: { ...detail().item.article!, blocks: [{ type: 'p' as const, text: 'With your note in mind: Ana is vegetarian' }, ...BLOCKS] } });
    const left = fittingDrafts(rewritten, 'article', drafts);
    expect(Object.keys(left)).toEqual(['dek']);
    // Nothing typed over the old first paragraph may be shown in, or sent for, the new one.
    expect(draftEdits(rewritten, 'article', drafts)).toEqual({ dek: { text: 'Two broths, one mild.', was: 'Two broths.' } });
  });

  it('is dropped for a part that is gone, and on a view that has no such part', () => {
    const drafts = over(detail(), 'article', { 'block-3': 'Simmer for two hours.' });
    expect(fittingDrafts(detail({ article: { ...detail().item.article!, blocks: BLOCKS.slice(0, 2) } }), 'article', drafts)).toEqual({});
    expect(fittingDrafts(detail(), 'list', drafts)).toEqual({});
  });

  it('is dropped for a transcript line once the recording was transcribed again', () => {
    const drafts = over(video(), 'transcript', { 'line-2': 'Today is Kruskal’s algorithm.' });
    const again = video({ raw_text: VIDEO.replace('Today is cruise calls algorithm.', 'Today is Kruskal’s algorithm, then Prim’s.') });
    expect(fittingDrafts(again, 'transcript', drafts)).toEqual({});
    expect(draftEdits(again, 'transcript', drafts)).toBeNull();
  });
});

describe('what Done sends', () => {
  it('is only the parts whose words changed, each with the words it was typed over', () => {
    const drafts = over(detail(), 'article', { dek: 'Two broths, one mild.', 'block-0': 'One mild broth and one spicy.', 'block-3': 'Simmer for two hours.' });
    expect(draftEdits(detail(), 'article', drafts)).toEqual({ dek: { text: 'Two broths, one mild.', was: 'Two broths.' }, blocks: [{ index: 3, text: 'Simmer for two hours.', was: 'Simmer for an hour.' }] });
  });

  it('is nothing when nothing changed, whatever the spaces', () => {
    expect(draftEdits(detail(), 'article', {})).toBeNull();
    expect(draftEdits(detail(), 'article', over(detail(), 'article', { dek: ' Two  broths. ', 'block-1': 'What to buy' }))).toBeNull();
  });

  it('carries an emptied paragraph, which Done removes', () => {
    expect(draftEdits(detail(), 'article', over(detail(), 'article', { 'block-1': '' }))).toEqual({ blocks: [{ index: 1, text: '', was: 'What to buy' }] });
  });

  it('carries a summary line typed where there was none', () => {
    const bare = detail({ dek: null });
    expect(draftEdits(bare, 'article', over(bare, 'article', { dek: 'Two broths.' }))).toEqual({ dek: { text: 'Two broths.', was: '' } });
    expect(draftEdits(bare, 'article', over(bare, 'article', { dek: '  ' }))).toBeNull();
  });

  it('is the changed lines of a transcript, and never a draft for something that is not a field', () => {
    const drafts = { ...over(video(), 'transcript', { 'line-2': 'Today is Kruskal’s algorithm.', 'line-0': '' }), 'line-1': { text: 'Not a gap', was: gapLine(75) }, 'block-0': { text: 'Not on this view', was: 'One mild broth and one spicy.' } };
    expect(draftEdits(video(), 'transcript', drafts)).toEqual({ lines: [{ index: 2, text: 'Today is Kruskal’s algorithm.', was: 'Today is cruise calls algorithm.' }] });
  });
});

describe('the save on the phone after Done', () => {
  it('holds the new words and is marked as edited', () => {
    const after = withEdits(detail(), { dek: { text: 'Two broths, one mild.', was: 'Two broths.' }, blocks: [{ index: 0, text: 'A quokka.', was: 'One mild broth and one spicy.' }] });
    expect(after.item).toMatchObject({ dek: 'Two broths, one mild.', text_edited: true });
    expect(after.item.article?.blocks[0]).toEqual({ type: 'p', text: 'A quokka.' });
    expect(after.item.article?.blocks.slice(1)).toEqual(BLOCKS.slice(1));
  });

  it('holds the new line where the transcript is read from', () => {
    const after = withEdits(video(), { lines: [{ index: 2, text: 'Today is Kruskal’s algorithm.', was: 'Today is cruise calls algorithm.' }] });
    expect(transcriptLines(after.item.raw_text).map((line) => line.text)).toEqual(['Welcome to the lecture.', gapLine(75), 'Today is Kruskal’s algorithm.']);
    // The mark is for the summary line and the article: a rewrite never writes the transcript, so a corrected line needs none.
    expect(after.item.text_edited).toBe(false);
  });

  it('is the same save when the edit changes nothing', () => {
    const before = detail();
    expect(withEdits(before, { dek: { text: 'Two broths.', was: 'Two broths.' } })).toBe(before);
  });

  it('is the same save when the edit was typed over words that are no longer there', () => {
    const before = detail();
    expect(withEdits(before, { blocks: [{ index: 0, text: 'A quokka.', was: 'Another paragraph altogether.' }] })).toBe(before);
  });
});

describe('when one of Done’s two writes fails', () => {
  const before = detail();
  const edits = { blocks: [{ index: 0, text: 'A quokka.', was: 'One mild broth and one spicy.' }] };
  const renamed = (save: SaveDetail): SaveDetail => ({ ...save, item: { ...save.item, title: 'Hot pot Sunday', title_edited: true } });

  it('a headline that was refused goes back, and the words that were stored stay', () => {
    const now = renamed(withEdits(before, edits));
    const back = headlineBack(now, before);
    expect(back.item).toMatchObject({ title: 'Hot pot Saturday', title_edited: false, text_edited: true });
    expect(back.item.article?.blocks[0]).toEqual({ type: 'p', text: 'A quokka.' });
  });

  it('words that were refused go back, and the headline that was stored stays', () => {
    const now = renamed(withEdits(before, edits));
    const back = wordsBack(now, before);
    expect(back.item).toMatchObject({ title: 'Hot pot Sunday', title_edited: true, text_edited: false, dek: 'Two broths.' });
    expect(back.item.article?.blocks).toEqual(BLOCKS);
    expect(back.item.raw_text).toBe(before.item.raw_text);
  });

  it('leaves alone whatever else changed in the meantime', () => {
    const now = { ...renamed(withEdits(before, edits)), item: { ...renamed(withEdits(before, edits)).item, context_note: 'Ana is vegetarian' } };
    expect(wordsBack(now, before).item.context_note).toBe('Ana is vegetarian');
    expect(headlineBack(now, before).item.context_note).toBe('Ana is vegetarian');
  });
});

describe('what else can be started on the save', () => {
  it('nothing that has the save written again while its words are being edited', () => {
    expect(canStartRewrite(detail(), { on: true })).toBe(false);
    expect(canStartRewrite(detail(), { on: false })).toBe(true);
  });

  it('nor while it is already being written again', () => {
    const busy = { ...detail(), item: { ...detail().item, rewriting: true } };
    expect(canStartRewrite(busy, { on: false })).toBe(false);
  });
});

describe('a context note sent to the server (one path for the save page, the "…" sheet and the review card)', () => {
  it('is kept when a rewrite was started or the note was stored for a save still being read', () => {
    expect(contextOutcome({ ok: true, data: { status: 'rewriting' } })).toBe('rewriting');
    expect(contextOutcome({ ok: true, data: { status: 'saved' } })).toBe('saved');
    expect([contextKept('rewriting'), contextKept('saved')]).toEqual([true, true]);
    expect([contextToast('rewriting'), contextToast('saved')]).toEqual([null, null]);
  });

  it('is not kept when the save was already being written again, and the person is told that, not that it was saved', () => {
    const outcome = contextOutcome({ ok: false, status: 409, code: 'busy' });
    expect(outcome).toBe('busy');
    expect(contextKept(outcome)).toBe(false);
    // Split in two: the toast's first line is one line long, so the whole sentence lost its second half.
    expect(contextToast(outcome)).toEqual({ text: 'Scribe is writing this save again.', sub: 'Add your context when it’s done.', subReads: true });
  });

  it('is not kept when the server could not be reached or refused it', () => {
    for (const sent of [{ ok: false as const, status: null }, { ok: false as const, status: 503 }, { ok: false as const, status: 404 }, { ok: false as const, status: 401 }]) {
      expect(contextOutcome(sent)).toBe('failed');
    }
    expect(contextKept('failed')).toBe(false);
    expect(contextToast('failed')).toEqual({ text: 'Couldn’t save your context. Try again.' });
  });
});
