// The bar on an opened save (M12): its view tabs, what choosing one does, what the "…" menu
// offers, what Share hands over, and when a headline is saved. Pure, so it is tested without a phone.
import type { IconName } from '@/components/icon';
import { canEdit } from '@/lib/edit-logic';
import { availableViews, openView, viewLabel, type SaveDetail, type SaveView } from '@/lib/save-logic';

export const VIEW_ICONS: Record<SaveView, IconName> = { article: 'doc', list: 'list', thread: 'chat', event: 'calendar', media_only: 'photo', transcript: 'note', map: 'map', follow_along: 'steps', deck: 'slides' };

/** This many tabs sit beside the three buttons on the narrowest phone. More than that scroll sideways. */
export const TABS_THAT_FIT = 3;

export type BarTab = { view: SaveView; label: string; icon: IconName; selected: boolean };

/** One tab for each view the save has, in the order `availableViews` lists them. A save with one view has none. */
export function barTabs(views: readonly SaveView[], shown: SaveView): { tabs: BarTab[]; scrolls: boolean } {
  if (views.length < 2) return { tabs: [], scrolls: false };
  return { tabs: views.map((view) => ({ view, label: viewLabel(view), icon: VIEW_ICONS[view], selected: view === shown })), scrolls: views.length > TABS_THAT_FIT };
}

/** The view on screen: the tab chosen on this visit when the save can show it, else the view it opens in. */
export function shownView(detail: SaveDetail, override: SaveView | null): SaveView {
  return override && availableViews(detail).includes(override) ? override : openView(detail);
}

/** What a change of view does: `override` is the view for this visit, `write` the view to store (with its correction), or null to store nothing. */
export type ViewChange = { override: SaveView | null; write: SaveView | null };

/** A tab is for this visit only. Nothing is stored and nothing is learned from it. */
export const chooseTab = (view: SaveView): ViewChange => ({ override: view, write: null });

/** "Make this the default": the one thing that stores the view the save opens in. */
export function makeDefault(detail: SaveDetail, shown: SaveView): ViewChange {
  const can = availableViews(detail).includes(shown);
  // The view on screen stays chosen for the visit. Letting go of it here would show the old
  // default until the stored view arrives a moment later, and the page would be drawn twice.
  return { override: can ? shown : null, write: can && shown !== openView(detail) ? shown : null };
}

/**
 * Which edges of the tab row fade: the side that has tabs past it. `x` is how far the row is
 * scrolled, `content` the width of all the tabs, `width` the width that shows.
 */
export function tabFade({ x, content, width }: { x: number; content: number; width: number }): { left: boolean; right: boolean } {
  const SLACK = 2;
  const room = content - width;
  if (room <= SLACK) return { left: false, right: false };
  return { left: x > SLACK, right: x < room - SLACK };
}

/** Where a tab is in the row: from its start, and how wide. */
export type TabFrame = { x: number; width: number };
/** How much of a tab at a cut edge shows: enough of its icon to read as a tab under the fade. */
const PEEK = 0.6;
const cutThrough = (frame: TabFrame) => frame.x + PEEK * frame.width;

/**
 * How wide the tab row is drawn when it starts `start` points along and its tabs do not all fit
 * in `room`, or null when they do. The row is cut through a tab, PEEK of the way in, so that its
 * icon fades out at the edge. Cut where the room happened to end, it could end in the space before
 * a tab's icon, and then nothing showed that there were more (seen on the Mac, M12 V13). When too
 * little of the first tab past the edge would show, the cut goes through the tab before it. The
 * chosen tab (`chosen`, its place in `frames`) is never cut: its name is always whole.
 */
export function tabWindow(frames: readonly TabFrame[], room: number, chosen: number, start = 0): number | null {
  const last = frames[frames.length - 1];
  if (!last || !(room > 0)) return null;
  const content = last.x + last.width;
  if (content <= room + 2) return null;
  const end = start + room;
  if (content <= end + 2) return content - start;
  const first = frames.findIndex((frame) => frame.x + frame.width > end);
  if (first === chosen) return room;
  if (cutThrough(frames[first]) <= end) return cutThrough(frames[first]) - start;
  const before = first - 1;
  return before >= 0 && before !== chosen && cutThrough(frames[before]) > start ? cutThrough(frames[before]) - start : room;
}

/**
 * How far along the row starts: at the beginning, unless the chosen tab would not be whole there
 * (a save opened on a tab far along, or a tab chosen after the row was swiped). Then it starts
 * where the tab before the chosen one shows PEEK of itself, fading at the left edge.
 */
export function tabStart(frames: readonly TabFrame[], chosen: number, room: number): number {
  const tab = frames[chosen];
  const window = tabWindow(frames, room, chosen);
  if (window === null || !tab || chosen === 0 || tab.x + tab.width <= window) return 0;
  const before = frames[chosen - 1];
  return before.x + (1 - PEEK) * before.width;
}

// ---------------------------------------------------------------- the "…" menu

export type MenuId = 'original' | 'context' | 'add' | 'edit' | 'default' | 'rewrite' | 'delete';
export type MenuEntry = { id: MenuId; label: string; icon: IconName; destructive?: boolean };

/**
 * `page`: the save is itself a page of another save (it was combined, or added to one). It can be
 * read and its own words edited, but nothing that would write it again, add to it or delete it
 * is offered: the save it is in was written from it, and is the one to change.
 */
export type MenuOptions = { page?: boolean };
type MenuRule = { id: MenuId; icon: IconName; destructive?: boolean; label: (detail: SaveDetail) => string; offered: (detail: SaveDetail, shown: SaveView, options: MenuOptions) => boolean };

/**
 * What Scribe reads rather than what the person wrote: a picture, a link, a document. A line about
 * why it was saved steers that read, so the menu offers one. This is not the review card's rule
 * (`asksContext`, links only since M13): the card comes after a compose sheet that already asked,
 * the opened save is where a note is added or changed later.
 */
export const takesContext = (type: SaveDetail['item']['type']) => type !== 'note' && type !== 'chat' && type !== 'recording';

/** A save whose words can be changed now: read, and not being written again. */
const settled = (detail: SaveDetail) => detail.item.status === 'ready' && !detail.item.rewriting;

/**
 * Every entry of the "…" menu, in the order it is shown. To add one, add a line here and its
 * action in `SaveMenu`'s caller (`save-screen.tsx`).
 */
export const MENU: readonly MenuRule[] = [
  { id: 'original', icon: 'out', label: () => 'Open original', offered: () => true },
  // A typed note, a chat and a recording are already the person's own words, so no note is asked for; one that is there can still be changed.
  { id: 'context', icon: 'note', label: (detail) => (detail.item.context_note?.trim() ? 'Edit context' : 'Add context'), offered: (detail, _shown, options) => !options.page && settled(detail) && (takesContext(detail.item.type) || Boolean(detail.item.context_note?.trim())) },
  // Anything read can be added to (M14): a photo, a PDF, a note or a voice note joins it. Not a save that is a page of another: the save it is in is the one to add to.
  { id: 'add', icon: 'plus', label: () => 'Add to this save', offered: (detail, _shown, options) => settled(detail) && !options.page },
  { id: 'edit', icon: 'pencil', label: () => 'Edit', offered: (detail, shown) => canEdit(detail, shown) },
  // Not the slides of a lecture (M14): a recording always opens on its transcript, so the choice would not last.
  { id: 'default', icon: 'tick', label: () => 'Make this the default', offered: (detail, shown) => makeDefault(detail, shown).write !== null && !(shown === 'deck' && detail.item.type === 'recording') },
  { id: 'rewrite', icon: 'refresh', label: () => 'Rewrite from the original', offered: (detail, _shown, options) => !options.page && settled(detail) && detail.item.text_edited },
  { id: 'delete', icon: 'trash', destructive: true, label: () => 'Delete', offered: (_detail, _shown, options) => !options.page },
];

/** The entries this save offers on the view that is on screen. */
export function menuEntries(detail: SaveDetail, shown: SaveView, options: MenuOptions = {}): MenuEntry[] {
  return MENU.filter((rule) => rule.offered(detail, shown, options)).map((rule) => ({ id: rule.id, label: rule.label(detail), icon: rule.icon, ...(rule.destructive ? { destructive: true } : {}) }));
}

// ---------------------------------------------------------------- share and the headline

/** What Share hands to the system: the headline, the summary line and the link, a blank line between. */
export function shareMessage(item: { title: string | null; dek: string | null; source_url: string | null }): string {
  return [item.title, item.dek, item.source_url].filter(Boolean).join('\n\n');
}

/** The headline to save, as one line, or null when it was emptied or not changed. */
export function headlineChange(current: string | null, draft: string): string | null {
  const clean = draft.replace(/\s+/g, ' ').trim();
  return clean && clean !== (current ?? '').replace(/\s+/g, ' ').trim() ? clean : null;
}
