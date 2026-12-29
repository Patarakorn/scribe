// Combine and link on the phone (PRD 10.4): which card a save shows, what its row says, which
// guide a save went into, and what Related offers. Pure: the screens and the cache call these.
import { combineTitle, linkTitle, linkTitleFromChat } from '@scribe/shared/relate';

import { relatedItems, type ItemRow, type Library, type RelationRow } from '@/lib/library-logic';

export type { RelationRow };

export type Proposal = {
  kind: 'combined' | 'linked';
  /** The save the proposal is made on: the newest of a combination, or the save a chat is about. */
  itemId: string;
  /** The saves it would be combined with, or the one chat it would be linked to. */
  otherIds: string[];
  title: string;
  reason: string | null;
  cta: 'Combine' | 'Link';
};

const relations = (library: Library) => library.relations ?? [];
const find = (library: Library, id: string) => library.items.find((item) => item.id === id);

/**
 * The card a save shows, or null. A combination is offered on every save it would combine; a link
 * is offered on the save and, in other words, on the chat. Saves that are gone are not counted,
 * and an offer with nothing left to offer is not made.
 */
export function proposalFor(library: Library, itemId: string, timeZone: string): Proposal | null {
  if (!find(library, itemId)) return null;
  const open = relations(library).filter((row) => row.status === 'proposed');

  // The offer is made on the newest save, and shown on every save it names: the same offer either way.
  const asking = open.find((row) => row.kind === 'combined' && (row.parent_item_id === itemId || row.child_item_id === itemId))?.parent_item_id;
  const asker = asking ? find(library, asking) : undefined;
  if (asker && !asker.hidden_in_areas) {
    const combine = open.filter((row) => row.kind === 'combined' && row.parent_item_id === asker.id);
    const others = combine.map((row) => row.child_item_id).filter((id) => {
      const other = find(library, id);
      return Boolean(other) && !other!.hidden_in_areas;
    });
    // From one of the named saves, the offer still has to name that save.
    if (others.length > 0 && (asker.id === itemId || others.includes(itemId))) return { kind: 'combined', itemId: asker.id, otherIds: others, title: combineTitle(others.length), reason: combine[0].reason, cta: 'Combine' };
  }

  const link = open.find((row) => row.kind === 'linked' && (row.parent_item_id === itemId || row.child_item_id === itemId));
  if (!link) return null;
  const save = find(library, link.parent_item_id);
  const chat = find(library, link.child_item_id);
  if (!save || !chat) return null;
  const title = itemId === save.id ? linkTitle(chat.captured_at, timeZone) : linkTitleFromChat(save.title);
  return { kind: 'linked', itemId: save.id, otherIds: [chat.id], title, reason: link.reason, cta: 'Link' };
}

/** The saves an offer is about, seen from the one being read: every other save in it, oldest first. */
export function proposalSaves(library: Library, proposal: Pick<Proposal, 'itemId' | 'otherIds'>, readingId: string): ItemRow[] {
  return [proposal.itemId, ...proposal.otherIds]
    .filter((id) => id !== readingId)
    .map((id) => find(library, id))
    .filter((item): item is ItemRow => Boolean(item))
    .sort((a, b) => a.captured_at.localeCompare(b.captured_at));
}

/** The proposal as one line on the save's row. Only the save that asks says it: a chat's row stays quiet. */
export function rowHint(library: Library, itemId: string, timeZone: string): string | null {
  const proposal = proposalFor(library, itemId, timeZone);
  return proposal && proposal.itemId === itemId ? proposal.title : null;
}

/**
 * A guide lists the save its offer was on, and that offer names the guide's other sources. The
 * offer's own save lists no such thing, which is how the two are told apart.
 */
function isGuide(library: Library, id: string): boolean {
  const accepted = relations(library).filter((row) => row.kind === 'combined' && row.status === 'accepted');
  const sources = accepted.filter((row) => row.parent_item_id === id).map((row) => row.child_item_id);
  return accepted.some((row) => sources.includes(row.parent_item_id) && sources.includes(row.child_item_id));
}

function guides(library: Library, itemId: string): ItemRow[] {
  return relations(library)
    .filter((row) => row.kind === 'combined' && row.status === 'accepted' && row.child_item_id === itemId && isGuide(library, row.parent_item_id))
    .map((row) => find(library, row.parent_item_id))
    .filter((item): item is ItemRow => Boolean(item));
}

/** The guide being written from this save right now, or null. */
export function combiningGuide(library: Library, itemId: string): string | null {
  return guides(library, itemId).find((guide) => guide.status !== 'ready' && guide.status !== 'failed')?.id ?? null;
}

/** The finished guide this save went into, or null. */
export function guideOf(library: Library, itemId: string): string | null {
  return guides(library, itemId).find((guide) => guide.status === 'ready')?.id ?? null;
}

/** The sources of a guide, oldest first: empty for any other save. */
export function guideSources(library: Library, guideId: string): ItemRow[] {
  if (!isGuide(library, guideId)) return [];
  return relations(library)
    .filter((row) => row.kind === 'combined' && row.status === 'accepted' && row.parent_item_id === guideId)
    .map((row) => find(library, row.child_item_id))
    .filter((item): item is ItemRow => Boolean(item))
    .sort((a, b) => a.captured_at.localeCompare(b.captured_at));
}

/** The AI chats linked to a save, once the link was accepted. */
export function linkedChats(library: Library, itemId: string): ItemRow[] {
  return relations(library)
    .filter((row) => row.kind === 'linked' && row.status === 'accepted' && row.parent_item_id === itemId)
    .map((row) => find(library, row.child_item_id))
    .filter((item): item is ItemRow => Boolean(item));
}

/** The accepted link between two saves, in either order: what Undo on "Linked" takes back. */
export function linkBetween(library: Library, a: string, b: string): RelationRow | null {
  return relations(library).find((row) => row.kind === 'linked' && ((row.parent_item_id === a && row.child_item_id === b) || (row.parent_item_id === b && row.child_item_id === a))) ?? null;
}

/** The open rows of a proposal: what "Not now" turns down. */
export function proposalRows(library: Library, proposal: Pick<Proposal, 'kind' | 'itemId' | 'otherIds'>): RelationRow[] {
  return relations(library).filter((row) => row.kind === proposal.kind && row.status === 'proposed' && row.parent_item_id === proposal.itemId && (proposal.kind === 'combined' || proposal.otherIds.includes(row.child_item_id)));
}

const RELATED_ENOUGH = 2;

/**
 * Related, at the foot of a save: what Scribe found nearest, in its order. When it found fewer
 * than two, saves from the same Area fill the list up to four. Only saves that can be opened are shown.
 */
export function orderRelated(library: Library, itemId: string, ids: readonly string[] | null, limit = 4): ItemRow[] {
  const found: ItemRow[] = [];
  for (const id of ids ?? []) {
    const item = find(library, id);
    if (item && item.id !== itemId && item.status === 'ready' && !item.hidden_in_areas && !found.includes(item)) found.push(item);
  }
  // Two that are really about the same thing are better than four that share a folder.
  if (found.length < RELATED_ENOUGH) for (const item of relatedItems(library, itemId, limit + found.length)) if (!found.includes(item)) found.push(item);
  return found.slice(0, limit);
}

export function setRelationStatus(library: Library, ids: readonly string[], status: RelationRow['status']): Library {
  return { ...library, relations: relations(library).map((row) => (ids.includes(row.id) ? { ...row, status } : row)) };
}
