import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { useEffect, useMemo, useSyncExternalStore } from 'react';

import { locate, nextClip, orderedClips, totalSeconds, type Clip, type Spot } from '@/lib/replay-logic';
import { signedUrl } from '@/lib/signed-url';

// A recording played back (PRD 8.4). The audio is kept as the segments it was recorded in, so this
// plays one file after another and reports one clock for the whole recording. Which file holds
// which moment is decided in replay-logic.

export type ReplayState = {
  /** The person asked for sound, whether or not it has started. */
  playing: boolean;
  /** Seconds into the whole recording. */
  position: number;
  /** Something has been played since the save was opened. */
  started: boolean;
  failed: boolean;
};

export type Replay = {
  total: number;
  subscribe: (listener: () => void) => () => void;
  state: () => ReplayState;
  playAt: (seconds: number) => void;
  toggle: () => void;
  pause: () => void;
  dispose: () => void;
};

const START: ReplayState = { playing: false, position: 0, started: false, failed: false };
/** How often a file that is loading is asked whether it is ready, beside its own reports. */
const READY_POLL_MS = 120;

export function createReplay(clips: readonly Clip[], duration: number | null): Replay {
  const sorted = orderedClips(clips);
  const total = totalSeconds(sorted, duration);
  const listeners = new Set<() => void>();
  let state = START;
  let player: AudioPlayer | null = null;
  let stopListening: (() => void) | null = null;
  /** Each load has a number; a file that arrives after another was asked for is dropped. */
  let round = 0;
  let index = -1;
  let session = false;

  const set = (next: Partial<ReplayState>) => {
    state = { ...state, ...next };
    listeners.forEach((listener) => listener());
  };

  const drop = () => {
    stopListening?.();
    stopListening = null;
    try {
      player?.pause();
      player?.remove();
    } catch {
      // The player was already gone.
    }
    player = null;
  };

  const load = async (spot: Spot) => {
    const mine = ++round;
    drop();
    index = spot.index;
    const clip = sorted[index];
    set({ playing: true, started: true, failed: false, position: Math.min(total, clip.t_start + spot.offset) });
    if (!session) {
      session = true;
      // Sound plays with the ring switch on silent, as the person pressed Play.
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false, interruptionMode: 'doNotMix' }).catch(() => undefined);
    }
    const uri = clip.path ? await signedUrl('audio', clip.path) : null;
    if (mine !== round) return;
    if (!uri) return set({ playing: false, failed: true });

    const next = createAudioPlayer({ uri }, { updateInterval: 250 });
    player = next;
    let begun = false;
    const begin = () => {
      if (begun || mine !== round) return;
      begun = true;
      void (async () => {
        if (spot.offset > 0) await next.seekTo(spot.offset).catch(() => undefined);
        if (mine === round && state.playing) next.play();
      })();
    };
    const listening = next.addListener('playbackStatusUpdate', (status) => {
      if (mine !== round) return;
      if (!begun) {
        if (status.isLoaded) begin();
        return;
      }
      if (status.didJustFinish) {
        const after = nextClip(sorted, index);
        if (after) void load(after);
        else {
          drop();
          set({ playing: false, position: total });
        }
        return;
      }
      set({ position: Math.min(total, clip.t_start + status.currentTime) });
    });
    const poll = setInterval(() => {
      if (begun || mine !== round) return clearInterval(poll);
      if (next.isLoaded) begin();
    }, READY_POLL_MS);
    stopListening = () => {
      clearInterval(poll);
      listening.remove();
    };
  };

  const playAt = (seconds: number) => {
    const spot = locate(sorted, seconds);
    if (spot) void load(spot);
  };

  return {
    total,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    state: () => state,
    playAt,
    toggle() {
      if (state.playing) {
        player?.pause();
        set({ playing: false });
      } else if (player && state.position < total) {
        set({ playing: true });
        player.play();
      } else {
        // Nothing is loaded yet, or it played to the end: from where the clock stands, or from the start.
        playAt(state.position >= total ? 0 : state.position);
      }
    },
    pause() {
      if (!state.playing) return;
      player?.pause();
      set({ playing: false });
    },
    dispose() {
      round++;
      drop();
      listeners.clear();
    },
  };
}

/** One recording's audio for as long as its save is open. Null when there is nothing to play. */
export function useReplay(clips: readonly Clip[], duration: number | null, enabled: boolean): (ReplayState & Pick<Replay, 'total' | 'playAt' | 'toggle' | 'pause'>) | null {
  const signature = enabled ? clips.map((clip) => `${clip.ord}:${clip.path}:${clip.t_start}:${clip.t_end}:${clip.overlap}`).join('|') : '';
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the signature says when the audio itself changed
  const replay = useMemo(() => (signature ? createReplay(clips, duration) : null), [signature, duration]);
  useEffect(() => () => replay?.dispose(), [replay]);
  const state = useSyncExternalStore(replay?.subscribe ?? idle, replay?.state ?? atStart);
  return replay ? { ...state, total: replay.total, playAt: replay.playAt, toggle: replay.toggle, pause: replay.pause } : null;
}

const idle = () => () => undefined;
const atStart = () => START;
