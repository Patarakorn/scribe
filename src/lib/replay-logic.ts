// Playing a recording back (PRD 8.4). The audio is kept as the segments it was recorded in, so
// the player moves through them one after another. Pure, so it is tested without a phone.
import { shortDate } from '@scribe/shared/dates';
import type { ItemType } from '@scribe/shared/items';
import { clockLabel } from '@scribe/shared/links';

/** One segment's audio. `path` is null once the file is gone, or was never there. */
export type Clip = { ord: number; t_start: number; t_end: number; overlap: number; path: string | null };
export type Spot = { index: number; offset: number };

const round = (seconds: number) => Math.round(seconds * 1000) / 1000;
const inOrder = (clips: readonly Clip[]) => [...clips].sort((a, b) => a.ord - b.ord);

/**
 * The segment that holds a moment and how far into it. Where two overlap it is the later one, so
 * playing on from there repeats nothing. Where there is no audio it is the next audio there is.
 */
export function locate(clips: readonly Clip[], seconds: number): Spot | null {
  const sorted = inOrder(clips);
  const playable = sorted.map((clip, index) => ({ clip, index })).filter((entry) => entry.clip.path !== null);
  if (playable.length === 0) return null;
  const at = Math.max(0, seconds);
  for (let k = playable.length - 1; k >= 0; k--) {
    const { clip, index } = playable[k];
    if (at >= clip.t_start && at < clip.t_end) return { index, offset: round(at - clip.t_start) };
  }
  const later = playable.find((entry) => entry.clip.t_start > at);
  if (later) return { index: later.index, offset: 0 };
  const last = playable[playable.length - 1];
  return { index: last.index, offset: round(last.clip.t_end - last.clip.t_start) };
}

/** Where to go on when a segment ends: past what the one before already played. */
export function nextClip(clips: readonly Clip[], index: number): Spot | null {
  const sorted = inOrder(clips);
  for (let next = index + 1; next < sorted.length; next++) {
    if (sorted[next].path === null) continue;
    return { index: next, offset: next === index + 1 ? sorted[next].overlap : 0 };
  }
  return null;
}

/** The clips in the order `locate` and `nextClip` count them. */
export const orderedClips = (clips: readonly Clip[]): Clip[] => inOrder(clips);

export function totalSeconds(clips: readonly Clip[], duration: number | null | undefined): number {
  if (duration) return duration;
  return Math.floor(clips.reduce((latest, clip) => Math.max(latest, clip.t_end), 0));
}

export type AudioState = 'kept' | 'gone' | 'none';

/** Whether a save has audio to play: kept until it is given a day to go, then only the transcript (PRD 8.4, M10). */
export function audioState(item: { type: ItemType; audio_delete_after: string | null; audio_deleted_at: string | null }, hasAudio: boolean, now: Date): AudioState {
  if (item.type !== 'recording') return 'none';
  if (item.audio_deleted_at || !hasAudio) return 'gone';
  if (item.audio_delete_after && new Date(item.audio_delete_after).getTime() <= now.getTime()) return 'gone';
  return 'kept';
}

export const deleteLabel = (deleteAfter: string, timeZone: string): string => `Audio is deleted on ${shortDate(new Date(deleteAfter), timeZone)}`;
export const TRANSCRIPT_ONLY = 'Transcript only';
export const RETRANSCRIBE = 'Transcribe again';
export const RETRANSCRIBE_TOAST = 'Transcribing again. This takes a few minutes.';
/** The recording is being written for another reason (something was just added to it): nothing was started. */
export const RETRANSCRIBE_BUSY = 'Scribe is still writing this recording. Try again in a moment.';

export const barClock = (position: number, total: number): string => `${clockLabel(Math.floor(Math.max(0, position)))} / ${clockLabel(Math.floor(total))}`;

/** The banner on a recording that was cut short by a crash. */
export const recoveredLabel = (seconds: number | null | undefined): string | null => (seconds ? `Recovered up to ${clockLabel(seconds)}.` : null);
