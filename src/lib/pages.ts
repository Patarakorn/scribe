import { type ApartResponse, MAX_COMBINE_ITEMS } from '@scribe/shared/capture';

import { callCapture } from '@/lib/capture-api';
import { pagesLeft } from '@/lib/save-logic';
import { supabase } from '@/lib/supabase';

// What a save lists as its pages, when the save is removed without them (M14).
//
// Delete in a save's menu takes the pages along (`deleteSave`). Two other things remove a
// recording only: Undo on the card after Stop, and a recording too short to keep. What was
// attached to it is the person's own photo or PDF, and is given back as a save of its own: the
// server makes it one once the recording is gone. If this request is lost (no connection, the
// app closed), the daily sweeper does the same.

let listener: ((released: number) => void) | null = null;

export const pages = {
  /** Told how many things became saves of their own when nobody else says it (a recording that was not kept). */
  listen(next: ((released: number) => void) | null) {
    listener = next;
  },

  /**
   * Call after the saves are removed on the server. Returns how many things were given back.
   * `tell`: say so through the listener, for a removal no screen is answering for.
   */
  async release(removed: readonly string[], options: { tell?: boolean } = {}): Promise<number> {
    if (removed.length === 0) return 0;
    const rows = await supabase.from('item_relations').select('child_item_id').in('parent_item_id', [...removed]).eq('kind', 'combined').eq('status', 'accepted').eq('in_guide', true);
    if (rows.error) return 0;
    const ids = pagesLeft(removed, rows.data as { child_item_id: string }[]);
    let released = 0;
    for (let at = 0; at < ids.length; at += MAX_COMBINE_ITEMS) {
      const sent = await callCapture<ApartResponse>({ action: 'apart', item_ids: ids.slice(at, at + MAX_COMBINE_ITEMS) });
      if (sent.ok) released += sent.data.released.length;
    }
    if (options.tell && released > 0) listener?.(released);
    return released;
  },
};
