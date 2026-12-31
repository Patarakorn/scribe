import { assert, assertStringIncludes } from '@std/assert';

import { handleChat } from '../../chat/handler.ts';
import { languageRule } from '../../_shared/shared/language.ts';
import { ask, backend, post, read, USER_A } from './backend.ts';

// M17: Ask answers in the language chosen in Profile, and by default in the language of the question.
Deno.test('chat: Ask is told the language chosen in Profile', async () => {
  const b = backend({ steps: [{ calls: [{ tool: 'plain_reply', input: { kind: 'chat' } }] }, { text: 'สวัสดี' }] });
  b.tables.profiles.find((row) => row.id === USER_A)!.settings = { language: 'th' };
  await read(await handleChat(post(ask('what is in Fun?')), b.deps));
  assert(b.modelCalls.length > 0);
  assertStringIncludes(b.modelCalls[0].prompt, JSON.stringify(languageRule('th', 'question')).slice(1, -1));
});

Deno.test('chat: with no language chosen, Ask answers in the language of the question', async () => {
  const b = backend({ steps: [{ calls: [{ tool: 'plain_reply', input: { kind: 'chat' } }] }, { text: 'Hi' }] });
  await read(await handleChat(post(ask('what is in Fun?')), b.deps));
  assertStringIncludes(b.modelCalls[0].prompt, JSON.stringify(languageRule('auto', 'question')).slice(1, -1));
});
