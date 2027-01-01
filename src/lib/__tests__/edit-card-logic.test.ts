// M18: the Edited card Ask shows after it changed a save. Whether it reads "Undone", and what the
// person is told when Undo does not go through.
import { describe, expect, it } from 'vitest';

import { editCardUndone, undoOffered, undoOutcome, undoToast } from '@/lib/edit-card-logic';

const card = { kind: 'edit' as const, item_id: 'i', revision_id: 'r', title: 'Hot pot broth', summary: 'Shortened the summary', undone: false };

describe('the Edited card', () => {
  it('reads "Undone" once the revision says so, also after the conversation is opened again', () => {
    expect(editCardUndone(card, undefined)).toBe(false);
    expect(editCardUndone(card, { undone_at: null })).toBe(false);
    expect(editCardUndone(card, { undone_at: '2026-12-24T15:00:00Z' })).toBe(true);
    expect(editCardUndone({ ...card, undone: true }, undefined)).toBe(true);
  });

  it('keeps the card as it was when the revision cannot be read', () => {
    expect(editCardUndone(card, null)).toBe(false);
  });
});

describe('Undo', () => {
  it('is undone when the server put the words back, or had already', () => {
    expect(undoOutcome({ ok: true, data: { id: 'i', status: 'undone' } })).toBe('undone');
  });

  it('is refused when the save changed since, or is being written again', () => {
    expect(undoOutcome({ ok: false, status: 409, code: 'changed' })).toBe('changed');
    expect(undoOutcome({ ok: false, status: 409, code: 'busy' })).toBe('busy');
    expect(undoOutcome({ ok: false, status: 404, code: 'not found' })).toBe('gone');
    expect(undoOutcome({ ok: false, status: null })).toBe('failed');
    expect(undoOutcome({ ok: false, status: 503, code: 'try again' })).toBe('failed');
  });

  it('tells the person why, in one line, and nothing when it worked', () => {
    expect(undoToast('undone')).toBeNull();
    expect(undoToast('changed')).toEqual({ text: 'This save changed since. Undo is off.' });
    expect(undoToast('busy')).toEqual({ text: 'Scribe is writing this save again.', sub: 'Try Undo when it’s done.' });
    expect(undoToast('gone')).toEqual({ text: 'This save is gone.' });
    expect(undoToast('failed')).toEqual({ text: 'Couldn’t undo. Try again.' });
  });

  it('is offered while the change stands, and no longer once it was undone or the save changed since', () => {
    expect(undoOffered(false, null)).toBe(true);
    expect(undoOffered(false, 'busy')).toBe(true);
    expect(undoOffered(false, 'failed')).toBe(true);
    expect(undoOffered(true, null)).toBe(false);
    expect(undoOffered(false, 'changed')).toBe(false);
    expect(undoOffered(false, 'gone')).toBe(false);
  });
});
