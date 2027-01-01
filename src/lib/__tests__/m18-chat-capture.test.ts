// M18: the AI chat tile is gone. A share link from ChatGPT, Claude or Gemini goes in through
// Paste link (or the clipboard row), a pasted conversation through Note, and both are saved as
// an AI chat exactly as the tile saved them.
import { CaptureRequest } from '@scribe/shared/capture';
import { describe, expect, expectTypeOf, it } from 'vitest';

import { ADD_SOURCES } from '@/lib/compose-logic';
import { buildCreate, draftFromLink, draftFromText, rawName, SOURCES, type CaptureStep, type SourceKey } from '@/lib/capture-logic';

const TZ = 'America/New_York';
const AT = '2026-12-24T15:00:00.000Z';
const ID = '6f1c1f0a-3a55-4e1e-9d5e-0d2d1f6f7a11';

describe('no AI chat tile, no AI chat step', () => {
  it('the tiles and the steps have no chat', () => {
    expect(SOURCES.map((source) => source.key)).not.toContain('chat');
    expect(SOURCES.map((source) => source.label)).not.toContain('AI chat');
    expectTypeOf<'chat'>().not.toMatchTypeOf<CaptureStep>();
    expectTypeOf<'chat'>().not.toMatchTypeOf<SourceKey>();
  });

  it('"Add to this save" offers no chat and no reminder', () => {
    expect(ADD_SOURCES).not.toContain('reminder');
  });
});

describe('Paste link takes AI chat share links', () => {
  const links: [string, string][] = [
    ['https://chatgpt.com/share/6761-abcd', 'https://chatgpt.com/share/6761-abcd'],
    ['https://chat.openai.com/share/6761-abcd', 'https://chat.openai.com/share/6761-abcd'],
    ['https://claude.ai/share/0b5c2a1e-1f2d-4c3b-9a8e-7d6c5b4a3f21', 'https://claude.ai/share/0b5c2a1e-1f2d-4c3b-9a8e-7d6c5b4a3f21'],
    ['https://gemini.google.com/share/8a1b2c3d4e5f', 'https://gemini.google.com/share/8a1b2c3d4e5f'],
    ['https://g.co/gemini/share/8a1b2c3d4e5f', 'https://g.co/gemini/share/8a1b2c3d4e5f'],
    // As the share sheet puts it on the clipboard: a line of words around the link.
    ['Look at this conversation https://chatgpt.com/share/6761-abcd?utm_source=share', 'https://chatgpt.com/share/6761-abcd'],
  ];

  it.each(links)('%s is an AI chat with its address', (pasted, url) => {
    expect(draftFromLink(pasted)).toEqual({ type: 'chat', url });
  });

  it('is sent as a link of type chat, which the server accepts and keeps as source_url', () => {
    const draft = draftFromLink('https://claude.ai/share/0b5c2a1e-1f2d-4c3b-9a8e-7d6c5b4a3f21')!;
    const request = buildCreate({ id: ID, type: draft.type, capturedAt: AT, timezone: TZ, url: draft.url }, null);
    expect(request).toMatchObject({ action: 'create', type: 'chat', url: 'https://claude.ai/share/0b5c2a1e-1f2d-4c3b-9a8e-7d6c5b4a3f21' });
    expect(request.text).toBeUndefined();
    expect(CaptureRequest.safeParse(request).success).toBe(true);
  });

  it('is called an AI chat link until it has a title, as from the tile', () => {
    expect(rawName({ type: 'chat', original_name: null, source_url: 'https://gemini.google.com/share/8a1b2c3d4e5f', captured_at: AT }, TZ)).toBe('AI chat link, Dec 24');
  });

  it('other share links are not chats', () => {
    expect(draftFromLink('https://claude.ai/new')?.type).toBe('article');
    expect(draftFromLink('https://chatgpt.com/c/6761-abcd')?.type).toBe('article');
  });
});

describe('Note takes a pasted AI chat', () => {
  const transcript = 'You said:\nHow should I scope agent permissions?\n\nChatGPT said:\nStart with read-only tools.';

  it('a conversation is saved as an AI chat, word for word', () => {
    expect(draftFromText(`  ${transcript}\n`)).toEqual({ type: 'chat', text: transcript });
    expect(draftFromText('User: How do I deploy an agent safely\nAssistant: Start with a small durable function and add checks.')).toEqual({
      type: 'chat',
      text: 'User: How do I deploy an agent safely\nAssistant: Start with a small durable function and add checks.',
    });
  });

  it('is sent as the tile sent a pasted transcript: type chat, the text, no link', () => {
    const draft = draftFromText(transcript);
    const request = buildCreate({ id: ID, type: draft.type, capturedAt: AT, timezone: TZ, text: draft.text }, null);
    expect(request).toMatchObject({ action: 'create', type: 'chat', text: transcript });
    expect(request.url).toBeUndefined();
    expect(CaptureRequest.safeParse(request).success).toBe(true);
    expect(rawName({ type: 'chat', original_name: null, source_url: null, captured_at: AT }, TZ)).toBe('AI chat transcript, Dec 24');
  });

  it('an ordinary note stays a note, word for word', () => {
    expect(draftFromText('  Buy milk\n\nand eggs ')).toEqual({ type: 'note', text: 'Buy milk\n\nand eggs' });
    expect(draftFromText('Ask ChatGPT: how do I scope agent permissions?')).toEqual({ type: 'note', text: 'Ask ChatGPT: how do I scope agent permissions?' });
  });

  it('a note added to a save stays a note, even when it reads like a chat', () => {
    expect(draftFromText(transcript, { adding: true })).toEqual({ type: 'note', text: transcript });
  });
});
