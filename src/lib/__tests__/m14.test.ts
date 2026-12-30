// M14 on the phone, part 1: "Add to this save". The menu line, the capture that says which save
// it joins, the request that is sent once the server has what was added, what the answer means,
// what the person is told, and what Delete takes with it.
import { CaptureRequest } from '@scribe/shared/capture';
import { describe, expect, it } from 'vitest';

import {
  addDue,
  addedMessage,
  addingMessage,
  addOutcome,
  addRequest,
  addsFor,
  addUndo,
  apartOfAdd,
  asUndo,
  failedAddMessage,
  parseAdds,
  refuseAdd,
  refusedAddMessage,
  undoneMessage,
  undoWaitingMessage,
  waitingAddMessage,
  withoutItem,
  type Add,
} from '@/lib/adds-logic';
import { buildCreate } from '@/lib/capture-logic';
import { addCopy, addPlan, ADD_SOURCES, startCompose, withContext } from '@/lib/compose-logic';
import { newEntry } from '@/lib/outbox-logic';
import { menuEntries, MENU } from '@/lib/save-bar-logic';
import type { SaveDetail } from '@/lib/save-logic';
import { withPages } from '@/lib/save-logic';
import { addedLater, attachedTitle, transcriptRows } from '@/lib/transcript-logic';

const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66ae${String(n).padStart(2, '0')}`;
const AT = '2026-12-30T15:00:00.000Z';
const file = { uri: 'file:///a.jpg', name: 'Photo.jpg', mime: 'image/jpeg' as const, bytes: 1000, width: 900, height: 1200 };
const add = (over: Partial<Add> = {}): Add => ({ id: id(9), into: id(3), itemIds: [id(1), id(2)], capturedAt: AT, ...over });
const sent = (flags: Partial<{ created: boolean; uploaded: boolean; confirmed: boolean }> = {}) => ({ created: true, uploaded: true, confirmed: true, ...flags });

const detail = (over: Partial<SaveDetail['item']> = {}): SaveDetail =>
  ({
    item: { id: 'i1', type: 'photo', status: 'ready', title: 'Whiteboard', title_edited: false, text_edited: false, dek: null, view: 'article', view_data: null, article: null, context_note: null, rewriting: false, raw_text: null, ...over },
    actionables: [],
    reminders: [],
    places: [],
    segments: [],
    notes: [],
  }) as unknown as SaveDetail;
const ids = (entries: { id: string }[]) => entries.map((entry) => entry.id);

describe('the menu', () => {
  it('offers "Add to this save" after the context line, on a save that has been read and is not being written', () => {
    expect(MENU.map((entry) => entry.id)).toEqual(['original', 'context', 'add', 'edit', 'default', 'rewrite', 'delete']);
    const entries = menuEntries(detail(), 'article');
    expect(entries.find((entry) => entry.id === 'add')).toMatchObject({ label: 'Add to this save', icon: 'plus' });
    for (const type of ['photo', 'screenshot', 'document', 'note', 'article', 'recording'] as const) expect(ids(menuEntries(detail({ type }), 'article'))).toContain('add');
  });

  it('does not offer it while the save is being read or written again, or when it could not be read', () => {
    expect(ids(menuEntries(detail({ status: 'understanding' }), 'article'))).not.toContain('add');
    expect(ids(menuEntries(detail({ rewriting: true }), 'article'))).not.toContain('add');
    expect(ids(menuEntries(detail({ status: 'failed' }), 'article'))).not.toContain('add');
    expect(ids(menuEntries(detail({ status: 'recording', type: 'recording' }), 'transcript'))).not.toContain('add');
  });

  it('does not offer it on a save that is itself a page of another, nor anything else that would change the save it is in', () => {
    expect(ids(menuEntries(detail(), 'article', { page: true }))).not.toContain('add');
    expect(ids(menuEntries(detail(), 'article', { page: false }))).toContain('add');
    const page = menuEntries(detail({ type: 'recording', view: 'transcript', text_edited: true, context_note: 'Week 3' }), 'transcript', { page: true });
    for (const gone of ['add', 'context', 'rewrite', 'delete'] as const) expect(ids(page)).not.toContain(gone);
    expect(ids(page)).toContain('original');
  });
});

describe('what can be added, and the words on the sheet', () => {
  it('a photo, a PDF, a note or a voice note: never a link, a chat or a long recording', () => {
    expect(ADD_SOURCES).toEqual(['camera', 'photos', 'files', 'note', 'voice']);
  });

  it('the sheet says what is being added to, and its button says Add', () => {
    expect(addCopy(1)).toEqual({ title: 'Add to this save', placeholder: 'What is this, or what is it for?', hint: 'Optional. It goes with what you add.', save: 'Add' });
    expect(addCopy(3)).toMatchObject({ title: 'Add to this save', placeholder: 'What are these, or what are they for?', save: 'Add 3' });
  });

  it('what is written goes with every thing added, and nothing written is no note', () => {
    const picked = startCompose([{ uri: 'file:///a.jpg' }, { uri: 'file:///b.pdf', type: 'document' }]);
    expect(addPlan(picked)).toEqual([{ key: 'p1', note: null }, { key: 'p2', note: null }]);
    expect(addPlan(withContext(picked, '  Week 3  '))).toEqual([{ key: 'p1', note: 'Week 3' }, { key: 'p2', note: 'Week 3' }]);
  });
});

describe('a capture that joins a save', () => {
  it('says so in its create, whatever it is', () => {
    const photo = buildCreate({ id: id(1), type: 'photo', capturedAt: AT, timezone: 'UTC', file, joins: id(3) }, null);
    expect(photo.joins).toBe(id(3));
    expect(CaptureRequest.safeParse(photo).success).toBe(true);
    const note = buildCreate({ id: id(2), type: 'note', capturedAt: AT, timezone: 'UTC', text: 'Ask about z.', joins: id(3) }, null);
    expect(note.joins).toBe(id(3));
    expect('joins' in buildCreate({ id: id(2), type: 'note', capturedAt: AT, timezone: 'UTC', text: 'Ask about z.' }, null)).toBe(false);
  });

  it('is kept by the outbox, so it is still said when the capture is sent later', () => {
    const entry = newEntry({ id: id(1), type: 'photo', capturedAt: AT, timezone: 'UTC', file, joins: id(3) }, false);
    expect(buildCreate(JSON.parse(JSON.stringify(entry)), null).joins).toBe(id(3));
  });
});

describe('the request that adds', () => {
  it('is sent once the server has every thing added, in full', () => {
    const entries = [{ id: id(1), ...sent() }, { id: id(2), ...sent({ confirmed: false }) }];
    expect(addDue(add(), entries)).toBe(false);
    expect(addDue(add(), [{ id: id(1), ...sent() }, { id: id(2), ...sent() }])).toBe(true);
    // One that has left the outbox was sent, or refused for good: nothing left to wait for.
    expect(addDue(add(), [])).toBe(true);
    expect(addDue(add({ itemIds: [id(1)] }), entries)).toBe(true);
  });

  it('names the save added to and what joins it, with a second for each thing when it has them', () => {
    expect(addRequest(add())).toEqual({ action: 'combine', id: id(9), item_ids: [id(1), id(2)], into: id(3) });
    const stamped = addRequest(add({ at: [42, null] }));
    expect(stamped).toEqual({ action: 'combine', id: id(9), item_ids: [id(1), id(2)], into: id(3), at_seconds: [42, null] });
    expect(CaptureRequest.safeParse(stamped).success).toBe(true);
  });

  it('is asked again when the save is busy or there is no connection, and given up when the server will never do it', () => {
    expect(addOutcome({ ok: true })).toBe('done');
    expect(addOutcome({ ok: false, status: 409, code: 'busy' })).toBe('keep');
    for (const status of [null, 401, 408, 425, 429, 500, 503]) expect(addOutcome({ ok: false, status })).toBe('keep');
    for (const code of ['full', 'guide_as_source', 'inside_a_guide', 'not_readable', 'nothing_to_combine']) expect(addOutcome({ ok: false, status: 409, code })).toBe('drop');
    expect(addOutcome({ ok: false, status: 404 })).toBe('drop');
    expect(addOutcome({ ok: false, status: 400 })).toBe('drop');
  });

  it('refused, it gives back what was added: each is a save of its own', () => {
    const refused = refuseAdd([add(), add({ id: id(8) })], id(9));
    expect(refused.map((entry) => entry.refused ?? false)).toEqual([true, false]);
    expect(apartOfAdd(add())).toEqual({ action: 'apart', item_ids: [id(1), id(2)] });
  });

  it('forgets a thing that will never reach the server, with its second, and the request when nothing is left', () => {
    expect(withoutItem([add({ at: [42, null] })], id(1))).toEqual([add({ itemIds: [id(2)], at: [null] })]);
    expect(withoutItem([add({ itemIds: [id(1)] }), add({ id: id(8), itemIds: [id(6)] })], id(1))).toEqual([add({ id: id(8), itemIds: [id(6)] })]);
    expect(withoutItem([add()], id(5))).toEqual([add()]);
  });

  it('finds the requests still waiting for a save, by that save or by a thing added', () => {
    const list = [add(), add({ id: id(8), into: id(7), itemIds: [id(6)] })];
    expect(addsFor(list, id(3)).map((entry) => entry.id)).toEqual([id(9)]);
    expect(addsFor(list, id(6)).map((entry) => entry.id)).toEqual([id(8)]);
    expect(addsFor(list, id(5))).toEqual([]);
  });

  it('survives the app being closed, and a damaged store is no requests', () => {
    const list = [add({ at: [42, null], quiet: true }), add({ id: id(8), refused: true })];
    expect(parseAdds(JSON.stringify(list))).toEqual(list);
    expect(parseAdds('{')).toEqual([]);
    expect(parseAdds(JSON.stringify([{ id: id(9) }, { ...add(), itemIds: [] }, { ...add(), at: [1] }]))).toEqual([]);
    expect(parseAdds(null)).toEqual([]);
  });
});

describe('what the person is told', () => {
  it('that it was added, with Undo', () => {
    expect(addedMessage({ count: 1, edited: false })).toEqual({ text: 'Added' });
    expect(addedMessage({ count: 3, edited: false })).toEqual({ text: 'Added 3' });
  });

  it('that their own words were kept, when the save was edited', () => {
    expect(addedMessage({ count: 1, edited: true })).toEqual({ text: 'Added as a page', sub: 'Your edited text was kept' });
  });

  it('that it waits, with no connection', () => {
    expect(waitingAddMessage()).toEqual({ text: 'Saved on this iPhone', sub: 'It will be added when you are back online' });
  });

  it('why it could not be added, and what became of it', () => {
    expect(refusedAddMessage('full', 1)).toEqual({ text: 'This save is full', sub: 'A save holds 20 pages. What you added is its own save' });
    expect(refusedAddMessage(undefined, 2)).toEqual({ text: 'Couldn’t add those', sub: 'Each is its own save' });
    expect(refusedAddMessage('not found', 1)).toEqual({ text: 'That save was deleted', sub: 'What you added is its own save' });
    expect(refusedAddMessage('not_readable', 0)).toEqual({ text: 'Couldn’t add that' });
  });

  it('that the new save could not be written, and what was added is its own save', () => {
    expect(failedAddMessage(1)).toEqual({ text: 'Couldn’t add that', sub: 'What you added is its own save' });
    expect(failedAddMessage(2)).toEqual({ text: 'Couldn’t add those', sub: 'Each is its own save' });
  });

  it('what Undo sends: the new save undone whole, or the pages taken out of the save that was there', () => {
    expect(addUndo(add(), { combined: 'combining', guide_id: id(9) })).toEqual({ action: 'relation', op: 'undo', kind: 'combined', item_id: id(9) });
    expect(addUndo(add(), { combined: 'added', guide_id: id(3) })).toEqual({ action: 'relation', op: 'undo', kind: 'combined', item_id: id(3), other_ids: [id(1), id(2)] });
    // Only one thing reached the server and it was never combined: there is nothing to undo.
    expect(addUndo(add(), { combined: 'single', guide_id: null })).toBeNull();
    for (const request of [addUndo(add(), { combined: 'combining', guide_id: id(9) }), addUndo(add(), { combined: 'added', guide_id: id(3) })]) expect(CaptureRequest.safeParse(request).success).toBe(true);
  });
});

describe('Undo while the save is being written', () => {
  const answer = { combined: 'added' as const, guide_id: id(3) };

  it('is kept like the request was, and asked again until the save can take it', () => {
    const undo = asUndo(add(), answer);
    expect(undo).toMatchObject({ id: id(9), into: id(3), itemIds: [id(1), id(2)], undo: { action: 'relation', op: 'undo', kind: 'combined', item_id: id(3), other_ids: [id(1), id(2)] } });
    expect(parseAdds(JSON.stringify([undo]))).toEqual([undo]);
    expect(addOutcome({ ok: false, status: 409, code: 'busy' })).toBe('keep');
    // Nothing to undo: nothing is kept.
    expect(asUndo(add(), { combined: 'single', guide_id: null })).toBeNull();
    expect(parseAdds(JSON.stringify([{ ...add(), undo: 'yes' }]))).toEqual([]);
  });

  it('says what is happening: it is being added, it will be undone, it was taken out', () => {
    expect(addingMessage()).toEqual({ text: 'Adding to this save' });
    expect(undoWaitingMessage()).toEqual({ text: 'Will undo', sub: 'When Scribe has finished writing this save' });
    expect(undoneMessage(1)).toEqual({ text: 'Taken out', sub: 'It is its own save' });
    expect(undoneMessage(2)).toEqual({ text: 'Taken out', sub: 'Each is its own save' });
  });
});

describe('Delete', () => {
  it('takes the pages of a save with it, and nothing else', () => {
    expect(withPages(id(3), [{ child_item_id: id(1) }, { child_item_id: id(2) }, { child_item_id: id(1) }])).toEqual([id(3), id(1), id(2)]);
    expect(withPages(id(3), [])).toEqual([id(3)]);
    expect(withPages(id(3), [{ child_item_id: id(3) }])).toEqual([id(3)]);
  });
});

describe('a recording’s transcript with what was added to it', () => {
  const lines = [
    { t: 0, text: 'Welcome back.' },
    { t: 40, text: 'This is the curve.' },
    { t: 90, text: 'Any questions?' },
  ];
  const thing = (n: number, t: number | null, label: string) => ({ item_id: id(n), label, t, path: null, bucket: null, note: null });

  it('shows each thing attached while recording after what was being said then, named with its time', () => {
    const rows = transcriptRows(lines, [], [thing(1, 42, 'Photo: Whiteboard'), thing(2, null, 'PDF: Problem set 4')]);
    expect(rows.map((row) => row.kind)).toEqual(['said', 'said', 'attached', 'said']);
    expect(rows[2]).toMatchObject({ key: `attached-${id(1)}`, t: 42, text: 'Photo · 0:42', line: -1, attached: { item_id: id(1) } });
    // The spoken lines keep their own count: search and the player go by it.
    expect(rows.filter((row) => row.kind === 'said').map((row) => row.line)).toEqual([0, 1, 2]);
  });

  it('keeps a typed note and a photo of the same moment both, the note first', () => {
    const rows = transcriptRows(lines, [{ id: 'n1', t_seconds: 42, text: 'Ask about this' }], [thing(1, 42, 'Photo: Whiteboard')]);
    expect(rows.map((row) => row.kind)).toEqual(['said', 'said', 'note', 'attached', 'said']);
  });

  it('lists what was added afterwards under the transcript, and everything there when nothing was said', () => {
    const attached = [thing(1, 42, 'Photo: Whiteboard'), thing(2, null, 'PDF: Problem set 4')];
    expect(addedLater(attached, lines.length).map((row) => row.text)).toEqual(['PDF']);
    expect(addedLater(attached, 0).map((row) => row.text)).toEqual(['Photo · 0:42', 'PDF']);
    expect(addedLater(undefined, 3)).toEqual([]);
  });

  it('names the thing by its own title, without the kind said twice', () => {
    expect(attachedTitle('Photo: Whiteboard')).toBe('Whiteboard');
    expect(attachedTitle('PDF: Week 3: the curve')).toBe('Week 3: the curve');
    expect(attachedTitle('Photo')).toBe('');
  });
});
