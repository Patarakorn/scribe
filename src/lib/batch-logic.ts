// The card for several pictures saved together (PRD 6.2): one card, a count, and a way to move each save.
import type { CaptureType } from '@scribe/shared/items';
import type { AreaRef } from '@scribe/shared/triage';

export const BATCH_DISMISS_MS = 10_000;
export const BATCH_RECOLLAPSE_MS = 6000;

export type BatchNoun = 'screenshots' | 'photos' | 'files';

/** Files when a PDF is among them (as the compose sheet says), screenshots only when every picture is one. */
export function batchNoun(types: readonly CaptureType[]): BatchNoun {
  if (types.some((type) => type === 'document')) return 'files';
  return types.every((type) => type === 'screenshot') ? 'screenshots' : 'photos';
}

export function batchTitle(count: number, noun: BatchNoun, offline: boolean): string {
  return `${offline ? 'Saved on this iPhone: ' : 'Saved '}${count} ${noun}`;
}

export function removedMessage(count: number, noun: BatchNoun): string {
  return `Removed ${count} ${noun}`;
}

/** "4 in Fun, 2 in School". `rows` holds each save's Areas; a save is counted under its first. */
export function batchSubtitle(rows: readonly (readonly string[])[], areas: readonly AreaRef[], offline: boolean): string {
  if (offline) return 'Will send when you’re back online';
  const counts = new Map<string, number>();
  for (const areaIds of rows) {
    const first = areaIds[0];
    if (first && areas.some((area) => area.id === first)) counts.set(first, (counts.get(first) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id, count]) => `${count} in ${areas.find((area) => area.id === id)!.name}`)
    .join(', ');
}

/** The first three pictures, each tucked 16 pt under the one before. */
export function batchStack(uris: readonly string[]): { uri: string; offset: number }[] {
  return uris.slice(0, 3).map((uri, index) => ({ uri, offset: index === 0 ? 0 : -16 }));
}

/** Chips on an open row: the save's own Area first. A tap moves the save to that one Area. */
export function batchChips(areaIds: readonly string[], areas: readonly AreaRef[]): { areaId: string; label: string; on: boolean }[] {
  const on = (id: string) => areaIds.includes(id);
  return areas
    .map((area, index) => ({ area, index }))
    .sort((a, b) => Number(on(b.area.id)) - Number(on(a.area.id)) || a.index - b.index)
    .map(({ area }) => ({ areaId: area.id, label: `${area.emoji} ${area.name}`, on: on(area.id) }));
}

/** How long until the card leaves by itself: never while open; six seconds after being closed again. */
export function batchDismissAfter(state: { open: boolean; reopened: boolean; held: boolean }): number | null {
  if (state.open) return null;
  if (state.reopened) return BATCH_RECOLLAPSE_MS;
  return state.held ? null : BATCH_DISMISS_MS;
}
