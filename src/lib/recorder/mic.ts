import { AudioModule, AudioQuality, IOSOutputFormat, setAudioModeAsync, type RecordingOptions } from 'expo-audio';
import { Directory, File, Paths } from 'expo-file-system';

/**
 * The microphone, one file per segment.
 *
 * Each open file is its own recorder, and two can be open at once: the next segment's recorder
 * starts a moment before the current one stops, so the two files overlap and no speech falls
 * between them (PRD 8.2). The overlap is taken out again when the transcript is stitched.
 *
 * iOS pauses every recorder for a phone call or Siri and resumes them afterwards. It tells
 * JavaScript nothing about either, so the engine watches `status()`: time passes and the file
 * does not grow.
 */

/** Mono AAC at 64 kbit/s: about 29 MB an hour (PRD 8.4). */
const OPTIONS: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 44100,
  numberOfChannels: 1,
  bitRate: 64000,
  isMeteringEnabled: true,
  directory: 'document',
  ios: { outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.HIGH },
  android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
  web: { mimeType: 'audio/mp4', bitsPerSecond: 64000 },
};

export const SEGMENT_EXTENSION = OPTIONS.extension;

export type MicStatus = {
  /** False while paused, by the person or by iOS. */
  recording: boolean;
  /** Loudness of the newest file, 0 (silence) to 1. */
  level: number;
  /** How much the newest file holds. */
  seconds: number;
};

export type Mic = {
  /** Starts a new file and returns its name in the recordings folder. Any file already open keeps recording. */
  open(name: string): Promise<string>;
  /** Closes the oldest open file and returns how many seconds it holds, or null when none is open. */
  close(): Promise<number | null>;
  pause(): void;
  resume(): void;
  status(): MicStatus;
  /** How much the oldest open file holds. */
  oldestSeconds(): number;
  /** How many files are open. */
  count(): number;
  /** Test builds only: takes the microphone away for a while, as a phone call does. */
  interrupt?(seconds: number): void;
};

type Recorder = InstanceType<typeof AudioModule.AudioRecorder>;

/** Where expo-audio writes: a folder of its own in the app's documents. */
const recordings = () => new Directory(Paths.document, 'ExpoAudio');

/** A segment's file, from the name kept in the journal. The folder's address changes between installs; the name does not. */
export function recordingFile(name: string): File {
  return new File(recordings(), name);
}

export function deleteRecordingFiles(names: readonly string[]) {
  for (const name of names) {
    try {
      const file = recordingFile(name);
      if (file.exists) file.delete();
    } catch {
      // A file that will not delete is only wasted space.
    }
  }
}

/** Account deletion: every recording still on this phone. */
export function deleteAllRecordings() {
  try {
    const dir = recordings();
    if (dir.exists) dir.delete();
  } catch {
    // A folder that will not delete is only wasted space.
  }
}

/**
 * Decibels (−160 to 0) to a bar height. A quiet room reads about −45 on an iPhone and −30 on a
 * Mac's microphone, speech −25 to −5; squaring keeps the room low and lets a voice stand out.
 */
export function levelOf(decibels: number | undefined): number {
  if (decibels === undefined || !Number.isFinite(decibels)) return 0;
  const linear = Math.min(1, Math.max(0, (decibels + 50) / 45));
  return linear * linear;
}

/** Lets this app record, also from the background and with the ring switch on silent. */
export async function prepareSession(): Promise<void> {
  await setAudioModeAsync({
    allowsRecording: true,
    allowsBackgroundRecording: true,
    playsInSilentMode: true,
    shouldPlayInBackground: true,
    interruptionMode: 'doNotMix',
  });
}

/** Gives the speaker back to other apps once nothing records. */
export async function releaseSession(): Promise<void> {
  await setAudioModeAsync({ allowsRecording: false, allowsBackgroundRecording: false });
}

const baseName = (url: string | null | undefined, fallback: string) => decodeURIComponent((url ?? '').split('/').pop() || fallback);

export function createMic(): Mic {
  const open: Recorder[] = [];
  const seconds = (recorder: Recorder | undefined) => (recorder ? Math.max(0, recorder.getStatus().durationMillis) / 1000 : 0);

  return {
    async open(name) {
      // eslint-disable-next-line import/namespace -- the class hangs off the native module, which the rule cannot read
      const recorder = new AudioModule.AudioRecorder({});
      await recorder.prepareToRecordAsync({ ...OPTIONS, fileName: name });
      recorder.record();
      open.push(recorder);
      return baseName(recorder.getStatus().url, `${name}${OPTIONS.extension}`);
    },

    async close() {
      const recorder = open.shift();
      if (!recorder) return null;
      const held = seconds(recorder);
      try {
        await recorder.stop();
      } finally {
        recorder.release();
      }
      return held;
    },

    pause() {
      for (const recorder of open) recorder.pause();
    },

    resume() {
      for (const recorder of open) {
        try {
          if (!recorder.getStatus().isRecording) recorder.record();
        } catch {
          // Still taken by a call: the engine asks again.
        }
      }
    },

    status() {
      const newest = open[open.length - 1];
      if (!newest) return { recording: false, level: 0, seconds: 0 };
      const status = newest.getStatus();
      return { recording: status.isRecording, level: levelOf(status.metering), seconds: Math.max(0, status.durationMillis) / 1000 };
    },

    oldestSeconds: () => seconds(open[0]),
    count: () => open.length,
  };
}

/**
 * Test builds: a microphone that hears nothing. Each segment is a copy of one stored clip, and
 * time is the phone's clock. Maestro cannot speak, a simulator's first real recording can take a
 * minute to start, and the stand-in model writes the same lines whatever the audio holds.
 */
export function createStandInMic(clip: () => Promise<string>): Mic {
  type Tape = { ms: number; since: number | null };
  const open: Tape[] = [];
  let taken = false;
  const length = (tape: Tape | undefined) => (tape ? tape.ms + (tape.since === null ? 0 : Date.now() - tape.since) : 0);
  const pause = () => {
    for (const tape of open) {
      tape.ms = length(tape);
      tape.since = null;
    }
  };
  const resume = () => {
    if (taken) return;
    for (const tape of open) tape.since ??= Date.now();
  };

  return {
    async open(name) {
      const file = `${name}${OPTIONS.extension}`;
      recordings().create({ intermediates: true, idempotent: true });
      const target = recordingFile(file);
      if (target.exists) target.delete();
      new File(await clip()).copy(target);
      open.push({ ms: 0, since: taken ? null : Date.now() });
      return file;
    },
    async close() {
      const tape = open.shift();
      return tape ? length(tape) / 1000 : null;
    },
    pause,
    resume,
    status() {
      const newest = open[open.length - 1];
      if (!newest) return { recording: false, level: 0, seconds: 0 };
      const recording = newest.since !== null;
      return { recording, level: recording ? 0.3 + 0.5 * Math.abs(Math.sin(Date.now() / 170) * Math.cos(Date.now() / 610)) : 0, seconds: length(newest) / 1000 };
    },
    oldestSeconds: () => length(open[0]) / 1000,
    count: () => open.length,
    interrupt(seconds) {
      taken = true;
      pause();
      setTimeout(() => {
        taken = false;
        resume();
      }, seconds * 1000);
    },
  };
}
