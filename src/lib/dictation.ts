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
};

/** Starts listening. The returned function stops it and lets the last words arrive. */
export function startDictation({ onText, onEnd }: Handlers): () => void {
  if (E2E) {
    const words = E2E_PHRASE.split(' ');
    let said = 0;
    const timer = setInterval(() => {
      said += 1;
      onText(words.slice(0, said).join(' '));
      if (said >= words.length) clearInterval(timer);
    }, 150);
    return () => {
      clearInterval(timer);
      onText(E2E_PHRASE);
      onEnd();
    };
  }

  // The recogniser reports the sentence it is on; finished sentences are kept here.
  let settled = '';
  let over = false;
  const join = (more: string) => [settled, more.trim()].filter(Boolean).join(' ');
  const subscriptions = [
    Speech.addListener('result', (event) => {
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
  return () => {
    if (over) return;
    try {
      Speech.stop();
    } catch {
      finish();
    }
  };
}
