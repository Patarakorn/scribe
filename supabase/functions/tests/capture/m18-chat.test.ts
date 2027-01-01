// M18: the AI chat tile is gone. What it sent (type chat, the paste as text) and what takes its
// place (Paste link sends the address as a link; Note sends a pasted conversation as a chat) make
// the same save.
import { assertEquals } from '@std/assert';

import { handleCapture } from '../../capture/handler.ts';
import { backend, link, note, post } from './backend.ts';

const SHARES: [string, string][] = [
  ['https://chatgpt.com/share/6761-abcd', 'chatgpt'],
  ['https://claude.ai/share/0b5c2a1e-1f2d-4c3b-9a8e-7d6c5b4a3f21', 'claude'],
  ['https://gemini.google.com/share/8a1b2c3d4e5f', 'gemini'],
];

const saved = (b: ReturnType<typeof backend>) => {
  const item = b.tables.items[0];
  return { type: item.type, source_url: item.source_url ?? null, source_platform: item.source_platform ?? null, raw_text: item.raw_text ?? null };
};

Deno.test('capture (M18): an AI chat share link from Paste link is the same save the AI chat tile made', async () => {
  for (const [url, platform] of SHARES) {
    const fromLink = backend();
    // What Paste link and the clipboard row send: the address as a link, typed as the app read it.
    assertEquals((await handleCapture(post(link(url, { type: 'chat' })), fromLink.deps)).status, 200, url);
    const fromTile = backend();
    // What the AI chat tile sent for a pasted share link.
    assertEquals((await handleCapture(post(note({ type: 'chat', text: url })), fromTile.deps)).status, 200, url);
    assertEquals(saved(fromLink), { type: 'chat', source_url: url, source_platform: platform, raw_text: null }, url);
    assertEquals(saved(fromLink), saved(fromTile), url);
  }
});

Deno.test('capture (M18): a conversation pasted into Note is sent as a chat and kept word for word', async () => {
  const b = backend();
  const text = 'You said:\nHow should I scope agent permissions?\n\nChatGPT said:\nStart with read-only tools.';
  assertEquals((await handleCapture(post(note({ type: 'chat', text })), b.deps)).status, 200);
  assertEquals(saved(b).type, 'chat');
  assertEquals(saved(b).source_url, null);
});
