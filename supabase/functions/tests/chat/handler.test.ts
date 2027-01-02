import { assert, assertEquals, assertFalse, assertNotEquals, assertStringIncludes } from '@std/assert';

import { handleChat } from '../../chat/handler.ts';
import {
  ask,
  backend,
  BUILDING,
  conversationId,
  ENV,
  FUN,
  GROCERY,
  HARNESS,
  HIBIYA,
  HOSTED_URL,
  messageId,
  OPENAI_KEY,
  post,
  PUBLISHABLE_KEY,
  RAIL,
  read,
  SECRET,
  SECRET_KEY,
  TODAY,
  TOKEN_A,
  TOKEN_B,
  TOKYO1,
  TOKYO2,
  TRAVEL,
  USER_A,
  USER_B,
  withConsole,
} from './backend.ts';

const NOT_FROM = 'label:Not from your saves';
const FROM_WEB = 'label:From the web';
const travelChip = { kind: 'area', id: TRAVEL, label: '✈️ Travel' };

// ------------------------------------------------------------------ who may call it

Deno.test('chat: rejects anything that is not a POST', async () => {
  const b = backend();
  const response = await handleChat(post(null, TOKEN_A, { method: 'GET' }), b.deps);
  assertEquals(response.status, 405);
  assertEquals(b.calls.length, 0);
});

Deno.test('chat: needs a signed-in person, not just a project key', async () => {
  const b = backend();
  for (const token of [null, PUBLISHABLE_KEY, SECRET_KEY, 'made.up.token']) {
    const response = await handleChat(post(ask('where should I eat in Tokyo'), token), b.deps);
    assertEquals(response.status, 401, String(token));
    await response.body?.cancel();
  }
  assertEquals(b.tables.messages.length, 0);
  assertEquals(b.tables.conversations.length, 0);
});

Deno.test('chat: refuses a body it does not understand, before writing anything', async () => {
  const b = backend();
  const bad = [
    post(null, TOKEN_A, { raw: 'not json' }),
    post({ action: 'delete' }),
    post(ask('   ')),
    post(ask('hi', { conversation_id: 'nope' })),
    post(ask('hi', { chips: [{ kind: 'type', group: 'books', label: 'Books' }] })),
    post(ask('hi', { location: { lat: 200, lng: 0 } })),
  ];
  for (const request of bad) assertEquals((await handleChat(request, b.deps)).status, 400);
  assertEquals(b.tables.messages.length, 0);
  assertEquals(b.tables.usage_daily.length, 0);
});

Deno.test('chat: the stand-in model answers on a local stack only', async () => {
  const hosted = backend({ env: { ...ENV, SUPABASE_URL: HOSTED_URL } });
  const { result: response, output } = await withConsole(() => handleChat(post(ask('where should I eat in Tokyo'), TOKEN_A, { url: HOSTED_URL }), hosted.deps));
  assertEquals(response.status, 500);
  assertStringIncludes(output, 'OPENAI_API_KEY');
  assertEquals(hosted.tables.messages.length, 0);
});

// ------------------------------------------------------------------ an answer from the saves

Deno.test('chat: answers the Tokyo question with steps, text and the cards of PRD 6.4', async () => {
  const b = backend();
  const response = await handleChat(post(ask('where should I eat in Tokyo')), b.deps);
  assertEquals(response.status, 200);
  assertStringIncludes(response.headers.get('content-type') ?? '', 'text/event-stream');
  const answer = await read(response);

  assertEquals(answer.steps.map((step) => [step.icon, step.label, step.detail]), [
    ['search', 'Searching your saves', '5 saves in Travel'],
    ['video', 'Reading 4 reels', 'Captions, on-screen text and audio'],
    ['pin', 'Pulling places', '6 places in 6 neighborhoods'],
  ]);
  assertEquals(answer.text, 'You saved four reels about eating in Tokyo this fall. One of them names six places, and all six sit on two train lines.');
  assertEquals(answer.order, ['text', 'places', 'label:From these reels', 'save', 'save']);
  const [places, , first, second] = answer.cards;
  assertEquals(places.item_id, TOKYO1);
  assertEquals(places.meta, '6 places');
  // The seventh place in the save was never found, so the card and its footer count six.
  assertEquals([places.total, places.more], [6, 'All 6 on the map']);
  assertEquals(places.rows.length, 4);
  assertEquals(places.rows[0], { name: 'Sushi Nami', neighborhood: 'Yurakucho, under the tracks', lat: 35.6751, lng: 139.7633 });
  assertEquals([first.item_id, first.title, first.meta], [TOKYO1, 'Six counters worth the wait in Tokyo', '✈️ Travel · Reel']);
  assertEquals(second.item_id, TOKYO2);
  assert(typeof answer.thought === 'number' && answer.thought >= 1);
  assertFalse(answer.stopped);
});

Deno.test('chat: saves the question and the answer under the caller', async () => {
  const b = backend();
  const answer = await read(await handleChat(post(ask('where should I eat in Tokyo', { user_id: USER_B })), b.deps));
  await b.settled();

  assertEquals(b.tables.conversations.length, 1);
  const conversation = b.tables.conversations[0];
  assertEquals([conversation.id, conversation.user_id], [conversationId(1), USER_A], 'the owner comes from the session, never from the body');
  assertEquals(b.tables.messages.length, 2);
  const [question, reply] = b.tables.messages;
  assertEquals([question.id, question.role, question.user_id, question.conversation_id], [messageId(1), 'user', USER_A, conversationId(1)]);
  assertEquals(question.parts, [{ type: 'text', text: 'where should I eat in Tokyo' }]);
  assertEquals([reply.id, reply.role, reply.user_id], [answer.messageId, 'assistant', USER_A]);
  const kinds = (reply.parts as { type: string }[]).map((part) => part.type);
  assertEquals(kinds.filter((kind) => kind === 'data-step').length, 3);
  assertEquals(kinds.filter((kind) => kind === 'data-card').length, 4);
  assert(kinds.includes('text') && kinds.includes('data-thought'));
  assertEquals(b.tables.usage_daily, [{ user_id: USER_A, day: TODAY, chat_messages: 1, web_searches: 0 }]);
});

Deno.test('chat: names a new conversation after its first answer', async () => {
  const b = backend();
  await read(await handleChat(post(ask('where should I eat in Tokyo')), b.deps));
  await b.settled();
  const conversation = b.tables.conversations[0];
  assertEquals(typeof conversation.title, 'string');
  assert((conversation.title as string).length > 0 && (conversation.title as string).length <= 40);
  assertEquals(typeof conversation.summary, 'string');
});

Deno.test('chat: reads and writes as the caller, and counts with the server key only', async () => {
  const b = backend();
  await read(await handleChat(post(ask('where should I eat in Tokyo')), b.deps));
  await b.settled();
  for (const call of b.restCalls()) {
    const path = new URL(call.request.url).pathname;
    if (path.endsWith('/rpc/claim_chat_usage')) {
      assertEquals(call.request.headers.get('apikey'), SECRET_KEY);
    } else {
      assertEquals(call.request.headers.get('authorization'), `Bearer ${TOKEN_A}`, path);
      assertEquals(call.request.headers.get('apikey'), PUBLISHABLE_KEY, path);
    }
  }
  assertEquals(b.openaiCalls().length, 0, 'the stand-in never calls a provider');
});

Deno.test('chat: another person’s saves never reach an answer', async () => {
  const b = backend({
    steps: [
      { calls: [{ tool: 'search_saves', input: { query: 'secret places to eat in Tokyo' } }] },
      { calls: [{ tool: 'get_item', input: { ids: [SECRET] } }] },
      { calls: [{ tool: 'show_cards', input: { cards: [{ kind: 'save', item_id: SECRET }, { kind: 'save', item_id: TOKYO1 }] } }] },
      { text: 'Here they are.' },
    ],
  });
  const answer = await read(await handleChat(post(ask('secret places to eat in Tokyo')), b.deps));
  assertEquals(answer.cards.map((card) => card.item_id), [TOKYO1]);
  assertFalse(JSON.stringify(answer.chunks).includes('Secret places'));
  assertFalse(b.modelCalls.some((call) => call.prompt.includes('Secret places')), 'the model is never shown it either');
});

// ------------------------------------------------------------------ context chips

Deno.test('chat: searches inside the chips, whatever the model asks for', async () => {
  const b = backend({
    steps: [
      { calls: [{ tool: 'search_saves', input: { query: 'grocery list', area_ids: [FUN], types: ['screenshot'] } }] },
      { calls: [{ tool: 'search_saves', input: { query: 'grocery list' } }] },
      { calls: [{ tool: 'get_item', input: { ids: [GROCERY] } }] },
      { calls: [{ tool: 'show_cards', input: { cards: [{ kind: 'checklist', item_id: GROCERY }, { kind: 'save', item_id: GROCERY }, { kind: 'save', item_id: RAIL }] } }] },
      { text: 'Only the rail pass is in Travel.' },
    ],
  });
  const answer = await read(await handleChat(post(ask('what was on my grocery list?', { chips: [travelChip, { kind: 'type', group: 'documents', label: 'Documents' }] })), b.deps));

  const searches = b.rpcCalls('hybrid_search');
  assertEquals(searches.length, 2);
  assertEquals(searches[0].area_ids, [], 'an Area outside the chips matches nothing');
  assertEquals(searches[0].types, []);
  assertEquals(searches[1].area_ids, [TRAVEL]);
  assertEquals(searches[1].types, ['document', 'article', 'note']);
  assertEquals(answer.cards.map((card) => [card.kind, card.item_id]), [['save', RAIL]], 'a card for a save outside the chips is dropped');
  assertFalse(JSON.stringify(answer.chunks).includes('Hot pot'));
  assertFalse(b.modelCalls.some((call) => call.prompt.includes('Hot pot')), 'a save outside the chips is not read out to the model');
  assertEquals(b.tables.conversations[0].context, { chips: [travelChip, { kind: 'type', group: 'documents', label: 'Documents' }] });
});

Deno.test('chat: with a save chip, the stand-in answers from that save alone', async () => {
  const b = backend();
  const answer = await read(await handleChat(post(ask('where should I eat in Tokyo', { chips: [{ kind: 'item', id: TOKYO2, label: 'Tsukemen, explained' }] })), b.deps));
  assertEquals(b.rpcCalls('hybrid_search')[0].item_ids, [TOKYO2]);
  for (const card of answer.cards) if (card.item_id) assertEquals(card.item_id, TOKYO2);
  assert(answer.cards.some((card) => card.item_id === TOKYO2));
});

// ------------------------------------------------------------------ source labels

Deno.test('chat: labels an answer the saves do not back', async () => {
  const b = backend({ steps: [{ calls: [{ tool: 'search_saves', input: { query: 'boiling point of water' } }] }, { text: 'Water boils at 100 °C at sea level.' }] });
  const answer = await read(await handleChat(post(ask('what is the boiling point of water?')), b.deps));
  assertEquals(answer.order, [NOT_FROM, 'text']);
  assertEquals(answer.cards, [{ kind: 'label', text: 'Not from your saves' }]);
});

Deno.test('chat: a model cannot write the reserved labels itself or skip them', async () => {
  const b = backend({
    steps: [
      { calls: [{ tool: 'show_cards', input: { cards: [{ kind: 'label', text: 'From your saves' }, { kind: 'label', text: 'From the web' }] } }] },
      { text: 'Trust me.' },
    ],
  });
  const answer = await read(await handleChat(post(ask('is a rail pass worth it?')), b.deps));
  assertEquals(answer.order, [NOT_FROM, 'text', 'label:From your saves']);
});

Deno.test('chat: goes to the web for the rail pass question, with both labels and the web rows last', async () => {
  const b = backend();
  const answer = await read(await handleChat(post(ask('is a rail pass worth it for five days in Tokyo?')), b.deps));
  assertEquals(answer.order, ['text', 'save', NOT_FROM, 'text', FROM_WEB, 'web']);
  assertEquals(answer.cards[0].item_id, RAIL);
  const web = answer.cards.at(-1)!;
  assertEquals(web.rows.length, 2);
  for (const row of web.rows) assert(row.site.endsWith('.example') && row.url.startsWith('https://') && row.title.length > 0);
  assertEquals(answer.steps.map((step) => step.label), ['Searching your saves', 'Searching the web']);
  assertEquals(answer.steps[1].detail, '2 results');
  await b.settled();
  assertEquals(b.tables.usage_daily[0].web_searches, 1);
});

Deno.test('chat: says so when nothing is found, with no label', async () => {
  const b = backend();
  const answer = await read(await handleChat(post(ask('my dentist appointment')), b.deps));
  assertEquals(answer.order, ['text']);
  assertStringIncludes(answer.text, 'I couldn’t find that in your saves yet.');
  assertEquals(answer.steps.map((step) => [step.label, step.detail]), [['Searching your saves', '8 saves in 3 Areas']]);
});

// ------------------------------------------------------------------ reminders, lists and video

Deno.test('chat: shows the grocery checklist, then sets a reminder for it', async () => {
  const b = backend();
  const first = await read(await handleChat(post(ask('what was on my grocery list?')), b.deps));
  assertEquals(first.order, ['text', 'checklist', 'save']);
  assertEquals(first.cards[0].rows.length, 8);
  assertEquals(first.cards[0].rows[0], { id: 'b0000001-0000-4000-8000-000000000000', text: 'Thin-sliced ribeye, 1 lb', done: true });

  const second = await read(await handleChat(post(ask('remind me Saturday morning to buy these', { message: { id: messageId(2), text: 'remind me Saturday morning to buy these' } })), b.deps));
  assertEquals(second.order, ['text', 'reminder']);
  assertEquals(second.text, 'Done. I’ll remind you Saturday morning, with the list attached.');
  assertEquals(second.steps.map((step) => [step.label, step.detail]), [
    ['Reading the time', 'Saturday morning is Sat, Dec 26, 9:00 AM'],
    ['Attaching the list', 'Hot pot night: the shopping list'],
  ]);
  assertEquals(b.tables.reminders.length, 1);
  const reminder = b.tables.reminders[0];
  assertEquals(
    [reminder.user_id, reminder.title, reminder.due_date, reminder.due_time, reminder.status, reminder.created_via, reminder.source_item_id],
    [USER_A, 'Buy hot pot groceries', '2026-12-26', '09:00', 'open', 'chat', GROCERY],
  );
  assertEquals(b.tables.reminder_areas, [{ reminder_id: reminder.id, area_id: FUN, user_id: USER_A }]);
  const card = second.cards[0];
  assertEquals([card.reminder_id, card.title, card.due_date, card.due_time, card.item_id], [reminder.id, 'Buy hot pot groceries', '2026-12-26', '09:00', GROCERY]);
  assertEquals(card.areas, [{ id: FUN, name: 'Fun', emoji: '🎈' }]);
  assertEquals(b.tables.conversations.length, 1, 'both questions are one conversation');
  assertEquals(b.tables.messages.length, 4);
});

Deno.test('chat: a reminder can only attach a save the caller can see', async () => {
  const b = backend({
    steps: [{ calls: [{ tool: 'create_reminder', input: { title: 'Look at the secret plan', due_date: '2026-12-26', due_time: null, when_phrase: 'Saturday', item_id: SECRET } }] }, { text: 'Done.' }],
  });
  await read(await handleChat(post(ask('remind me Saturday to look at the secret plan')), b.deps));
  assertEquals(b.tables.reminders.length, 1);
  assertEquals(b.tables.reminders[0].source_item_id, null);
});

Deno.test('chat: a repeating reminder is stored as a rule, starting on a day it falls on', async () => {
  const b = backend({
    steps: [
      // Saturday Dec 26 is not a Monday or a Thursday: the reminder starts on the first day it falls on.
      { calls: [{ tool: 'create_reminder', input: { title: 'Push day', due_date: '2026-12-26', due_time: '07:00', when_phrase: 'every Monday and Thursday at 7', repeat: { every: 'week', weekdays: ['TH', 'MO'] } } }] },
      { text: 'Done.' },
    ],
  });
  await read(await handleChat(post(ask('remind me every Monday and Thursday at 7am to do push day')), b.deps));
  assertEquals(b.tables.reminders.length, 1);
  const reminder = b.tables.reminders[0];
  assertEquals([reminder.title, reminder.due_date, reminder.due_time, reminder.repeat_rule], ['Push day', '2026-12-28', '07:00', 'FREQ=WEEKLY;BYDAY=MO,TH']);
});

Deno.test('chat: daily and monthly repeats, and a repeat with no first day is refused', async () => {
  const b = backend({
    steps: [
      { calls: [{ tool: 'create_reminder', input: { title: 'Stretch', due_date: '2026-12-27', due_time: null, repeat: { every: 'day' } } }] },
      { calls: [{ tool: 'create_reminder', input: { title: 'Pay rent', due_date: '2027-01-31', due_time: '09:00', repeat: { every: 'month' } } }] },
      { calls: [{ tool: 'create_reminder', input: { title: 'Water the plants', due_date: null, due_time: null, repeat: { every: 'week' } } }] },
      { text: 'Done.' },
    ],
  });
  await read(await handleChat(post(ask('set these up')), b.deps));
  assertEquals(b.tables.reminders.map((row) => [row.title, row.due_date, row.repeat_rule]), [
    ['Stretch', '2026-12-27', 'FREQ=DAILY'],
    ['Pay rent', '2027-01-31', 'FREQ=MONTHLY;BYMONTHDAY=31'],
  ]);
});

Deno.test('chat: update_reminder can set a repeat and take it away', async () => {
  const b = backend({
    steps: [
      { calls: [{ tool: 'create_reminder', input: { title: 'Laundry', due_date: '2026-12-27', due_time: null } }] },
      { text: 'Done.' },
    ],
  });
  await read(await handleChat(post(ask('remind me Sunday to do laundry')), b.deps));
  const id = b.tables.reminders[0].id as string;
  assertEquals(b.tables.reminders[0].repeat_rule ?? null, null);

  const weekly = backend({ steps: [{ calls: [{ tool: 'update_reminder', input: { reminder_id: id, repeat: { every: 'week' } } }] }, { text: 'Weekly now.' }] });
  weekly.tables.reminders.push({ ...b.tables.reminders[0] });
  await read(await handleChat(post(ask('make that weekly')), weekly.deps));
  assertEquals(weekly.tables.reminders[0].repeat_rule, 'FREQ=WEEKLY;BYDAY=SU');

  const never = backend({ steps: [{ calls: [{ tool: 'update_reminder', input: { reminder_id: id, repeat: null } }] }, { text: 'Once only.' }] });
  never.tables.reminders.push({ ...weekly.tables.reminders[0] });
  await read(await handleChat(post(ask('actually just once')), never.deps));
  assertEquals(never.tables.reminders[0].repeat_rule, null);
});

Deno.test('chat: update_reminder keeps a field left out and takes off one given as null', async () => {
  const b = backend({
    steps: [
      { calls: [{ tool: 'create_reminder', input: { title: 'Gym', due_date: '2026-12-27', due_time: '18:00' } }] },
      { text: 'Done.' },
    ],
  });
  await read(await handleChat(post(ask('remind me Sunday at 6 to go to the gym')), b.deps));
  const id = b.tables.reminders[0].id as string;

  // A new title alone: the day and the time stay as they were.
  const renamed = backend({ steps: [{ calls: [{ tool: 'update_reminder', input: { reminder_id: id, title: 'Leg day' } }] }, { text: 'Renamed.' }] });
  renamed.tables.reminders.push({ ...b.tables.reminders[0] });
  await read(await handleChat(post(ask('call it leg day')), renamed.deps));
  assertEquals([renamed.tables.reminders[0].title, renamed.tables.reminders[0].due_date, renamed.tables.reminders[0].due_time], ['Leg day', '2026-12-27', '18:00']);

  // A time given as null is taken off; the day stays.
  const untimed = backend({ steps: [{ calls: [{ tool: 'update_reminder', input: { reminder_id: id, due_time: null } }] }, { text: 'No time now.' }] });
  untimed.tables.reminders.push({ ...renamed.tables.reminders[0] });
  await read(await handleChat(post(ask('any time that day')), untimed.deps));
  assertEquals([untimed.tables.reminders[0].due_date, untimed.tables.reminders[0].due_time ?? null], ['2026-12-27', null]);
});

Deno.test('chat: answers a video question with a media card at a moment', async () => {
  const b = backend();
  const answer = await read(await handleChat(post(ask('that YouTube video on agent harnesses')), b.deps));
  assertEquals(answer.order, ['text', 'media', 'save', 'save']);
  const media = answer.cards[0];
  assertEquals([media.item_id, media.at_seconds, media.source_url, media.duration_seconds], [HARNESS, 134, 'https://youtube.com/watch?v=h4rness', 840]);
  assertEquals(answer.cards[1].meta, '🛠️ Building · Video');
  assertEquals(answer.cards[2].meta, '🛠️ Building · Chat');
  assert(BUILDING.length > 0);
});

// ------------------------------------------------------------------ a conversation

Deno.test('chat: a follow-up sees the conversation so far', async () => {
  const b = backend({ steps: [{ calls: [{ tool: 'plain_reply', input: { kind: 'chat' } }] }, { text: 'First answer.' }, { calls: [{ tool: 'plain_reply', input: { kind: 'chat' } }] }, { text: 'Second answer.' }] });
  await read(await handleChat(post(ask('first question')), b.deps));
  await read(await handleChat(post(ask('second question', { message: { id: messageId(2), text: 'second question' } })), b.deps));
  const last = b.modelCalls.at(-1)!.prompt;
  assertStringIncludes(last, 'first question');
  assertStringIncludes(last, 'First answer.');
  assertStringIncludes(last, 'second question');
  assertEquals(b.tables.messages.map((message) => message.role), ['user', 'assistant', 'user', 'assistant']);
});

Deno.test('chat: cannot write into another person’s conversation', async () => {
  const b = backend();
  b.tables.conversations.push({ id: conversationId(1), user_id: USER_B, title: 'Theirs', context: {}, deleted_at: null });
  const response = await handleChat(post(ask('where should I eat in Tokyo')), b.deps);
  assertEquals(response.status, 409);
  assertEquals(b.tables.messages.length, 0);
  // And the owner still can.
  const own = await handleChat(post(ask('where should I eat in Tokyo'), TOKEN_B), b.deps);
  assertEquals(own.status, 200);
  await read(own);
});

Deno.test('chat: asking the same question twice does not save it twice', async () => {
  const b = backend();
  await read(await handleChat(post(ask('where should I eat in Tokyo')), b.deps));
  const again = await handleChat(post(ask('where should I eat in Tokyo')), b.deps);
  assertEquals(again.status, 200, 'a retry of the same message is answered again');
  await read(again);
  assertEquals(b.tables.messages.filter((message) => message.role === 'user').length, 1);
});

// ------------------------------------------------------------------ stop

Deno.test('chat: keeps what was written when the person stops the answer', async () => {
  const b = backend({ fakeDelayMs: 15 });
  const stop = new AbortController();
  const response = await handleChat(post(ask('where should I eat in Tokyo'), TOKEN_A, { signal: stop.signal }), b.deps);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let seen = '';
  while (!seen.includes('text-delta')) {
    const { value, done } = await reader.read();
    if (done) break;
    seen += decoder.decode(value);
  }
  stop.abort();
  await reader.cancel().catch(() => undefined);
  await b.settled();

  assertEquals(b.tables.messages.length, 2);
  const parts = b.tables.messages[1].parts as { type: string; text?: string }[];
  const text = parts.filter((part) => part.type === 'text').map((part) => part.text).join('');
  assert(text.length > 0, 'the words that were written are kept');
  assertNotEquals(text, 'You saved four reels about eating in Tokyo this fall. One of them names six places, and all six sit on two train lines.');
  assert(parts.some((part) => part.type === 'data-stopped'));
});

// ------------------------------------------------------------------ location

Deno.test('chat: uses the phone’s location for a nearby question, and keeps it nowhere', async () => {
  const b = backend();
  const { result: answer, output } = await withConsole(async () => await read(await handleChat(post(ask('sushi near me', { location: HIBIYA })), b.deps)));
  await b.settled();

  const [near] = b.rpcCalls('nearby_places');
  assertEquals([near.lat, near.lng], [HIBIYA.lat, HIBIYA.lng], 'the coordinates come from the request, never from the model');
  assertEquals(answer.order, ['text', 'near', 'save']);
  assertEquals(answer.steps.map((step) => [step.label, step.detail]), [
    ['Checking where you are', 'Hibiya, Tokyo'],
    ['Measuring distance', '6 saved places in Tokyo'],
  ]);
  const card = answer.cards[0];
  assertEquals(card.rows[0].name, 'Sushi Nami');
  assert(card.rows[0].distance_m < 600);
  assertEquals(card.rows.length, 3);

  const stored = JSON.stringify([b.tables.messages, b.tables.conversations, b.tables.usage_daily, b.tables.reminders]);
  for (const secret of ['35.6738', '139.7595', 'Hibiya']) {
    assertFalse(stored.includes(secret), `${secret} is in a table`);
    assertFalse(output.includes(secret), `${secret} is in a log line`);
  }
});

Deno.test('chat: a model cannot aim the nearby search somewhere else', async () => {
  const b = backend({ steps: [{ calls: [{ tool: 'nearby_places', input: { query: 'sushi', lat: 40.7, lng: -74 } }] }, { text: 'Here.' }] });
  await read(await handleChat(post(ask('sushi near me', { location: HIBIYA })), b.deps));
  const [near] = b.rpcCalls('nearby_places');
  assertEquals([near.lat, near.lng], [HIBIYA.lat, HIBIYA.lng]);
});

Deno.test('chat: without a location the nearby tool is not offered', async () => {
  const b = backend({ steps: [{ calls: [{ tool: 'plain_reply', input: { kind: 'chat' } }] }, { text: 'I need your location for that.' }] });
  await read(await handleChat(post(ask('sushi near me')), b.deps));
  assertFalse(b.modelCalls[0].tools.includes('nearby_places'));
  assert(b.modelCalls[0].tools.includes('search_saves'));
});

const CAMBRIDGE = { lat: 42.3736, lng: -71.1097, accuracy: 20, place: 'Harvard Square, Cambridge' };

Deno.test('chat: with nothing saved within reach, the model gets the closest places instead, and no map', async () => {
  const b = backend({
    steps: [
      { calls: [{ tool: 'nearby_places', input: { query: null } }] },
      { calls: [{ tool: 'show_cards', input: { cards: [{ kind: 'near' }, { kind: 'save', item_id: TOKYO1 }] } }] },
      { text: 'Nothing you saved is near you. The closest is Sushi Nami in Tokyo, about 10,800 km away.' },
    ],
  });
  const answer = await read(await handleChat(post(ask('which of my saved places is closest to me', { location: CAMBRIDGE, location_wanted: true })), b.deps));

  const told = b.modelCalls[1].prompt;
  assertStringIncludes(told, '"nearest"');
  assertStringIncludes(told, 'Sushi Nami');
  assertStringIncludes(told, '"within_km":50');
  assertEquals(answer.steps.map((step) => [step.label, step.detail]), [
    ['Checking where you are', 'Harvard Square, Cambridge'],
    ['Measuring distance', 'Nothing within 50 km'],
  ]);
  assertFalse(answer.order.includes('near'), 'no map when everything is far away');
  assert(answer.cards.some((card) => card.kind === 'save' && card.item_id === TOKYO1));
});

Deno.test('chat: a place the person removed from the map is not on a save’s places card (M11)', async () => {
  const b = backend();
  b.tables.places.find((place) => place.name === 'Sushi Nami')!.removed_at = '2026-12-29T10:00:00Z';
  const answer = await read(await handleChat(post(ask('where should I eat in Tokyo')), b.deps));
  const places = answer.cards.find((card) => card.kind === 'places')!;
  assertEquals(places.meta, '5 places');
  assertFalse(JSON.stringify(places.rows).includes('Sushi Nami'));
});

Deno.test('chat: a removed place is not named as the closest one either (M11)', async () => {
  const b = backend({ steps: [{ calls: [{ tool: 'nearby_places', input: { query: null } }] }, { text: 'Nothing you saved is near you.' }] });
  b.tables.places.find((place) => place.name === 'Sushi Nami')!.removed_at = '2026-12-29T10:00:00Z';
  await read(await handleChat(post(ask('which of my saved places is closest to me', { location: CAMBRIDGE, location_wanted: true })), b.deps));
  const told = b.modelCalls[1].prompt;
  assertStringIncludes(told, '"nearest"');
  assertFalse(told.includes('Sushi Nami'), 'a removed place is not offered');
});

Deno.test('chat: the closest places beyond reach stay inside the context chips', async () => {
  const b = backend({ steps: [{ calls: [{ tool: 'nearby_places', input: {} }] }, { text: 'Nothing here.' }] });
  await read(await handleChat(post(ask('closest place to me', { location: CAMBRIDGE, chips: [{ kind: 'area', id: FUN, label: '🎈 Fun' }] })), b.deps));
  const told = b.modelCalls[1].prompt;
  assertFalse(told.includes('Sushi Nami'), 'a place from a save outside the chips is not offered');
});

Deno.test('chat: a nearby question that came without a location is answered without asking for an address', async () => {
  const b = backend({ steps: [{ calls: [{ tool: 'plain_reply', input: { kind: 'chat' } }] }, { text: 'I could not tell where you are.' }] });
  await read(await handleChat(post(ask('which of my saved places is closest to me', { location_wanted: true })), b.deps));
  assertStringIncludes(b.modelCalls[0].prompt, 'the phone did not share where they are');

  const plain = backend({ steps: [{ calls: [{ tool: 'plain_reply', input: { kind: 'chat' } }] }, { text: 'Hi.' }] });
  await read(await handleChat(post(ask('hello')), plain.deps));
  assertFalse(plain.modelCalls[0].prompt.includes('the phone did not share where they are'));
});

// ------------------------------------------------------------------ clean text

Deno.test('chat: links the model writes into its text are taken out, as streamed and as kept', async () => {
  const b = backend({
    steps: [
      { calls: [{ tool: 'beyond_saves', input: {} }] },
      { text: 'Try [Turret Coffee](https://example.com/turret) for its latte. It opens at 7 ([tabelog.com](https://tabelog.com/en/tokyo/?utm_source=openai)).' },
    ],
  });
  const answer = await read(await handleChat(post(ask('coffee in Tsukiji')), b.deps));
  await b.settled();
  assertEquals(answer.text, 'Try Turret Coffee for its latte. It opens at 7.');
  const kept = JSON.stringify(b.tables.messages);
  assertFalse(kept.includes('https://'), 'no address is kept');
  assertStringIncludes(kept, 'Try Turret Coffee for its latte. It opens at 7.');
});

// ------------------------------------------------------------------ a photo for one question

Deno.test('chat: a photo goes to the model with its question and is not stored', async () => {
  const b = backend();
  const data = btoa('a small picture');
  const answer = await read(await handleChat(post(ask('what is this?', { photo: { mime: 'image/jpeg', data }, chips: [{ kind: 'photo', label: 'Photo, this question only' }] })), b.deps));
  await b.settled();
  assertEquals(answer.order, [NOT_FROM, 'text']);
  assertEquals(b.tables.messages[0].parts, [{ type: 'text', text: 'what is this?' }, { type: 'data-photo', data: {} }]);
  assertFalse(JSON.stringify(b.tables).includes(data));
  assertEquals(b.tables.conversations[0].context, { chips: [] }, 'the photo chip belongs to one question, not the conversation');
});

Deno.test('chat: the model sees the photo', async () => {
  const b = backend({ steps: [{ calls: [{ tool: 'beyond_saves', input: { source: 'general' } }] }, { text: 'A bowl of ramen.' }] });
  const data = btoa('a small picture');
  await read(await handleChat(post(ask('what is this?', { photo: { mime: 'image/jpeg', data } })), b.deps));
  assertStringIncludes(b.modelCalls[0].prompt, 'image/jpeg');
});

// ------------------------------------------------------------------ limits

Deno.test('chat: stops at the day’s limit for questions', async () => {
  const b = backend();
  b.tables.usage_daily.push({ user_id: USER_A, day: TODAY, chat_messages: 200, web_searches: 0 });
  const response = await handleChat(post(ask('where should I eat in Tokyo')), b.deps);
  assertEquals(response.status, 429);
  assertEquals(await response.json(), { error: 'limit', limit: 'questions' });
  assertEquals(b.tables.messages.length, 0);
  // Another person is not affected.
  const other = await handleChat(post(ask('hello'), TOKEN_B), b.deps);
  assertEquals(other.status, 200);
  await read(other);
});

Deno.test('chat: past the day’s web searches, the web is not offered', async () => {
  const b = backend({ steps: [{ calls: [{ tool: 'search_saves', input: { query: 'rail pass' } }] }, { text: 'From what you saved.' }] });
  b.tables.usage_daily.push({ user_id: USER_A, day: TODAY, chat_messages: 3, web_searches: 30 });
  await read(await handleChat(post(ask('is a rail pass worth it?')), b.deps));
  assertFalse(b.modelCalls[0].tools.includes('web_search'));
  assertEquals(b.tables.usage_daily[0].web_searches, 30);
});

// ------------------------------------------------------------------ starter chips

Deno.test('chat: suggests three questions from recent saves', async () => {
  const b = backend();
  const response = await handleChat(post({ action: 'suggest' }), b.deps);
  assertEquals(response.status, 200);
  const body = (await response.json()) as { chips: { emoji: string; label: string; question: string }[] };
  assertEquals(body.chips.length, 3);
  for (const chip of body.chips) assert(chip.emoji.length > 0 && chip.label.length > 0 && chip.label.length <= 28 && chip.question.length > 0);
  assertEquals(b.tables.usage_daily.length, 0, 'suggestions do not count as questions');
});

Deno.test('chat: a page saved twice is suggested once', async () => {
  const b = backend();
  const twice = b.tables.items.find((item) => item.user_id === USER_A && item.title === 'Permissions: prompt or harness?')!;
  b.tables.items = [...b.tables.items.filter((item) => item.user_id !== USER_A), twice, { ...twice, id: crypto.randomUUID() }, { ...twice, id: crypto.randomUUID() }];
  const body = (await (await handleChat(post({ action: 'suggest' }), b.deps)).json()) as { chips: { label: string }[] };
  assertEquals(body.chips.length, 1);
});

Deno.test('chat: suggests nothing for an empty library', async () => {
  const b = backend();
  b.tables.items = b.tables.items.filter((item) => item.user_id !== USER_B);
  const response = await handleChat(post({ action: 'suggest' }, TOKEN_B), b.deps);
  assertEquals(await response.json(), { chips: [] });
});

// ------------------------------------------------------------------ what is logged

Deno.test('chat: logs no question, no answer and no key', async () => {
  const b = backend({ env: { ...ENV, OPENAI_API_KEY: OPENAI_KEY } });
  const { output } = await withConsole(async () => {
    await read(await handleChat(post(ask('where should I eat in Tokyo')), b.deps));
    await b.settled();
  });
  for (const secret of ['where should I eat', 'You saved four reels', 'Sushi Nami', TOKEN_A, SECRET_KEY, OPENAI_KEY]) assertFalse(output.includes(secret), secret);
});
