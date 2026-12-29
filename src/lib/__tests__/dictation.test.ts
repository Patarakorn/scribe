// Dictating into Ask (PRD 3.4): what is heard reaches the field, and nothing arrives after a send.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (event: { results: { transcript: string }[]; isFinal: boolean }) => void;
const speech = vi.hoisted(() => {
  const listeners: Record<string, ((event: never) => void)[]> = {};
  return {
    listeners,
    emit: (name: string, event?: unknown) => [...(listeners[name] ?? [])].forEach((listener) => listener(event as never)),
    start: vi.fn(),
    stop: vi.fn(),
    abort: vi.fn(),
  };
});

vi.mock('@/lib/env', () => ({ E2E: false }));
vi.mock('expo-speech-recognition', () => ({
  ExpoSpeechRecognitionModule: {
    start: speech.start,
    stop: speech.stop,
    abort: speech.abort,
    addListener: (name: string, listener: Listener) => {
      (speech.listeners[name] ??= []).push(listener as never);
      return { remove: () => (speech.listeners[name] = speech.listeners[name].filter((known) => known !== (listener as never))) };
    },
  },
}));

import { startDictation } from '@/lib/dictation';

const heard = (transcript: string, isFinal = false) => speech.emit('result', { results: [{ transcript }], isFinal });

describe('dictation', () => {
  beforeEach(() => {
    for (const name of Object.keys(speech.listeners)) delete speech.listeners[name];
    vi.clearAllMocks();
  });

  it('passes on what is heard, sentence after sentence', () => {
    const onText = vi.fn();
    startDictation({ onText, onEnd: vi.fn() });
    heard('where should');
    heard('Where should I eat.', true);
    heard('in Tokyo');
    expect(onText.mock.calls.map(([text]) => text)).toEqual(['where should', 'Where should I eat.', 'Where should I eat. in Tokyo']);
  });

  it('lets the last words arrive after a plain stop', () => {
    const onText = vi.fn();
    const onEnd = vi.fn();
    const dictation = startDictation({ onText, onEnd });
    dictation.stop();
    expect(speech.stop).toHaveBeenCalled();
    heard('the last words', true);
    speech.emit('end');
    expect(onText).toHaveBeenLastCalledWith('the last words');
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('hears nothing more once it is discarded: a question that was sent does not come back (M10)', () => {
    const onText = vi.fn();
    const onEnd = vi.fn();
    const dictation = startDictation({ onText, onEnd });
    heard('could you provide more');
    dictation.discard();
    expect(speech.abort).toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
    heard('Could you provide more details about it?', true);
    speech.emit('end');
    expect(onText).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});
