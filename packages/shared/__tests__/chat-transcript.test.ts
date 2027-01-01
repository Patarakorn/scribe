// M18: with the AI chat tile gone, a conversation pasted into Note is still saved as an AI chat.
import { describe, expect, it } from 'vitest';

import { looksLikeChatTranscript } from '../src/chat';

describe('looksLikeChatTranscript: pasted conversations', () => {
  it('a ChatGPT copy, speaker lines on their own', () => {
    expect(looksLikeChatTranscript('You said:\nHow should I scope agent permissions?\n\nChatGPT said:\nStart with read-only tools.\nAdd writes behind a confirm step.')).toBe(true);
  });

  it('"User:" / "Assistant:", on the same line as the words', () => {
    expect(looksLikeChatTranscript('User: How do I deploy an agent safely\nAssistant: Start with a small durable function and add checks.')).toBe(true);
  });

  it('"Human:" / "Claude:", with blank lines between the turns', () => {
    expect(looksLikeChatTranscript('Human: What is a harness?\n\nClaude: The code around the model that runs its tools.\n\nHuman: Thanks')).toBe(true);
  });

  it('"Me:" / "Gemini:", and Claude or Gemini with "said"', () => {
    expect(looksLikeChatTranscript('Me: Plan a three day trip to Kyoto\nGemini: Day one, Fushimi Inari early.')).toBe(true);
    expect(looksLikeChatTranscript('You said:\nhi there\nClaude said:\nHello, what are we working on?')).toBe(true);
    expect(looksLikeChatTranscript('You said:\nsummarise this\nGemini said:\nHere is the short version.')).toBe(true);
  });

  it('the assistant first, as when a paste starts mid-conversation', () => {
    expect(looksLikeChatTranscript('ChatGPT: Here are three options.\nYou: The second one, please.')).toBe(true);
  });

  it('ignores case, spaces before the colon and Windows line ends', () => {
    expect(looksLikeChatTranscript('USER : one\r\nASSISTANT : two')).toBe(true);
  });

  it('a line or two of heading before the first turn, as Gemini copies "Conversation with Gemini"', () => {
    expect(looksLikeChatTranscript('Conversation with Gemini\n\nYou said:\nWhat should I pack?\nGemini said:\nLayers and a rain jacket.')).toBe(true);
    expect(looksLikeChatTranscript('Agent permissions\nDec 12\nUser: how strict?\nAssistant: Strict by default.')).toBe(true);
  });
});

describe('looksLikeChatTranscript: notes stay notes', () => {
  it('ordinary notes and lists', () => {
    expect(looksLikeChatTranscript('Buy milk\nand eggs')).toBe(false);
    expect(looksLikeChatTranscript('Study for the algorithms exam on Friday')).toBe(false);
    expect(looksLikeChatTranscript('- napa cabbage\n- enoki\n- thin-sliced beef')).toBe(false);
    expect(looksLikeChatTranscript('')).toBe(false);
    expect(looksLikeChatTranscript('   \n ')).toBe(false);
  });

  it('a note that only mentions ChatGPT or Claude', () => {
    expect(looksLikeChatTranscript('Ask ChatGPT: how do I scope agent permissions?')).toBe(false);
    expect(looksLikeChatTranscript('ChatGPT said the deadline is Friday, check with Ana')).toBe(false);
    expect(looksLikeChatTranscript('Try Claude for the essay outline and ChatGPT for the code')).toBe(false);
  });

  it('one speaker only, however many lines', () => {
    expect(looksLikeChatTranscript('ChatGPT: use a queue\nChatGPT: and retry with backoff')).toBe(false);
    expect(looksLikeChatTranscript('Me: call mom\nMe: book dentist')).toBe(false);
    expect(looksLikeChatTranscript('User: hi')).toBe(false);
  });

  it('a list of tools by name, all of them assistants', () => {
    expect(looksLikeChatTranscript('Claude: writing\nChatGPT: code\nGemini: search')).toBe(false);
  });

  it('a turn with nothing in it does not count', () => {
    expect(looksLikeChatTranscript('You said:\n\nChatGPT said:\nHello')).toBe(false);
  });

  it('speaker lines deep inside a long note do not make it a chat', () => {
    const note = 'Meeting with Ana\nWe went over the launch plan\nShe wants the deck by Friday\nAlso the budget\nUser: admin\nAssistant: Jane';
    expect(looksLikeChatTranscript(note)).toBe(false);
  });

  it('a bare share link is a link, not a transcript', () => {
    expect(looksLikeChatTranscript('https://chatgpt.com/share/6761-abcd')).toBe(false);
  });
});
