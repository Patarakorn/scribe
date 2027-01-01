import { ExpoSpeechRecognitionModule as Speech } from 'expo-speech-recognition';

import { E2E } from '@/lib/env';

// Dictating a question (PRD 3.4): the phone's own speech recognition writes into the composer.
// Recognition must run on the phone. Where the phone cannot do that for its language, dictation
// is not offered, so what is said never goes to a recognition server.

export type DictationAccess = 'granted' | 'ask' | 'denied' | 'unavailable';

/** What a test build "hears": a simulator has no microphone to speak into. */
const E2E_PHRASE = 'my PM interview guide';

export async function dictationAccess(): Promise<DictationAccess> {
  if (E2E) return 'granted';
  try {
    if (!Speech.isRecognitionAvailable() || !Speech.supportsOnDeviceRecognition()) return 'unavailable';
    const now = await Speech.getPermissionsAsync();
    if (now.granted) return 'granted';
    return now.canAskAgain && now.status === 'undetermined' ? 'ask' : 'denied';
  } catch {
    return 'unavailable';
  }
}

/** Shows the system prompts for the microphone and speech recognition. True when both were given. */
export async function requestDictation(): Promise<boolean> {
  try {
    return (await Speech.requestPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

type Handlers = {
  /** Everything heard so far in this session. */
  onText: (text: string) => void;
  /** Listening is over: the person stopped it, went quiet, or it failed. */
  onEnd: () => void;
  /** What a test build hears instead of the Ask phrase (M18: the Reminder tile says a reminder). */
  testPhrase?: string;
};

export type Dictation = {
  /** Stops listening and lets the last words arrive. */
  stop: () => void;
  /**
   * Ends it at once and passes on nothing more. For a question that was sent while Scribe was
   * still listening: the recogniser's last result would otherwise write it back into the field.
   */
  discard: () => void;
};

/** Starts listening. */
export function startDictation({ onText, onEnd, testPhrase = E2E_PHRASE }: Handlers): Dictation {
  if (E2E) {
    const words = testPhrase.split(' ');
    let said = 0;
    let done = false;
    const timer = setInterval(() => {
      said += 1;
      onText(words.slice(0, said).join(' '));
      if (said >= words.length) clearInterval(timer);
    }, 150);
    const end = (last: boolean) => {
      if (done) return;
      done = true;
      clearInterval(timer);
      if (last) onText(testPhrase);
      onEnd();
    };
    return { stop: () => end(true), discard: () => end(false) };
  }

  // The recogniser reports the sentence it is on; finished sentences are kept here.
  let settled = '';
  let over = false;
  const join = (more: string) => [settled, more.trim()].filter(Boolean).join(' ');
  const subscriptions = [
    Speech.addListener('result', (event) => {
      if (over) return;
      const heard = event.results[0]?.transcript ?? '';
      if (event.isFinal) {
        settled = join(heard);
        onText(settled);
      } else {
        onText(join(heard));
      }
    }),
    Speech.addListener('error', () => finish()),
    Speech.addListener('end', () => finish()),
  ];
  function finish() {
    if (over) return;
    over = true;
    for (const subscription of subscriptions) subscription.remove();
    onEnd();
  }

  try {
    Speech.start({
      lang: Intl.DateTimeFormat().resolvedOptions().locale || 'en-US',
      interimResults: true,
      continuous: true,
      requiresOnDeviceRecognition: true,
      addsPunctuation: true,
    });
  } catch {
    finish();
  }
  return {
    stop: () => {
      if (over) return;
      try {
        Speech.stop();
      } catch {
        finish();
      }
    },
    discard: () => {
      if (over) return;
      // The listeners go first, so nothing the recogniser still has reaches the field.
      finish();
      try {
        Speech.abort();
      } catch {
        // Already stopped.
      }
    },
  };
}
