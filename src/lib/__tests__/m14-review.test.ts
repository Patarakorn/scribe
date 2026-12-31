// M14 after its first review, on the phone: what is said is what the server did, nothing added
// waits for ever, and nothing is left behind when a save is removed.
import type { CombineResponse } from '@scribe/shared/capture';
import { describe, expect, it } from 'vitest';

import {
  ADD_BUSY_MAX_MS,
  addedMessage,
  addResult,
  addUndo,
  afterReading,
  asUndo,
  busyOver,
  joinAdd,
  markBusy,
  neverPrepared,
  oneAtATime,
  parseAdds,
  refusedAddMessage,
  withoutPrepared,
  unread,
  type Add,
} from '@/lib/adds-logic';
import { fileRows, pageParent, type ItemRow, type Library, type RelationRow } from '@/lib/library-logic';
import { ATTACH_ENDED, attachTarget } from '@/lib/recorder/recorder-logic';
import { RETRANSCRIBE_BUSY } from '@/lib/replay-logic';
import { afterRemoval, pagesLeft, removedWithPages, retranscribeOutcome } from '@/lib/save-logic';

const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66af${String(n).padStart(2, '0')}`;
const NOW = '2026-12-30T16:00:00.000Z';
const add = (over: Partial<Add> = {}): Add => ({ id: id(90), into: id(1), itemIds: [id(2), id(3)], capturedAt: NOW, ...over });
const answer = (over: Partial<CombineResponse>): CombineResponse => ({ id: id(1), status: 'ready', area_ids: [], triage: null, reminder: null, combined: 'added', guide_id: id(1), ...over }) as CombineResponse;

describe('what the server did with what was added', () => {
  it('is what its answer names, not what was asked for', () => {
    expect(addResult(add(), answer({ added_ids: [id(2)], released_ids: [id(3)] }))).toEqual({ added: [id(2)], left: 1 });
    expect(addResult(add(), answer({ added_ids: [id(2), id(3)], released_ids: [] }))).toEqual({ added: [id(2), id(3)], left: 0 });
  });

  it('is nothing when the answer is that the save stayed as it was', () => {
    expect(addResult(add(), answer({ combined: 'single', guide_id: null, added_ids: [], released_ids: [id(2)] }))).toEqual({ added: [], left: 2 });
    // Even if an answer of that kind named none.
    expect(addResult(add(), answer({ combined: 'single', guide_id: null }))).toEqual({ added: [], left: 0 });
  });

  it('is everything asked for when a server from before the review answers', () => {
    expect(addResult(add(), answer({}))).toEqual({ added: [id(2), id(3)], left: 0 });
  });

  it('never counts something that was not asked for', () => {
    expect(addResult(add(), answer({ added_ids: [id(2), id(77)] }))).toEqual({ added: [id(2)], left: 1 });
  });

  it('counts as left out what the answer does not name as added, given back by this request or before it', () => {
    // A thing that could not be read was shown again when its read failed: the request that adds it gives nothing back.
    expect(addResult(add(), answer({ added_ids: [id(2)], released_ids: [] }))).toEqual({ added: [id(2)], left: 1 });
    expect(addResult(add(), answer({ combined: 'single', guide_id: null, added_ids: [], released_ids: [] }))).toEqual({ added: [], left: 2 });
  });
});

describe('what "Added" says', () => {
  it('counts what was added', () => {
    expect(addedMessage({ count: 1, edited: false })).toEqual({ text: 'Added' });
    expect(addedMessage({ count: 2, edited: false })).toEqual({ text: 'Added 2' });
  });

  it('says so when something was left out, and where it is', () => {
    expect(addedMessage({ count: 1, edited: false, left: 1 })).toEqual({ text: 'Added 1 of 2', sub: 'One couldn’t be added. It is its own save' });
    expect(addedMessage({ count: 2, edited: false, left: 2 })).toEqual({ text: 'Added 2 of 4', sub: '2 couldn’t be added. Each is its own save' });
    // Edited words kept is still said, after what matters more.
    expect(addedMessage({ count: 1, edited: true, left: 1 }).sub).toBe('One couldn’t be added. It is its own save');
    expect(addedMessage({ count: 1, edited: true })).toEqual({ text: 'Added as a page', sub: 'Your edited text was kept' });
  });

  it('is not said when nothing was added: that is "Couldn’t add"', () => {
    expect(refusedAddMessage(undefined, 1)).toEqual({ text: 'Couldn’t add that', sub: 'What you added is its own save' });
    expect(refusedAddMessage(undefined, 0)).toEqual({ text: 'Couldn’t add that' });
    expect(refusedAddMessage('busy', 1)).toEqual({ text: 'Couldn’t add that', sub: 'Scribe was still writing that save. What you added is its own save' });
  });
});

describe('a thing still being read when the server answered (found on the simulator, M14 V16)', () => {
  // The phone asks as soon as Scribe has the thing, not once it is read: a note that cannot be
  // read is taken, and is left out only when its read fails a moment later.
  const add: Pick<Add, 'itemIds'> = { itemIds: ['n1', 'n2'] };
  const answer = { combined: 'added' as const, added_ids: ['n1', 'n2'], released_ids: [] };

  it('waits while a thing taken is still being read', () => {
    expect(unread(['n1', 'n2'], [{ id: 'n1', status: 'ready' }, { id: 'n2', status: 'understanding' }])).toEqual(['n2']);
    expect(unread(['n1'], [])).toEqual(['n1']);
    expect(afterReading(addResult(add, answer), [{ id: 'n1', status: 'ready' }, { id: 'n2', status: 'queued' }])).toBeNull();
  });

  it('says "Added" only for what was read', () => {
    const items = [{ id: 'n1', status: 'ready' }, { id: 'n2', status: 'ready' }];
    expect(unread(['n1', 'n2'], items)).toEqual([]);
    expect(afterReading(addResult(add, answer), items)).toEqual({ added: ['n1', 'n2'], left: 0 });
  });

  it('counts one that could not be read as left out', () => {
    const settled = afterReading(addResult(add, answer), [{ id: 'n1', status: 'ready' }, { id: 'n2', status: 'failed' }]);
    expect(settled).toEqual({ added: ['n1'], left: 1 });
    expect(addedMessage({ count: settled!.added.length, edited: false, left: settled!.left }).text).toBe('Added 1 of 2');
  });

  it('is not "Added" when nothing could be read', () => {
    const one = { itemIds: ['n1'] };
    const settled = afterReading(addResult(one, { combined: 'combining', added_ids: ['n1'], released_ids: [] }), [{ id: 'n1', status: 'failed' }]);
    expect(settled).toEqual({ added: [], left: 1 });
    expect(refusedAddMessage(undefined, settled!.left)).toEqual({ text: 'Couldn’t add that', sub: 'What you added is its own save' });
  });

  it('keeps what the server had already left out', () => {
    const three = { itemIds: ['n1', 'n2', 'n3'] };
    const result = addResult(three, { combined: 'added', added_ids: ['n1', 'n2'], released_ids: [] });
    expect(afterReading(result, [{ id: 'n1', status: 'ready' }, { id: 'n2', status: 'failed' }])).toEqual({ added: ['n1'], left: 2 });
  });

  it('Undo takes out only what was read', () => {
    const settled = afterReading(addResult(add, answer), [{ id: 'n1', status: 'ready' }, { id: 'n2', status: 'failed' }])!;
    expect(addUndo({ id: 'r', into: 's', itemIds: ['n1', 'n2'], capturedAt: 'now' }, { ...answer, guide_id: 's', added_ids: settled.added })).toEqual({
      action: 'relation',
      op: 'undo',
      kind: 'combined',
      item_id: 's',
      other_ids: ['n1'],
    });
  });
});

describe('Undo on "Added"', () => {
  it('takes out what was added, not what was left out', () => {
    expect(addUndo(add(), answer({ added_ids: [id(2)], released_ids: [id(3)] }))).toEqual({ action: 'relation', op: 'undo', kind: 'combined', item_id: id(1), other_ids: [id(2)] });
    expect(asUndo(add(), answer({ added_ids: [id(2)], released_ids: [id(3)] }))!.itemIds).toEqual([id(2)]);
  });

  it('is not there when nothing was added', () => {
    expect(addUndo(add(), answer({ combined: 'single', guide_id: null, added_ids: [], released_ids: [id(2)] }))).toBeNull();
    expect(addUndo(add(), answer({ added_ids: [], released_ids: [id(2), id(3)] }))).toBeNull();
  });

  it('undoes a new save whole, as before', () => {
    expect(addUndo(add(), answer({ combined: 'combining', guide_id: id(90), added_ids: [id(2), id(3)] }))).toEqual({ action: 'relation', op: 'undo', kind: 'combined', item_id: id(90) });
  });
});

describe('a save that stays busy', () => {
  it('is asked again for a while, counted from the first time it said so and kept across a restart', () => {
    const first = markBusy([add()], id(90), NOW);
    expect(first[0].busySince).toBe(NOW);
    // Marked once: the second "busy" does not start the wait again.
    expect(markBusy(first, id(90), '2026-12-30T16:10:00.000Z')[0].busySince).toBe(NOW);
    expect(parseAdds(JSON.stringify(first))[0].busySince).toBe(NOW);
    expect(busyOver(first[0], Date.parse(NOW) + ADD_BUSY_MAX_MS - 1)).toBe(false);
    expect(busyOver(first[0], Date.parse(NOW) + ADD_BUSY_MAX_MS + 1)).toBe(true);
    expect(busyOver(add(), Date.parse(NOW) + 10 * ADD_BUSY_MAX_MS)).toBe(false);
  });

  it('waits longer than a new save can take to be written, so it cannot give up on a slow add', () => {
    // The worker waits 3 minutes, then up to 15 more for a new save's second source, and then writes.
    expect(ADD_BUSY_MAX_MS).toBeGreaterThanOrEqual(30 * 60_000);
  });
});

describe('several things added to one save', () => {
  const a = add({ id: id(91) });
  const b = add({ id: id(92), itemIds: [id(4)] });
  const other = add({ id: id(93), into: id(9), itemIds: [id(5)] });

  it('are asked for one after the other: the second waits for the first to be answered', () => {
    expect(oneAtATime([a, b, other], new Set()).map((entry) => entry.id)).toEqual([id(91), id(93)]);
    expect(oneAtATime([b, other], new Set([id(1)])).map((entry) => entry.id)).toEqual([id(93)]);
    expect(oneAtATime([b], new Set())).toEqual([b]);
  });
});

describe('a file that was still being made ready when the app was closed', () => {
  it('holds its request while it is being made ready, and is written down with it', () => {
    const waiting = add({ preparing: [id(3)] });
    expect(parseAdds(JSON.stringify([waiting]))[0].preparing).toEqual([id(3)]);
    expect(withoutPrepared([waiting], id(3))[0].preparing).toBeUndefined();
    expect(withoutPrepared([waiting], id(8))[0].preparing).toEqual([id(3)]);
  });

  it('is not counted as sent after a restart: it never reached the outbox, so it is not asked for', () => {
    const waiting = add({ preparing: [id(3)] });
    // The other thing is in the outbox or already sent; this one is nowhere.
    expect(neverPrepared([waiting], [id(2)])).toEqual([{ ...add({ itemIds: [id(2)] }) }]);
    // It did reach the outbox before the app was closed.
    expect(neverPrepared([waiting], [id(3)])).toEqual([add()]);
    // Nothing of the request ever got that far: the request is gone.
    expect(neverPrepared([add({ itemIds: [id(3)], preparing: [id(3)] })], [])).toEqual([]);
    expect(neverPrepared([add()], [])).toEqual([add()]);
  });
});

describe('a voice note recorded to be added', () => {
  it('has its request from the moment it starts, so it joins its save even if the app does not live to Stop', () => {
    expect(joinAdd({ id: id(90), recordingId: id(7), into: id(1), capturedAt: NOW })).toEqual({ id: id(90), into: id(1), itemIds: [id(7)], capturedAt: NOW });
  });
});

describe('a save removed with things still listed as its pages', () => {
  it('leaves those that were not removed with it to be given back', () => {
    expect(pagesLeft([id(1)], [{ child_item_id: id(2) }, { child_item_id: id(3) }, { child_item_id: id(2) }])).toEqual([id(2), id(3)]);
    // Photos saved as one go with their save: nothing is left behind.
    expect(pagesLeft([id(1), id(2), id(3)], [{ child_item_id: id(2) }, { child_item_id: id(3) }])).toEqual([]);
    expect(pagesLeft([id(1)], [])).toEqual([]);
  });

  it('says what became of them', () => {
    expect(removedWithPages('Removed', 0)).toEqual({ text: 'Removed' });
    expect(removedWithPages('Removed', 1)).toEqual({ text: 'Removed', sub: 'What you attached is its own save' });
    expect(removedWithPages('Removed', 3)).toEqual({ text: 'Removed', sub: 'Each thing you attached is its own save' });
  });

  it('takes back "Removed" when the save could not be removed (no connection), and says nothing more when nothing was given back', () => {
    expect(afterRemoval('Removed', false, 0)).toEqual({ text: 'Couldn’t remove that. Try again.' });
    expect(afterRemoval('Removed', true, 0)).toBeNull();
    expect(afterRemoval('Removed', true, 2)).toEqual({ text: 'Removed', sub: 'Each thing you attached is its own save' });
  });
});

describe('Files', () => {
  const item = (itemId: string, over: Partial<ItemRow> = {}): ItemRow =>
    ({ id: itemId, type: 'photo', status: 'ready', error: null, title: null, dek: null, view: 'article', thumb_path: null, original_path: null, original_mime: null, original_name: null, source_url: null, import_batch_id: null, hidden_in_areas: false, rewriting: false, duration_seconds: null, captured_at: NOW, ...over }) as ItemRow;
  const row = (parent: string, child: string, over: Partial<RelationRow> = {}): RelationRow => ({ id: `${parent}-${child}`, parent_item_id: parent, child_item_id: child, kind: 'combined', status: 'accepted', reason: null, in_guide: true, ...over });
  const library = (relations: RelationRow[], items: ItemRow[]): Library => ({ areas: [], items, links: [], relations });

  it('knows a page of a save that is there', () => {
    const lib = library([row(id(1), id(2))], [item(id(1)), item(id(2), { hidden_in_areas: true })]);
    expect(pageParent(lib, id(2))).toBe(id(1));
    expect(pageParent(lib, id(1))).toBeNull();
  });

  it('does not take for a page one whose save is gone, one only offered, or one in a row that lists no page', () => {
    expect(pageParent(library([row(id(1), id(2))], [item(id(2), { hidden_in_areas: true })]), id(2))).toBeNull();
    expect(pageParent(library([row(id(1), id(2), { status: 'proposed' })], [item(id(1)), item(id(2))]), id(2))).toBeNull();
    expect(pageParent(library([row(id(1), id(2), { in_guide: false })], [item(id(1)), item(id(2))]), id(2))).toBeNull();
    expect(pageParent(library([row(id(1), id(2), { kind: 'linked' })], [item(id(1)), item(id(2))]), id(2))).toBeNull();
  });

  it('marks the rows that are pages, so they are not deleted from under the save that lists them', () => {
    const rows = fileRows(library([row(id(1), id(2))], [item(id(1)), item(id(2), { hidden_in_areas: true }), item(id(3), { hidden_in_areas: true })]), 'all');
    expect(Object.fromEntries(rows.map((entry) => [entry.item.id, entry.page]))).toEqual({ [id(1)]: false, [id(2)]: true, [id(3)]: false });
  });
});

describe('attaching to a recording after a slow pick', () => {
  it('goes to the recording that was running when the choice was made', () => {
    expect(attachTarget(id(7), id(7))).toBe('attach');
  });

  it('does not go to another recording, or to none, when that one has ended meanwhile', () => {
    expect(attachTarget(null, id(7))).toBe('ended');
    expect(attachTarget(id(8), id(7))).toBe('ended');
    expect(ATTACH_ENDED.text.length).toBeGreaterThan(0);
  });
});

describe('"Transcribe again" on a save that is being written', () => {
  it('is told apart from a failure', () => {
    expect(retranscribeOutcome({ ok: true })).toBe('started');
    expect(retranscribeOutcome({ ok: false, status: 409, code: 'busy' })).toBe('busy');
    expect(retranscribeOutcome({ ok: false, status: 409, code: 'no_audio' })).toBe('failed');
    expect(retranscribeOutcome({ ok: false, status: null })).toBe('failed');
    expect(RETRANSCRIBE_BUSY.length).toBeGreaterThan(0);
  });
});
