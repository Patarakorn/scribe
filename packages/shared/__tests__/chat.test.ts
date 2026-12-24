import { describe, expect, it } from 'vitest';

import { bareUrl, parseChatTurns } from '../src/chat';

describe('parseChatTurns', () => {
  it('reads a ChatGPT paste', () => {
    const text = 'You said:\nHow should I scope agent permissions?\n\nChatGPT said:\nStart with read-only tools.\nAdd writes behind a confirm step.';
    expect(parseChatTurns(text)).toEqual([
      { role: 'user', text: 'How should I scope agent permissions?' },
      { role: 'assistant', text: 'Start with read-only tools.\nAdd writes behind a confirm step.' },
    ]);
  });

  it('reads "User:" / "Assistant:" and "Human:" / "Claude:" pastes', () => {
    expect(parseChatTurns('User: hi\nAssistant: hello\nUser: thanks')).toEqual([
      { role: 'user', text: 'hi' },
      { role: 'assistant', text: 'hello' },
      { role: 'user', text: 'thanks' },
    ]);
    expect(parseChatTurns('Human: one\n\nClaude: two')).toEqual([
      { role: 'user', text: 'one' },
      { role: 'assistant', text: 'two' },
    ]);
  });

  it('keeps the words exactly and drops empty turns', () => {
    const turns = parseChatTurns('You said:\n\nChatGPT said:\n  Keep   spacing  inside. ');
    expect(turns).toEqual([{ role: 'assistant', text: 'Keep   spacing  inside.' }]);
  });

  it('returns nothing when there are no speaker lines', () => {
    expect(parseChatTurns('Just a paragraph about agents.')).toEqual([]);
  });
});

describe('bareUrl', () => {
  it('recognises a paste that is only a link', () => {
    expect(bareUrl(' https://chatgpt.com/share/abc-123 \n')).toBe('https://chatgpt.com/share/abc-123');
  });
  it('is null for text, or text with a link in it', () => {
    expect(bareUrl('see https://chatgpt.com/share/abc')).toBeNull();
    expect(bareUrl('You said:\nhi')).toBeNull();
    expect(bareUrl('ftp://example.com/x')).toBeNull();
  });
});
