// One resolver (M11). A saved place is looked for on the phone in two places in the code: a
// save's own map and the Area and Places maps (`locateItemPlaces`), and the few places looked for
// before a question about what is near (`locatePendingPlaces`). Both go through `locateOnce`, so a
// place that is already located under another save takes that position without Maps being asked,
// and an answer from Maps is given to every row of the same real place that is still waiting.
// Pure: the table is reached through `LocateStore`, so this is tested without a phone.
import { placeLocation } from '@scribe/shared/places';

export type Located = { lat: number; lng: number; status: 'found' | 'approximate' };
export type WaitingPlace = { id: string; merge_id: string; name: string; neighborhood: string | null; address: string | null };
/** A row of the same real place, as far as its position goes. */
export type TwinRow = { id: string; lat: number | null; lng: number | null; geocode_status: string | null; user_edited?: boolean | null; created_at?: string | null };

export type LocateStore = {
  /** The other rows of the same real place (same merge_id) that the person has not removed. */
  located(place: WaitingPlace): Promise<readonly TwinRow[]>;
  /**
   * Writes to the row itself and, with `others`, to every row of the same real place that is
   * still waiting to be found. True when it was kept.
   */
  keep(place: WaitingPlace, patch: { lat?: number; lng?: number; geocode_status: string }, others: boolean): Promise<boolean>;
  /**
   * Writes a better answer to the row and to every row of the same real place that holds only a
   * guess (approximate, not placed by the person, not removed). True when it was kept.
   */
  better(place: WaitingPlace, patch: { lat: number; lng: number; geocode_status: string }): Promise<boolean>;
};

export type LocateResult = { found: Located | null; /** Maps was asked. */ asked: boolean; saved: boolean };

/**
 * Finds where one waiting place is. `ask` asks Maps (whichever resolver the caller uses); it is
 * not called when the real place already has a position. A place Maps cannot find is marked so,
 * and only that row: another save may name the place with an address that can be found.
 */
export async function locateOnce(place: WaitingPlace, store: LocateStore, ask: () => Promise<Located | null>): Promise<LocateResult> {
  const twin = placeLocation(await store.located(place).catch(() => []));
  if (twin) {
    const found: Located = { lat: twin.lat, lng: twin.lng, status: twin.geocode_status };
    return { found, asked: false, saved: await store.keep(place, { lat: found.lat, lng: found.lng, geocode_status: found.status }, false) };
  }
  const found = await ask().catch(() => null);
  const saved = found ? await store.keep(place, { lat: found.lat, lng: found.lng, geocode_status: found.status }, true) : await store.keep(place, { geocode_status: 'not_found' }, false);
  return { found, asked: true, saved };
}

/**
 * A second look at a place that was pinned by its neighbourhood with nothing to go by, once the
 * save's other places say where to look. The first guess went to every row of the real place, so
 * the better answer does too: rows of one place never end at two positions. Null when Maps has
 * nothing better, and then nothing is written.
 */
export async function lookAgain(place: WaitingPlace, store: LocateStore, ask: () => Promise<Located | null>): Promise<Located | null> {
  const found = await ask().catch(() => null);
  if (!found) return null;
  return (await store.better(place, { lat: found.lat, lng: found.lng, geocode_status: found.status })) ? found : null;
}
