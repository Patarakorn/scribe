// Combine and link on the phone (PRD 10.4): which card a save shows, what its row says, what a
// combined guide hides, and what Related offers.
import { describe, expect, it } from 'vitest';

import { applyChange, areaCards, areaRows, EMPTY_LIBRARY, fileRows, type AreaRow, type ItemRow, type Library } from '@/lib/library-logic';
import { combiningGuide, guideOf, linkedChats, orderRelated, proposalFor, proposalSaves, rowHint, setRelationStatus, type RelationRow } from '@/lib/relations-logic';

const ZONE = 'America/New_York';
const area = (id: string): AreaRow => ({ id, name: id[0].toUpperCase() + id.slice(1), emoji: '💼', cover_style: 'painting', cover_path: null, cover_status: 'none', cover_focus: null, cover_alternates: [], created_by: 'user', sort: 0, created_at: '2026-12-01T00:00:00.000Z' });
const item = (id: string, over: Partial<ItemRow> = {}): ItemRow => ({
  id,
  type: 'document',
  status: 'ready',
  duration_seconds: null,
  error: null,
  title: id,
  dek: null,
  view: 'article',
  thumb_path: null,
  original_path: null,
  original_mime: null,
  original_name: null,
  source_url: null,
  import_batch_id: null,
  hidden_in_areas: false,
  rewriting: false,
  captured_at: '2026-12-01T17:00:00.000Z',
  ...over,
});
const relation = (id: string, parent: string, child: string, over: Partial<RelationRow> = {}): RelationRow => ({ id, parent_item_id: parent, child_item_id: child, kind: 'combined', status: 'proposed', reason: 'Same topic as your class notes and handwritten page', ...over });

const trio: Library = {
  ...EMPTY_LIBRARY,
  areas: [area('career')],
  items: [
    item('guide-doc', { captured_at: '2026-11-20T17:00:00.000Z' }),
    item('notes', { captured_at: '2026-11-28T17:00:00.000Z' }),
    item('page', { type: 'photo', captured_at: '2026-12-03T17:00:00.000Z' }),
    item('video', { type: 'video', title: 'What an agent harness actually does', captured_at: '2026-12-15T17:00:00.000Z' }),
    item('chat', { type: 'chat', title: 'Permissions: prompt or harness?', captured_at: '2026-12-16T17:00:00.000Z' }),
  ],
  links: ['guide-doc', 'notes', 'page', 'video', 'chat'].map((item_id) => ({ item_id, area_id: 'career' })),
  relations: [relation('r1', 'page', 'guide-doc'), relation('r2', 'page', 'notes'), relation('r3', 'video', 'chat', { kind: 'linked', reason: 'You asked about tool permissions the day after' })],
};

describe('proposalFor', () => {
  it('offers to combine on the newest save, counting the others', () => {
    expect(proposalFor(trio, 'page', ZONE)).toEqual({
      kind: 'combined',
      itemId: 'page',
      otherIds: ['guide-doc', 'notes'],
      title: 'Combine with 2 related saves?',
      reason: 'Same topic as your class notes and handwritten page',
      cta: 'Combine',
    });
    // The same offer is on the other saves of the group (M10); only the asking save's row says so.
    expect(proposalFor(trio, 'notes', ZONE)?.itemId).toBe('page');
  });

  it('offers the link on the save and, in other words, on the chat', () => {
    expect(proposalFor(trio, 'video', ZONE)).toEqual({ kind: 'linked', itemId: 'video', otherIds: ['chat'], title: 'Link the AI chat from Dec 16?', reason: 'You asked about tool permissions the day after', cta: 'Link' });
    expect(proposalFor(trio, 'chat', ZONE)).toMatchObject({ kind: 'linked', itemId: 'video', otherIds: ['chat'], title: 'Link this chat to “What an agent harness actually does”?' });
  });

  it('offers nothing once it was accepted or turned down', () => {
    expect(proposalFor(setRelationStatus(trio, ['r1', 'r2'], 'declined'), 'page', ZONE)).toBeNull();
    expect(proposalFor(setRelationStatus(trio, ['r3'], 'accepted'), 'video', ZONE)).toBeNull();
  });

  it('counts only the saves that are still there', () => {
    const fewer = { ...trio, items: trio.items.filter((entry) => entry.id !== 'notes') };
    expect(proposalFor(fewer, 'page', ZONE)?.title).toBe('Combine with 1 related save?');
    const none = { ...trio, items: trio.items.filter((entry) => entry.id !== 'notes' && entry.id !== 'guide-doc') };
    expect(proposalFor(none, 'page', ZONE)).toBeNull();
    expect(proposalFor({ ...trio, items: trio.items.filter((entry) => entry.id !== 'chat') }, 'video', ZONE)).toBeNull();
  });

  it('puts the card’s title on the row of the save that shows it', () => {
    expect(rowHint(trio, 'page', ZONE)).toBe('Combine with 2 related saves?');
    expect(rowHint(trio, 'video', ZONE)).toBe('Link the AI chat from Dec 16?');
    expect(rowHint(trio, 'notes', ZONE)).toBeNull();
    // The chat's row stays quiet: the card on the other save is the one that asks.
    expect(rowHint(trio, 'chat', ZONE)).toBeNull();
  });
});

describe('a combined guide', () => {
  const writing: Library = {
    ...trio,
    items: [...trio.items, item('guide', { status: 'queued', title: null, captured_at: '2026-12-29T17:00:00.000Z' })],
    links: [...trio.links, { item_id: 'guide', area_id: 'career' }],
    relations: [
      relation('r1', 'page', 'guide-doc', { status: 'accepted' }),
      relation('r2', 'page', 'notes', { status: 'accepted' }),
      ...['guide-doc', 'notes', 'page'].map((child, index) => relation(`g${index}`, 'guide', child, { status: 'accepted' })),
    ],
  };
  const written: Library = { ...writing, items: writing.items.map((entry) => (entry.id === 'guide' ? { ...entry, status: 'ready', title: 'Your PM interview guide, in one place' } : ['guide-doc', 'notes', 'page'].includes(entry.id) ? { ...entry, hidden_in_areas: true } : entry)) };

  it('is being written until it is ready', () => {
    expect(combiningGuide(writing, 'page')).toBe('guide');
    expect(combiningGuide(writing, 'notes')).toBe('guide');
    expect(combiningGuide(written, 'page')).toBeNull();
    expect(combiningGuide(trio, 'page')).toBeNull();
  });

  it('knows the guide a source went into', () => {
    expect(guideOf(written, 'page')).toBe('guide');
    expect(guideOf(written, 'video')).toBeNull();
    expect(guideOf(trio, 'page')).toBeNull();
  });

  it('takes its sources out of the Area and leaves them in Files', () => {
    expect(areaRows(written, 'career', []).map((row) => row.item.id)).toEqual(['guide', 'chat', 'video']);
    expect(areaCards(written, [])[0].countLabel).toBe('3 saves');
    expect(fileRows(written, 'all').map((row) => row.item.id)).toEqual(['guide', 'chat', 'video', 'page', 'notes', 'guide-doc']);
    // While the guide is still being written the sources are where they were.
    expect(areaRows(writing, 'career', []).map((row) => row.item.id)).toEqual(['guide', 'chat', 'video', 'page', 'notes', 'guide-doc']);
  });
});

describe('a linked chat', () => {
  it('is listed on the save it was linked to, once accepted', () => {
    expect(linkedChats(trio, 'video')).toEqual([]);
    const linked = setRelationStatus(trio, ['r3'], 'accepted');
    expect(linkedChats(linked, 'video').map((entry) => entry.id)).toEqual(['chat']);
    expect(linkedChats(linked, 'chat')).toEqual([]);
  });
});

describe('Related', () => {
  const library: Library = {
    ...trio,
    items: [...trio.items, item('hidden', { hidden_in_areas: true }), item('reading', { status: 'understanding' })],
    links: [...trio.links, { item_id: 'hidden', area_id: 'career' }, { item_id: 'reading', area_id: 'career' }],
  };

  it('shows the saves Scribe found, in its order, leaving out what cannot be opened', () => {
    expect(orderRelated(library, 'page', ['chat', 'gone', 'hidden', 'reading', 'notes', 'page']).map((entry) => entry.id)).toEqual(['chat', 'notes']);
  });

  it('fills up from the same Area when Scribe found few, and never past four', () => {
    expect(orderRelated(library, 'page', ['chat']).map((entry) => entry.id)).toEqual(['chat', 'guide-doc', 'notes', 'video']);
    expect(orderRelated(library, 'page', null).map((entry) => entry.id)).toEqual(['guide-doc', 'notes', 'video', 'chat']);
  });
});

describe('live changes', () => {
  it('adds, changes and removes a relation it hears about', () => {
    const row = { id: 'r9', user_id: 'u', parent_item_id: 'notes', child_item_id: 'guide-doc', kind: 'combined', status: 'proposed', reason: 'Same class' };
    const added = applyChange(trio, { table: 'item_relations', eventType: 'INSERT', new: row, old: {} });
    expect(added.relations).toHaveLength(4);
    expect(applyChange(added, { table: 'item_relations', eventType: 'INSERT', new: row, old: {} }).relations).toHaveLength(4);
    const changed = applyChange(added, { table: 'item_relations', eventType: 'UPDATE', new: { ...row, status: 'declined' }, old: {} });
    expect(changed.relations?.find((entry) => entry.id === 'r9')?.status).toBe('declined');
    expect(applyChange(changed, { table: 'item_relations', eventType: 'DELETE', new: {}, old: { id: 'r9' } }).relations).toHaveLength(3);
  });

  it('adds and removes a goal tag it hears about', () => {
    const tagged = applyChange(trio, { table: 'item_goals', eventType: 'INSERT', new: { item_id: 'page', goal_id: 'g1' }, old: {} });
    expect(tagged.goalLinks).toEqual([{ item_id: 'page', goal_id: 'g1' }]);
    expect(applyChange(tagged, { table: 'item_goals', eventType: 'INSERT', new: { item_id: 'page', goal_id: 'g1' }, old: {} }).goalLinks).toHaveLength(1);
    expect(applyChange(tagged, { table: 'item_goals', eventType: 'DELETE', new: {}, old: { item_id: 'page', goal_id: 'g1' } }).goalLinks).toEqual([]);
  });

  it('keeps a save’s hidden flag when its row changes', () => {
    const next = applyChange(trio, { table: 'items', eventType: 'UPDATE', new: { id: 'page', type: 'photo', status: 'ready', captured_at: '2026-12-03T17:00:00.000Z', hidden_in_areas: true }, old: {} });
    expect(next.items.find((entry) => entry.id === 'page')?.hidden_in_areas).toBe(true);
  });
});

describe('the combine card says which saves it means (M10)', () => {
  it('is offered on every save of the group, as the same offer', () => {
    const asked = proposalFor(trio, 'page', ZONE)!;
    expect(proposalFor(trio, 'notes', ZONE)).toEqual(asked);
    expect(proposalFor(trio, 'guide-doc', ZONE)).toEqual(asked);
  });
  it('names the other saves, oldest first, leaving out the one being read', () => {
    const asked = proposalFor(trio, 'page', ZONE)!;
    expect(proposalSaves(trio, asked, 'page').map((entry) => entry.id)).toEqual(['guide-doc', 'notes']);
    expect(proposalSaves(trio, asked, 'notes').map((entry) => entry.id)).toEqual(['guide-doc', 'page']);
  });
  it('names the chat on the save, and the save on the chat', () => {
    const link = proposalFor(trio, 'video', ZONE)!;
    expect(proposalSaves(trio, link, 'video').map((entry) => entry.id)).toEqual(['chat']);
    expect(proposalSaves(trio, link, 'chat').map((entry) => entry.id)).toEqual(['video']);
  });
});
