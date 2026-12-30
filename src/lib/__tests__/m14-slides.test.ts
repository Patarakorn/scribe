// M14 on the phone, part 3: a lecture with its slides. The recording gets a Slides tab, each
// slide says what was said while it was up, and the transcript marks where each slide came up.
import { describe, expect, it } from 'vitest';

import { barTabs, menuEntries } from '@/lib/save-bar-logic';
import { availableViews, lectureSlidesOf, openView, type SaveDetail } from '@/lib/save-logic';
import { saidBySlide, slideRowLabel, transcriptRows } from '@/lib/transcript-logic';

const RAW = ['Transcript:', '[0:00] Welcome back. Today is about tables.', '[0:40] Every cell holds the best answer.', '[1:35] The order matters here.', '[2:30] The cost is the number of cells.'].join('\n');
const lines = [
  { t: 0, text: 'Welcome back. Today is about tables.' },
  { t: 40, text: 'Every cell holds the best answer.' },
  { t: 95, text: 'The order matters here.' },
  { t: 150, text: 'The cost is the number of cells.' },
];
const spans = [{ n: 1, t: 0 }, { n: 2, t: 40 }, { n: 4, t: 150 }];
const view = (slides?: unknown) => ({ summary: ['A lecture.'], key_points: [], chapters: [{ t_start: 0, title: 'Opening', summary: null }], ...(slides ? { slides } : {}) });
const detail = (over: Partial<SaveDetail['item']> = {}): SaveDetail =>
  ({
    item: { id: 'lecture', type: 'recording', status: 'ready', title: 'Lecture 14', title_edited: false, text_edited: false, dek: null, view: 'transcript', view_data: view({ item_id: 'deck', key: 'k', spans }), article: { blocks: [] }, context_note: null, rewriting: false, raw_text: RAW, ...over },
    actionables: [],
    reminders: [],
    places: [],
    segments: [],
    notes: [],
  }) as unknown as SaveDetail;

describe('a lecture with slides', () => {
  it('has a Slides tab after its transcript, and still opens on the transcript', () => {
    expect(availableViews(detail())).toEqual(['transcript', 'deck', 'article']);
    expect(openView(detail())).toBe('transcript');
    expect(barTabs(availableViews(detail()), 'transcript').tabs.map((tab) => tab.label)).toEqual(['Transcript', 'Slides', 'Article']);
    expect(lectureSlidesOf(detail())).toEqual({ item_id: 'deck', key: 'k', spans });
  });

  it('has the tab even when no slide could be placed: the slides are still its slides', () => {
    const none = detail({ view_data: view({ item_id: 'deck', key: '', spans: [] }) });
    expect(availableViews(none)).toContain('deck');
    expect(lectureSlidesOf(none)?.spans).toEqual([]);
  });

  it('has none without slides, and a video with a transcript never has one', () => {
    expect(availableViews(detail({ view_data: view() }))).toEqual(['transcript', 'article']);
    expect(lectureSlidesOf(detail({ view_data: view() }))).toBeNull();
    expect(lectureSlidesOf(detail({ type: 'video' }))).toBeNull();
    expect(lectureSlidesOf(detail({ view_data: null }))).toBeNull();
  });

  it('does not offer to open on its slides: a recording always opens on its transcript', () => {
    const offered = (shown: 'deck' | 'article') => menuEntries(detail(), shown).map((entry) => entry.id);
    expect(offered('deck')).not.toContain('default');
    expect(offered('article')).toContain('default');
    // Nothing on a slide is a field, so there is no Edit there either.
    expect(offered('deck')).not.toContain('edit');
  });
});

describe('what was said, by slide', () => {
  it('is kept for the slides that came up, and missing for the others', () => {
    const said = saidBySlide(spans, lines);
    expect([...said.keys()]).toEqual([1, 2, 4]);
    expect(said.get(1)).toEqual({ t: 0, text: 'Welcome back. Today is about tables.', more: false });
    expect(said.get(2)).toEqual({ t: 40, text: 'Every cell holds the best answer. The order matters here.', more: false });
    expect(said.get(3)).toBeUndefined();
  });

  it('is empty when no slide was placed', () => {
    expect(saidBySlide([], lines).size).toBe(0);
  });
});

describe('the transcript of a lecture with slides', () => {
  it('marks where each slide came up, before the line it came up at', () => {
    const rows = transcriptRows(lines, [], [], spans);
    expect(rows.map((row) => row.kind)).toEqual(['slide', 'said', 'slide', 'said', 'said', 'slide', 'said']);
    expect(rows.filter((row) => row.kind === 'slide').map((row) => [row.key, row.text, row.t, row.slide])).toEqual([
      ['slide-1', 'Slide 1', 0, 1],
      ['slide-2', 'Slide 2', 40, 2],
      ['slide-4', 'Slide 4', 150, 4],
    ]);
    // The spoken lines keep their places for search and the player.
    expect(rows.filter((row) => row.kind === 'said').map((row) => row.line)).toEqual([0, 1, 2, 3]);
    expect(rows.filter((row) => row.kind === 'slide').every((row) => row.line === -1)).toBe(true);
  });

  it('puts two slides that came up at the same line in slide order', () => {
    const rows = transcriptRows(lines, [], [], [{ n: 2, t: 40 }, { n: 3, t: 40 }]);
    expect(rows.map((row) => row.key)).toEqual(['line-0', 'slide-2', 'slide-3', 'line-1', 'line-2', 'line-3']);
  });

  it('keeps a typed note and an attachment of that moment after the line, as before', () => {
    const rows = transcriptRows(lines, [{ id: 'n1', t_seconds: 45, text: 'Ask about this.' }], [{ item_id: 'deck', label: 'PDF: Lecture 14 slides', t: 4, path: null, bucket: null, note: null }], spans);
    expect(rows.map((row) => row.key)).toEqual(['slide-1', 'line-0', 'attached-deck', 'slide-2', 'line-1', 'note-n1', 'line-2', 'slide-4', 'line-3']);
  });

  it('has no marks without slides, or with nothing said', () => {
    expect(transcriptRows(lines, [], []).some((row) => row.kind === 'slide')).toBe(false);
    expect(transcriptRows([], [], [], spans)).toEqual([]);
  });

  it('names a mark by its number', () => {
    expect(slideRowLabel(7)).toBe('Slide 7');
  });
});
