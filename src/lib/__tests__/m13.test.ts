// M13 on the phone: the note travels with the capture, photos saved together are combined once
// the server has them all, a save the person moved tells the server, and "What goes here".
import { CaptureRequest } from '@scribe/shared/capture';
import { describe, expect, it } from 'vitest';

import { summaryPatch } from '@/lib/area-summary-logic';
import { buildCreate, noteAfterCreate } from '@/lib/capture-logic';
import { movedRequest } from '@/lib/moved-logic';
import { newEntry } from '@/lib/outbox-logic';
import { addReminder, applyCapture, asksContext, reviewSubtitle, startReview, suggestionGone, suggestionMoved } from '@/lib/review-logic';
import { apartRequest, combineOutcome, combineRequest, groupOf, parseTogether, refusedMessage, refuseGroup, togetherDue, type Together } from '@/lib/together-logic';

const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66af${String(n).padStart(2, '0')}`;
const AT = '2026-12-29T15:00:00.000Z';
const file = { uri: 'file:///a.jpg', name: 'Screenshot.jpg', mime: 'image/jpeg' as const, bytes: 1000, width: 900, height: 1948 };
const shot = (over: Record<string, unknown> = {}) => ({ id: id(1), type: 'screenshot' as const, capturedAt: AT, timezone: 'America/New_York', file, ...over });

describe('the note travels with the capture', () => {
  it('a file’s note is sent as the create’s text, as a link’s is', () => {
    const request = buildCreate(shot({ note: 'friction log for my app Scribe' }), 'QUJDRA==');
    expect(request.text).toBe('friction log for my app Scribe');
    expect(CaptureRequest.safeParse(request).success).toBe(true);
    const link = buildCreate({ id: id(2), type: 'article', capturedAt: AT, timezone: 'UTC', url: 'https://example.com/a', note: 'For the reading group' }, null);
    expect(link.text).toBe('For the reading group');
    // No note, no text. A typed note's own words are never replaced by one.
    expect('text' in buildCreate(shot(), null)).toBe(false);
    expect(buildCreate({ id: id(3), type: 'note', capturedAt: AT, timezone: 'UTC', text: 'My words', note: 'ignored' }, null).text).toBe('My words');
  });

  it('a shared context is sent with each photo of the batch', () => {
    const request = buildCreate(shot({ batchId: id(9), context: 'friction log for my app Scribe', note: 'The composer' }), null);
    expect(request).toMatchObject({ batch_id: id(9), context: 'friction log for my app Scribe', text: 'The composer' });
    expect(CaptureRequest.safeParse(request).success).toBe(true);
    expect('context' in buildCreate(shot({ batchId: id(9) }), null)).toBe(false);
  });

  it('after the create, only a note the create did not carry is saved on its own', () => {
    const sent = { ...newEntry(shot({ note: 'Sent with it' }), true) };
    expect(noteAfterCreate(sent, undefined)).toBeNull();
    // Typed while the create was on its way.
    expect(noteAfterCreate(sent, 'Typed later')).toBe('Typed later');
    expect(noteAfterCreate(newEntry(shot(), true), undefined)).toBeNull();
  });

  it('a save the server already had took nothing from this create: the note that came with it is saved on its own', () => {
    // The share card made the save and was pulled away before its note was kept; the app now sends the same link.
    const shared = newEntry({ id: id(4), type: 'article', capturedAt: AT, timezone: 'UTC', url: 'https://example.com/a', note: 'For the trip' }, true);
    expect(buildCreate(shared, null).text).toBe('For the trip');
    expect(noteAfterCreate(shared, undefined)).toBeNull();
    expect(noteAfterCreate(shared, undefined, true)).toBe('For the trip');
    // One typed on the card since then is the newer one.
    expect(noteAfterCreate(shared, 'For the trip in May', true)).toBe('For the trip in May');
    expect(noteAfterCreate(shared, 'For the trip', true)).toBe('For the trip');
    // The same for a photo sent twice, and nothing to save when there was no note.
    expect(noteAfterCreate(newEntry(shot({ note: 'Sent with it' }), true), undefined, true)).toBe('Sent with it');
    expect(noteAfterCreate(newEntry(shot(), true), undefined, true)).toBeNull();
  });

  it('the card asks for context only where the compose sheet did not: for a link', () => {
    for (const type of ['reel', 'video', 'article'] as const) expect(asksContext(type)).toBe(true);
    for (const type of ['screenshot', 'photo', 'document', 'note', 'chat', 'recording'] as const) expect(asksContext(type)).toBe(false);
  });
});

describe('photos saved together', () => {
  const group: Together = { guideId: id(9), itemIds: [id(1), id(2)], context: 'friction log for my app Scribe', capturedAt: AT };

  it('are combined once every one of them is uploaded and the server has been told', () => {
    const sent = { created: true, uploaded: true, confirmed: true };
    // Created is not enough: the server has the row but not the picture yet.
    expect(togetherDue(group, [{ id: id(1), ...sent, confirmed: false }, { id: id(2), ...sent }])).toBe(false);
    expect(togetherDue(group, [{ id: id(1), ...sent, uploaded: false, confirmed: false }, { id: id(2), ...sent }])).toBe(false);
    expect(togetherDue(group, [{ id: id(1), created: false, uploaded: false, confirmed: false }, { id: id(2), ...sent }])).toBe(false);
    expect(togetherDue(group, [{ id: id(1), ...sent }, { id: id(2), ...sent }])).toBe(true);
    // One that has left the outbox was sent in full, or refused: either way there is nothing left to wait for.
    expect(togetherDue(group, [{ id: id(2), ...sent }])).toBe(true);
    expect(togetherDue(group, [{ id: id(2), ...sent, confirmed: false }])).toBe(false);
    expect(togetherDue(group, [])).toBe(true);
    // Captures of other saves do not hold it up.
    expect(togetherDue(group, [{ id: id(5), created: false, uploaded: false, confirmed: false }])).toBe(true);
  });

  it('a group the server will not combine is kept until its photos are saves of their own again', () => {
    const other: Together = { ...group, guideId: id(8), itemIds: [id(6), id(7)] };
    const groups = refuseGroup([group, other], id(9));
    expect(groups).toEqual([{ ...group, refused: true }, other]);
    // What is sent for it from then on: the photos and the context, to be given back to each of them.
    const request = apartRequest(groups[0]);
    expect(request).toEqual({ action: 'apart', item_ids: [id(1), id(2)], note: 'friction log for my app Scribe' });
    expect(CaptureRequest.safeParse(request).success).toBe(true);
    // It survives the app being closed before the answer came.
    expect(parseTogether(JSON.stringify(groups))).toEqual(groups);
    expect(parseTogether(JSON.stringify([{ ...group, refused: 'yes' }]))).toEqual([]);
  });

  it('the person is told, and told what became of the photos', () => {
    expect(refusedMessage(2)).toEqual({ text: 'Couldn’t save those as one', sub: 'Each photo is its own save, with your context' });
    expect(refusedMessage(1)).toEqual({ text: 'Couldn’t save those as one', sub: 'The photo that arrived is its own save, with your context' });
    expect(refusedMessage(0)).toEqual({ text: 'Couldn’t save those as one' });
  });

  it('the request names the guide, its photos and the shared context', () => {
    const request = combineRequest(group);
    expect(request).toEqual({ action: 'combine', id: id(9), item_ids: [id(1), id(2)], note: 'friction log for my app Scribe' });
    expect(CaptureRequest.safeParse(request).success).toBe(true);
  });

  it('the answer decides whether the phone asks again', () => {
    expect(combineOutcome({ ok: true })).toBe('done');
    // No connection, a session being renewed, a busy server: the group is kept and asked for again.
    for (const status of [null, 401, 408, 429, 500, 503]) expect(combineOutcome({ ok: false, status })).toBe('keep');
    // None of the photos arrived, or the server refused: asking again would get the same answer.
    for (const status of [400, 404, 409, 422]) expect(combineOutcome({ ok: false, status })).toBe('drop');
  });

  it('a group is found by the save it becomes and by any of its photos', () => {
    expect(groupOf([group], id(9))).toBe(group);
    expect(groupOf([group], id(2))).toBe(group);
    expect(groupOf([group], id(5))).toBeNull();
    expect(groupOf([], id(9))).toBeNull();
  });

  it('the card that follows says how many photos became one save', () => {
    const card = startReview({ itemId: id(9), type: 'screenshot', thumbUri: 'file:///a.jpg', online: true, label: '2 screenshots as one' });
    expect(reviewSubtitle(card)).toBe('2 screenshots as one · just now');
    expect(reviewSubtitle({ ...card, phase: 'offline' })).toBe('Will send when you’re back online');
    // Any other card names the kind of save, as before.
    expect(reviewSubtitle(startReview({ itemId: id(1), type: 'screenshot', thumbUri: null, online: true }))).toBe('Screenshot · just now');
  });

  it('what was kept on the phone is read back, and anything else is dropped', () => {
    expect(parseTogether(JSON.stringify([group]))).toEqual([group]);
    expect(parseTogether(JSON.stringify([group, { guideId: 'x' }, null, 4]))).toEqual([group]);
    expect(parseTogether('not json')).toEqual([]);
    expect(parseTogether(null)).toEqual([]);
  });
});

describe('a save the person moved', () => {
  it('tells the server where it was, so its reminders can follow', () => {
    expect(movedRequest(id(1), [id(31)], [id(33)], 'user')).toEqual({ action: 'moved', id: id(1), was_area_ids: [id(31)] });
    expect(CaptureRequest.safeParse(movedRequest(id(1), [id(31)], [id(33)], 'user')).success).toBe(true);
  });

  it('says nothing when nothing moved, when it was nowhere, or when Scribe did the filing', () => {
    expect(movedRequest(id(1), [id(31)], [id(31)], 'user')).toBeNull();
    expect(movedRequest(id(1), [id(31), id(32)], [id(32), id(31)], 'user')).toBeNull();
    expect(movedRequest(id(1), [], [id(33)], 'user')).toBeNull();
    expect(movedRequest(id(1), [id(31)], [id(33)], 'ai')).toBeNull();
  });
});

describe('the card’s suggestion after the save was moved', () => {
  const reminder = { id: id(20), title: 'Buy groceries', due_date: '2027-01-02', due_time: null };
  const card = applyCapture(startReview({ itemId: id(1), type: 'screenshot', thumbUri: null, online: true }), { id: id(1), status: 'queued', area_ids: ['fun'], triage: null, reminder });

  it('shows the suggestion made again, or none when the move left nothing to suggest', () => {
    const again = { id: id(21), title: 'Bring the list to class', due_date: null, due_time: null };
    expect(suggestionMoved(card, { id: id(1), followed: 0, suggestion: 'replaced', reminder: again }).reminder).toEqual(again);
    expect(suggestionMoved(card, { id: id(1), followed: 0, suggestion: 'dropped', reminder: null }).reminder).toBeNull();
  });

  it('is left alone when the server kept it, and once it has been added', () => {
    expect(suggestionMoved(card, { id: id(1), followed: 0, suggestion: 'kept', reminder: null })).toBe(card);
    expect(suggestionMoved(card, { id: id(1), followed: 1, suggestion: 'none', reminder: null })).toBe(card);
    const added = addReminder(card);
    expect(suggestionMoved(added, { id: id(1), followed: 0, suggestion: 'dropped', reminder: null })).toBe(added);
    // Another save's move is not this card's business.
    expect(suggestionMoved(card, { id: id(2), followed: 0, suggestion: 'dropped', reminder: null })).toBe(card);
  });

  it('stops offering a suggestion that was gone when Add was pressed', () => {
    const pressed = addReminder(card);
    const after = suggestionGone(pressed, card.reminder!.id);
    expect(after.reminder).toBeNull();
    expect(after.reminderAdded).toBe(false);
    // An answer about a suggestion the card no longer shows changes nothing.
    expect(suggestionGone(pressed, id(99))).toBe(pressed);
  });
});

describe('What goes here', () => {
  it('what the person writes is theirs: Scribe no longer changes it', () => {
    expect(summaryPatch('  Friction logs for Scribe.  ', { summary: 'Holds: a; b', summary_edited: false })).toEqual({ summary: 'Friction logs for Scribe.', summary_edited: true });
  });

  it('left as it was, nothing is saved', () => {
    expect(summaryPatch('Holds: a; b', { summary: 'Holds: a; b', summary_edited: false })).toBeNull();
    expect(summaryPatch('', { summary: null, summary_edited: false })).toBeNull();
  });

  it('emptied, it goes back to Scribe to keep', () => {
    expect(summaryPatch('   ', { summary: 'Mine', summary_edited: true })).toEqual({ summary: null, summary_edited: false });
  });

  it('is cut to the length the database allows', () => {
    expect(summaryPatch('x'.repeat(900), { summary: null, summary_edited: false })!.summary!.length).toBe(280);
  });
});
