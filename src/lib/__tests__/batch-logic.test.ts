import { describe, expect, it } from 'vitest';

import { BATCH_DISMISS_MS, BATCH_RECOLLAPSE_MS, batchChips, batchDismissAfter, batchNoun, batchStack, batchSubtitle, batchTitle, removedMessage } from '@/lib/batch-logic';

const AREAS = [
  { id: 'school', name: 'School', emoji: '🎓' },
  { id: 'fun', name: 'Fun', emoji: '🎈' },
];

describe('the batch card title', () => {
  it('counts screenshots', () => {
    expect(batchNoun(['screenshot', 'screenshot'])).toBe('screenshots');
    expect(batchTitle(6, 'screenshots', false)).toBe('Saved 6 screenshots');
  });

  it('a batch with any photo in it is photos', () => {
    expect(batchNoun(['screenshot', 'photo', 'screenshot'])).toBe('photos');
    expect(batchTitle(3, 'photos', false)).toBe('Saved 3 photos');
  });

  it('PDFs picked together are files, as the sheet called them (M13)', () => {
    expect(batchNoun(['document', 'document'])).toBe('files');
    expect(batchNoun(['photo', 'document'])).toBe('files');
    expect(batchTitle(2, 'files', false)).toBe('Saved 2 files');
    expect(removedMessage(2, 'files')).toBe('Removed 2 files');
  });

  it('offline it says where they are', () => {
    expect(batchTitle(6, 'screenshots', true)).toBe('Saved on this iPhone: 6 screenshots');
  });

  it('Undo says what went', () => {
    expect(removedMessage(6, 'screenshots')).toBe('Removed 6 screenshots');
    expect(removedMessage(2, 'photos')).toBe('Removed 2 photos');
  });
});

describe('the line under it', () => {
  it('counts saves per Area, biggest first', () => {
    const rows = [['fun'], ['school'], ['fun'], ['fun'], ['school'], ['fun']];
    expect(batchSubtitle(rows, AREAS, false)).toBe('4 in Fun, 2 in School');
  });

  it('keeps the order they were first seen in when counts tie', () => {
    expect(batchSubtitle([['school'], ['fun']], AREAS, false)).toBe('1 in School, 1 in Fun');
  });

  it('leaves out saves that have no Area yet, and Areas that are gone', () => {
    expect(batchSubtitle([['fun'], [], ['deleted']], AREAS, false)).toBe('1 in Fun');
    expect(batchSubtitle([[], []], AREAS, false)).toBe('');
  });

  it('a save in two Areas is counted under the first', () => {
    expect(batchSubtitle([['fun', 'school']], AREAS, false)).toBe('1 in Fun');
  });

  it('offline it says they will be sent', () => {
    expect(batchSubtitle([[], []], AREAS, true)).toBe('Will send when you’re back online');
  });
});

describe('the little stack of pictures', () => {
  it('shows the first three, overlapping', () => {
    expect(batchStack(['a', 'b', 'c', 'd'])).toEqual([
      { uri: 'a', offset: 0 },
      { uri: 'b', offset: -16 },
      { uri: 'c', offset: -16 },
    ]);
    expect(batchStack(['a'])).toEqual([{ uri: 'a', offset: 0 }]);
  });
});

describe('moving one save from the open card', () => {
  it('lists its Area first and lit, then the others', () => {
    expect(batchChips(['fun'], AREAS)).toEqual([
      { areaId: 'fun', label: '🎈 Fun', on: true },
      { areaId: 'school', label: '🎓 School', on: false },
    ]);
  });

  it('nothing is lit before the save has an Area', () => {
    expect(batchChips([], AREAS).map((chip) => chip.on)).toEqual([false, false]);
  });
});

describe('when the card leaves', () => {
  it('ten seconds while closed, six after being closed again, never while open or held', () => {
    expect(BATCH_DISMISS_MS).toBe(10_000);
    expect(BATCH_RECOLLAPSE_MS).toBe(6000);
    expect(batchDismissAfter({ open: false, reopened: false, held: false })).toBe(10_000);
    expect(batchDismissAfter({ open: false, reopened: true, held: false })).toBe(6000);
    expect(batchDismissAfter({ open: true, reopened: true, held: false })).toBeNull();
    expect(batchDismissAfter({ open: false, reopened: false, held: true })).toBeNull();
    // Closing it again is a fresh decision, so the shorter timer runs even after a touch.
    expect(batchDismissAfter({ open: false, reopened: true, held: true })).toBe(6000);
  });
});
