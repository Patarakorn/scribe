// M12 edit mode: which words of an opened save become fields, what Done sends, and how the save
// on the phone looks at once.
import { describe, expect, it } from 'vitest';

import { canEdit, draftEdits, draftKey, editableParts, withEdits } from '@/lib/edit-logic';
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

  it('no summary line where the save has none', () => {
    expect(editableParts(detail({ dek: null }), 'article').map((part) => part.key)).toEqual(['block-0', 'block-1', 'block-3']);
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

describe('what Done sends', () => {
  it('is only the parts whose words changed', () => {
    const drafts = { dek: 'Two broths, one mild.', 'block-0': 'One mild broth and one spicy.', 'block-3': 'Simmer for two hours.' };
    expect(draftEdits(detail(), 'article', drafts)).toEqual({ dek: 'Two broths, one mild.', blocks: [{ index: 3, text: 'Simmer for two hours.' }] });
  });

  it('is nothing when nothing changed, whatever the spaces', () => {
    expect(draftEdits(detail(), 'article', {})).toBeNull();
    expect(draftEdits(detail(), 'article', { dek: ' Two  broths. ', 'block-1': 'What to buy' })).toBeNull();
  });

  it('carries an emptied paragraph, which Done removes', () => {
    expect(draftEdits(detail(), 'article', { 'block-1': '' })).toEqual({ blocks: [{ index: 1, text: '' }] });
  });

  it('is the changed lines of a transcript, and never a draft for something that is not a field', () => {
    const drafts = { 'line-2': 'Today is Kruskal’s algorithm.', 'line-1': 'Not a gap', 'block-0': 'Not on this view', 'line-0': '' };
    expect(draftEdits(video(), 'transcript', drafts)).toEqual({ lines: [{ index: 2, text: 'Today is Kruskal’s algorithm.' }] });
  });
});

describe('the save on the phone after Done', () => {
  it('holds the new words and is marked as edited', () => {
    const after = withEdits(detail(), { dek: 'Two broths, one mild.', blocks: [{ index: 0, text: 'A quokka.' }] });
    expect(after.item).toMatchObject({ dek: 'Two broths, one mild.', text_edited: true });
    expect(after.item.article?.blocks[0]).toEqual({ type: 'p', text: 'A quokka.' });
    expect(after.item.article?.blocks.slice(1)).toEqual(BLOCKS.slice(1));
  });

  it('holds the new line where the transcript is read from', () => {
    const after = withEdits(video(), { lines: [{ index: 2, text: 'Today is Kruskal’s algorithm.' }] });
    expect(transcriptLines(after.item.raw_text).map((line) => line.text)).toEqual(['Welcome to the lecture.', gapLine(75), 'Today is Kruskal’s algorithm.']);
    // The mark is for the summary line and the article: a rewrite never writes the transcript, so a corrected line needs none.
    expect(after.item.text_edited).toBe(false);
  });

  it('is the same save when the edit changes nothing', () => {
    const before = detail();
    expect(withEdits(before, { dek: 'Two broths.' })).toBe(before);
  });
});
