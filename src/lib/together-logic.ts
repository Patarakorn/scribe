// Photos saved together (M13). Each photo is sent as its own capture, as before, and once the
// server has every one of them the phone asks for them to be combined into one save. The group
// is kept on the phone until that request has been answered, so it survives the app being closed
// and photos that were taken with no connection. When the server will not combine them, the
// group is kept a little longer: until the photos are saves of their own again, each with the
// context they shared. No React and nothing native here.
import type { CaptureRequest } from '@scribe/shared/capture';

export type Together = {
  /** The id of the one save the photos become. Made on the phone, so asking twice makes one. */
  guideId: string;
  /** The photos, in the order they were picked. */
  itemIds: string[];
  /** The context they share: the note of the save they become. */
  context: string;
  capturedAt: string;
  /**
   * The server will not combine these. The group is kept until it has been asked to make the
   * photos saves of their own again (`apart`), so they never stay hidden with the context lost.
   */
  refused?: true;
};

/**
 * True once no photo of the group is still on its way: each is created, uploaded, and the server
 * has been told its file is there (which is when it starts reading it). Created alone is not
 * enough: a slow upload would leave the save waiting for a picture the server does not have.
 * One that has left the outbox was sent in full, or refused for good: either way there is
 * nothing left to wait for, and the server combines what it has.
 */
export function togetherDue(group: Together, entries: readonly { id: string; created: boolean; uploaded: boolean; confirmed: boolean }[]): boolean {
  return !entries.some((entry) => group.itemIds.includes(entry.id) && !(entry.created && entry.uploaded && entry.confirmed));
}

/**
 * What the answer to the request means for the group kept on the phone. `done`: the photos are
 * one save, or the one photo that arrived is a save of its own. `drop`: the server will never
 * combine these (none of them arrived, or it refused), so asking again is no use. `keep`: there
 * was no connection or the server was busy, and the phone asks again.
 */
export function combineOutcome(sent: { ok: boolean; status?: number | null }): 'done' | 'drop' | 'keep' {
  if (sent.ok) return 'done';
  const status = sent.status ?? null;
  if (status === null || status === 401 || status === 408 || status === 425 || status === 429 || status >= 500) return 'keep';
  return 'drop';
}

/** The group a save belongs to: by the id of the one save, or of one of its photos. */
export function groupOf(groups: readonly Together[], id: string): Together | null {
  return groups.find((group) => group.guideId === id || group.itemIds.includes(id)) ?? null;
}

export function combineRequest(group: Together): Extract<CaptureRequest, { action: 'combine' }> {
  return { action: 'combine', id: group.guideId, item_ids: group.itemIds, note: group.context };
}

/** The same groups, with the one the server refused marked so. */
export function refuseGroup(groups: readonly Together[], guideId: string): Together[] {
  return groups.map((group) => (group.guideId === guideId ? { ...group, refused: true as const } : group));
}

/** What is sent for a group the server refused: its photos become saves of their own, each with the context. */
export function apartRequest(group: Together): Extract<CaptureRequest, { action: 'apart' }> {
  return { action: 'apart', item_ids: group.itemIds, note: group.context };
}

/** What the person is told when photos could not be saved as one. `released` is how many are saves of their own now. */
export function refusedMessage(released: number): { text: string; sub?: string } {
  const text = 'Couldn’t save those as one';
  if (released <= 0) return { text };
  return { text, sub: released === 1 ? 'The photo that arrived is its own save, with your context' : 'Each photo is its own save, with your context' };
}

const isGroup = (value: unknown): value is Together => {
  if (typeof value !== 'object' || value === null) return false;
  const group = value as Record<string, unknown>;
  return (
    typeof group.guideId === 'string' &&
    typeof group.context === 'string' &&
    typeof group.capturedAt === 'string' &&
    (group.refused === undefined || group.refused === true) &&
    Array.isArray(group.itemIds) &&
    group.itemIds.length > 0 &&
    group.itemIds.every((id) => typeof id === 'string')
  );
};

/** Reads the stored groups. Anything it cannot understand is left out. */
export function parseTogether(stored: string | null | undefined): Together[] {
  if (!stored) return [];
  try {
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed.filter(isGroup) : [];
  } catch {
    return [];
  }
}
