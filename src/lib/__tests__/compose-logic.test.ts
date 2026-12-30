// The compose sheet (M13): what it holds once something was picked, and what Save sends for each
// combination of one photo or several, a shared context, a note under each photo, and a PDF.
import { MAX_CONTEXT_NOTE_CHARS } from '@scribe/shared/capture';
import { describe, expect, it } from 'vitest';

import { PICK_LIMIT, composeCopy, composePlan, composeWritten, pickedFiles, saveGate, startCompose, togetherLabel, withContext, withNote, without } from '@/lib/compose-logic';

const photo = (n: number) => ({ uri: `file:///photo-${n}.jpg`, type: 'photo' as const });
const shot = (n: number) => ({ uri: `file:///shot-${n}.png`, mimeType: 'image/png' });
const pdf = { uri: 'file:///slides.pdf', type: 'document' as const, fileName: 'Slides.pdf' };

describe('what the sheet holds', () => {
  it('one attachment per thing picked, in the order picked, each with an empty note', () => {
    const state = startCompose([shot(1), photo(2), pdf]);
    expect(state.context).toBe('');
    expect(state.attachments).toEqual([
      { key: 'p1', uri: 'file:///shot-1.png', type: 'screenshot', name: null, note: '' },
      { key: 'p2', uri: 'file:///photo-2.jpg', type: 'photo', name: null, note: '' },
      { key: 'p3', uri: 'file:///slides.pdf', type: 'document', name: 'Slides.pdf', note: '' },
    ]);
  });

  it('opens with a context already written, when it is opened from outside', () => {
    expect(startCompose([shot(1)], { context: 'From a shortcut' }).context).toBe('From a shortcut');
  });

  it('keeps what is typed, up to the length of a context note', () => {
    let state = startCompose([photo(1), photo(2)]);
    state = withContext(state, 'For the trip');
    state = withNote(state, 'p2', 'The gate');
    expect(state.context).toBe('For the trip');
    expect(state.attachments.map((entry) => entry.note)).toEqual(['', 'The gate']);
    expect(withContext(state, 'x'.repeat(MAX_CONTEXT_NOTE_CHARS + 10)).context.length).toBe(MAX_CONTEXT_NOTE_CHARS);
    expect(withNote(state, 'p1', 'x'.repeat(MAX_CONTEXT_NOTE_CHARS + 10)).attachments[0].note.length).toBe(MAX_CONTEXT_NOTE_CHARS);
    // A key that is not there changes nothing.
    expect(withNote(state, 'p9', 'Lost')).toEqual(state);
  });

  it('a photo can be taken out, and the rest keep their keys and notes', () => {
    let state = withNote(startCompose([photo(1), photo(2), photo(3)]), 'p3', 'Third');
    state = without(state, 'p2');
    expect(state.attachments.map((entry) => [entry.key, entry.note])).toEqual([
      ['p1', ''],
      ['p3', 'Third'],
    ]);
  });
});

describe('what Save sends', () => {
  it('one photo with no context: the save alone', () => {
    expect(composePlan(startCompose([photo(1)]))).toEqual({ mode: 'single', context: null, saves: [{ key: 'p1', note: null }] });
  });

  it('one photo with context: the context is its note', () => {
    expect(composePlan(withContext(startCompose([photo(1)]), '  friction log for my app Scribe  '))).toEqual({ mode: 'single', context: null, saves: [{ key: 'p1', note: 'friction log for my app Scribe' }] });
  });

  it('a PDF is one save, with its context as its note', () => {
    expect(composePlan(withContext(startCompose([pdf]), 'For the final'))).toEqual({ mode: 'single', context: null, saves: [{ key: 'p1', note: 'For the final' }] });
  });

  it('several PDFs with a shared context stay one save each, and the context is each one’s note', () => {
    const second = { uri: 'file:///reading.pdf', type: 'document' as const, fileName: 'Reading.pdf' };
    const state = withNote(withContext(startCompose([pdf, second]), 'For the final'), 'p2', 'Chapter 3 only');
    expect(composePlan(state)).toEqual({
      mode: 'separate',
      context: null,
      saves: [
        { key: 'p1', note: 'For the final' },
        { key: 'p2', note: 'For the final\nChapter 3 only' },
      ],
    });
  });

  it('a PDF among the photos: nothing is made into one, and each takes the shared context as its note', () => {
    const state = withContext(startCompose([photo(1), photo(2), pdf]), 'For the final');
    expect(composePlan(state)).toEqual({
      mode: 'separate',
      context: null,
      saves: [
        { key: 'p1', note: 'For the final' },
        { key: 'p2', note: 'For the final' },
        { key: 'p3', note: 'For the final' },
      ],
    });
    // Once the PDF is taken out, the photos are one save again.
    expect(composePlan(without(state, 'p3')).mode).toBe('together');
  });

  it('several photos with no shared context: one save each, as before', () => {
    expect(composePlan(startCompose([photo(1), photo(2), photo(3)]))).toEqual({
      mode: 'separate',
      context: null,
      saves: [
        { key: 'p1', note: null },
        { key: 'p2', note: null },
        { key: 'p3', note: null },
      ],
    });
  });

  it('several photos with notes of their own and no shared context: still one save each, each with its note', () => {
    const state = withNote(startCompose([photo(1), photo(2)]), 'p2', ' The gate ');
    expect(composePlan(state)).toEqual({
      mode: 'separate',
      context: null,
      saves: [
        { key: 'p1', note: null },
        { key: 'p2', note: 'The gate' },
      ],
    });
  });

  it('several photos with a shared context: one save, each photo keeping its own note', () => {
    let state = withContext(startCompose([shot(1), shot(2)]), 'friction log for my app Scribe');
    state = withNote(state, 'p1', 'The composer should wrap');
    expect(composePlan(state)).toEqual({
      mode: 'together',
      context: 'friction log for my app Scribe',
      saves: [
        { key: 'p1', note: 'The composer should wrap' },
        { key: 'p2', note: null },
      ],
    });
  });

  it('a context of spaces is no context', () => {
    expect(composePlan(withContext(startCompose([photo(1), photo(2)]), '   ')).mode).toBe('separate');
  });

  it('all but one photo taken out: it is one save again', () => {
    const state = without(withContext(startCompose([photo(1), photo(2)]), 'Shared'), 'p1');
    expect(composePlan(state)).toEqual({ mode: 'single', context: null, saves: [{ key: 'p2', note: 'Shared' }] });
  });

  it('the one photo left keeps the note written under it', () => {
    const noted = withNote(startCompose([photo(1), photo(2)]), 'p2', 'The gate');
    expect(composePlan(without(noted, 'p1')).saves).toEqual([{ key: 'p2', note: 'The gate' }]);
    expect(composePlan(without(withContext(noted, 'For the trip'), 'p1')).saves).toEqual([{ key: 'p2', note: 'For the trip\nThe gate' }]);
  });
});

describe('what the sheet says', () => {
  it('one thing: a context field and Save, with no notes under it', () => {
    expect(composeCopy(startCompose([photo(1)]))).toEqual({ title: 'Add context', placeholder: 'What is this, or what is it for?', hint: 'Optional. It helps Scribe file this and write it up.', save: 'Save', notes: false });
    expect(composeCopy(startCompose([pdf])).title).toBe('Add context');
  });

  it('several photos: says what a shared context does, and what Save will do', () => {
    const empty = startCompose([photo(1), photo(2), photo(3)]);
    expect(composeCopy(empty)).toEqual({
      title: '3 photos',
      placeholder: 'What are these, or what are they for?',
      hint: 'With context, these are saved as one. Without it, each photo is its own save.',
      save: 'Save 3 photos',
      notes: true,
    });
    expect(composeCopy(withContext(empty, 'For the trip'))).toMatchObject({ hint: 'These 3 photos will be saved as one.', save: 'Save as one' });
  });

  it('several files: says that each is its own save, with or without context', () => {
    const second = { uri: 'file:///reading.pdf', type: 'document' as const, fileName: 'Reading.pdf' };
    const empty = startCompose([pdf, second]);
    expect(composeCopy(empty)).toMatchObject({ title: '2 files', hint: 'Each file is its own save. What you write here goes with every one.', save: 'Save 2 files', notes: true });
    expect(composeCopy(withContext(empty, 'For the final'))).toMatchObject({ hint: 'Each file is its own save. What you write here goes with every one.', save: 'Save 2 files' });
    expect(composeCopy(withContext(startCompose([photo(1), pdf]), 'For the final'))).toMatchObject({ title: '2 files', save: 'Save 2 files' });
  });

  it('counts screenshots and mixed picks by what they are', () => {
    expect(composeCopy(startCompose([shot(1), shot(2)])).title).toBe('2 screenshots');
    expect(composeCopy(startCompose([shot(1), photo(2)])).title).toBe('2 photos');
    expect(composeCopy(startCompose([shot(1), pdf])).title).toBe('2 files');
  });
});

describe('what the card calls photos saved as one', () => {
  it('counts them and names their kind', () => {
    expect(togetherLabel(startCompose([photo(1), photo(2), photo(3)]))).toBe('3 photos as one');
    expect(togetherLabel(startCompose([shot(1), shot(2)]))).toBe('2 screenshots as one');
    expect(togetherLabel(startCompose([shot(1), photo(2)]))).toBe('2 photos as one');
  });
});

describe('what keeps the sheet from being thrown away or sent twice', () => {
  it('counts as written once the context or any note has words in it', () => {
    const empty = startCompose([photo(1), photo(2)]);
    expect(composeWritten(empty)).toBe(false);
    expect(composeWritten(withContext(empty, '   '))).toBe(false);
    expect(composeWritten(withContext(empty, 'For the trip'))).toBe(true);
    expect(composeWritten(withNote(empty, 'p2', 'The map'))).toBe(true);
    // Opened from outside with words already in it.
    expect(composeWritten(startCompose([photo(1)], { context: 'From the share sheet' }))).toBe(true);
  });

  it('takes Save once for each time the sheet opens', () => {
    const first = saveGate();
    expect(first('opening-1')).toBe(true);
    expect(first('opening-1')).toBe(false);
    expect(first('opening-1')).toBe(false);
    // The sheet opened again on something new.
    expect(first('opening-2')).toBe(true);
    expect(first('opening-2')).toBe(false);
  });

  it('takes every PDF picked in Files, up to the limit, each as a file (M13 V4: "Save 2 files")', () => {
    const picked = [
      { uri: 'file:///a.pdf', name: 'Lecture 14.pdf' },
      { uri: 'file:///b.pdf', name: 'Reading pack.pdf' },
    ];
    expect(pickedFiles(picked)).toEqual([
      { uri: 'file:///a.pdf', fileName: 'Lecture 14.pdf', type: 'document' },
      { uri: 'file:///b.pdf', fileName: 'Reading pack.pdf', type: 'document' },
    ]);
    expect(composeCopy(startCompose(pickedFiles(picked))).save).toBe('Save 2 files');
    const many = Array.from({ length: PICK_LIMIT + 3 }, (_, n) => ({ uri: `file:///${n}.pdf`, name: `${n}.pdf` }));
    expect(pickedFiles(many)).toHaveLength(PICK_LIMIT);
    expect(pickedFiles([])).toEqual([]);
  });
});
