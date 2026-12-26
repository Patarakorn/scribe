import { describe, expect, it } from 'vitest';

import {
  answerFlow,
  CardSpec,
  ChatRequest,
  chipsToFilters,
  cleanAnswerText,
  conversationGroups,
  createTextCleaner,
  distanceLabel,
  FROM_THE_WEB,
  matchesFilters,
  narrowFilters,
  NOT_FROM_YOUR_SAVES,
  reminderLine,
  reminderTimeOptions,
  saveMeta,
  sentenceCaseTitle,
  stepsFor,
  thoughtLabel,
  webSite,
  type Card,
  type Chip,
} from '../src/ask';
import { dayStart } from '../src/dates';
import { chatSystemPrompt } from '../src/prompts';

const id = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const NOW = new Date('2026-12-24T15:00:00.000Z'); // 10:00 on Dec 24 in New York
const ZONE = 'America/New_York';

const area = (n: number, label: string): Chip => ({ kind: 'area', id: id(n), label });

describe('the start of a day in a time zone', () => {
  it('is local midnight as an instant', () => {
    expect(dayStart('2026-12-24', ZONE).toISOString()).toBe('2026-12-24T05:00:00.000Z');
    expect(dayStart('2026-07-01', ZONE).toISOString()).toBe('2026-07-01T04:00:00.000Z');
    expect(dayStart('2026-12-24', 'Asia/Tokyo').toISOString()).toBe('2026-12-23T15:00:00.000Z');
    expect(dayStart('2026-12-24', 'Not/AZone').toISOString()).toBe('2026-12-24T00:00:00.000Z');
  });
});

describe('context chips become search filters', () => {
  it('has no filters without chips', () => {
    expect(chipsToFilters([], NOW, ZONE)).toEqual({ area_ids: null, types: null, saved_after: null, saved_before: null, item_ids: null });
  });

  it('keeps every chosen Area', () => {
    expect(chipsToFilters([area(1, '✈️ Travel'), area(2, '🎈 Fun')], NOW, ZONE).area_ids).toEqual([id(1), id(2)]);
  });

  it('turns a type chip into the types of PRD section 5', () => {
    const types = (group: string) => chipsToFilters([{ kind: 'type', group, label: group } as Chip], NOW, ZONE).types;
    expect(types('videos')).toEqual(['reel', 'video']);
    expect(types('screenshots')).toEqual(['screenshot', 'photo']);
    expect(types('documents')).toEqual(['document', 'article', 'note']);
    expect(types('chats')).toEqual(['chat']);
    expect(types('recordings')).toEqual(['recording']);
  });

  it('reads the period in the person’s own time zone', () => {
    const period = (value: string) => chipsToFilters([{ kind: 'period', period: value, label: value } as Chip], NOW, ZONE);
    expect(period('week')).toMatchObject({ saved_after: '2026-12-18T05:00:00.000Z', saved_before: null });
    expect(period('month')).toMatchObject({ saved_after: '2026-11-25T05:00:00.000Z', saved_before: null });
    expect(period('earlier')).toMatchObject({ saved_after: null, saved_before: '2026-11-25T05:00:00.000Z' });
    // Late evening in New York is already the next day in Tokyo.
    expect(chipsToFilters([{ kind: 'period', period: 'week', label: 'This week' }], new Date('2026-12-24T23:30:00.000Z'), 'Asia/Tokyo').saved_after).toBe('2026-12-18T15:00:00.000Z');
  });

  it('narrows to one save, and a photo chip filters nothing', () => {
    expect(chipsToFilters([{ kind: 'item', id: id(7), label: 'Hot pot night' }], NOW, ZONE).item_ids).toEqual([id(7)]);
    expect(chipsToFilters([{ kind: 'photo', label: 'Photo, this question only' }], NOW, ZONE)).toEqual(chipsToFilters([], NOW, ZONE));
  });
});

describe('what the model asks for is cut down to the chips', () => {
  const chips = chipsToFilters([area(1, 'Travel'), { kind: 'type', group: 'videos', label: 'Videos' }, { kind: 'period', period: 'week', label: 'This week' }], NOW, ZONE);

  it('can only narrow, never widen', () => {
    const asked = narrowFilters(chips, { area_ids: [id(1), id(9)], types: ['reel', 'document'], saved_after: '2026-01-01T00:00:00.000Z', saved_before: '2026-12-20T00:00:00.000Z', item_ids: [id(5)] });
    expect(asked.area_ids).toEqual([id(1)]);
    expect(asked.types).toEqual(['reel']);
    expect(asked.saved_after).toBe('2026-12-18T05:00:00.000Z');
    expect(asked.saved_before).toBe('2026-12-20T00:00:00.000Z');
    expect(asked.item_ids).toEqual([id(5)]);
  });

  it('matches nothing when the model asks only for what is outside', () => {
    expect(narrowFilters(chips, { area_ids: [id(9)] }).area_ids).toEqual([]);
    expect(narrowFilters(chips, { types: ['document'] }).types).toEqual([]);
    const one = chipsToFilters([{ kind: 'item', id: id(7), label: 'x' }], NOW, ZONE);
    expect(narrowFilters(one, { item_ids: [id(8)] }).item_ids).toEqual([]);
  });

  it('passes the model’s filters through when there are no chips', () => {
    const none = chipsToFilters([], NOW, ZONE);
    expect(narrowFilters(none, { types: ['screenshot'] }).types).toEqual(['screenshot']);
    expect(narrowFilters(none, {})).toEqual(none);
  });

  it('says whether a save is inside the filters', () => {
    const save = { id: id(5), type: 'reel', captured_at: '2026-12-20T12:00:00.000Z', area_ids: [id(1)] };
    expect(matchesFilters(save, chips)).toBe(true);
    expect(matchesFilters({ ...save, area_ids: [id(2)] }, chips)).toBe(false);
    expect(matchesFilters({ ...save, type: 'document' }, chips)).toBe(false);
    expect(matchesFilters({ ...save, captured_at: '2026-12-01T12:00:00.000Z' }, chips)).toBe(false);
    expect(matchesFilters(save, { ...chips, item_ids: [id(6)] })).toBe(false);
    expect(matchesFilters(save, chipsToFilters([], NOW, ZONE))).toBe(true);
  });
});

describe('the request', () => {
  const send = { action: 'send', conversation_id: id(1), message: { id: id(2), text: 'where should I eat in Tokyo' }, chips: [] };

  it('accepts a question, with or without context', () => {
    expect(ChatRequest.safeParse(send).success).toBe(true);
    expect(ChatRequest.safeParse({ ...send, chips: [area(1, 'Travel')], timezone: ZONE, location: { lat: 35.67, lng: 139.76, accuracy: 20, place: 'Hibiya, Tokyo' } }).success).toBe(true);
    expect(ChatRequest.safeParse({ ...send, photo: { mime: 'image/jpeg', data: 'aGVsbG8=' } }).success).toBe(true);
    expect(ChatRequest.safeParse({ action: 'suggest' }).success).toBe(true);
  });

  it('refuses what it does not understand', () => {
    const bad = [
      { ...send, message: { id: id(2), text: '   ' } },
      { ...send, message: { id: 'nope', text: 'hi' } },
      { ...send, conversation_id: 'nope' },
      { ...send, chips: [{ kind: 'area', id: 'nope', label: 'x' }] },
      { ...send, chips: [{ kind: 'type', group: 'books', label: 'x' }] },
      { ...send, location: { lat: 135, lng: 0 } },
      { ...send, photo: { mime: 'image/gif', data: 'aGVsbG8=' } },
      { ...send, message: { id: id(2), text: 'x'.repeat(4001) } },
      { action: 'delete' },
    ];
    for (const body of bad) expect(ChatRequest.safeParse(body).success, JSON.stringify(body).slice(0, 80)).toBe(false);
  });
});

describe('what the model may show', () => {
  it('names saves by id and nothing else', () => {
    expect(CardSpec.safeParse({ kind: 'save', item_id: id(1) }).success).toBe(true);
    expect(CardSpec.safeParse({ kind: 'places', item_id: id(1) }).success).toBe(true);
    expect(CardSpec.safeParse({ kind: 'checklist', item_id: id(1) }).success).toBe(true);
    expect(CardSpec.safeParse({ kind: 'media', item_id: id(1), at_seconds: 134 }).success).toBe(true);
    expect(CardSpec.safeParse({ kind: 'near' }).success).toBe(true);
    expect(CardSpec.safeParse({ kind: 'label', text: 'From these reels' }).success).toBe(true);
    expect(CardSpec.safeParse({ kind: 'web', rows: [] }).success).toBe(false);
    expect(CardSpec.safeParse({ kind: 'save', item_id: 'nope' }).success).toBe(false);
  });
});

describe('source labels', () => {
  const save: Card = { kind: 'save', item_id: id(1), title: 'Rail passes: what each one covers', meta: '✈️ Travel · Document', type: 'document', thumb_path: null };
  const sources = [
    { title: 'Rail pass or pay as you go? A fare comparison', url: 'https://railfare.example/compare' },
    { title: 'Getting around Tokyo: transit cards explained', url: 'https://www.tokyotransit.example/cards' },
  ];

  it('labels text when the run found nothing in the saves', () => {
    const flow = answerFlow({ material: false });
    expect(flow.text()).toEqual([{ kind: 'label', text: NOT_FROM_YOUR_SAVES }]);
    expect(flow.text()).toEqual([]);
    expect(flow.finish()).toEqual([]);
  });

  it('leaves text alone when saves back it, and shows the cards after it', () => {
    const flow = answerFlow({ material: false });
    flow.found();
    flow.cards([save]);
    expect(flow.text()).toEqual([]);
    expect(flow.finish()).toEqual([save]);
  });

  it('adds the saves that were read when the model showed none', () => {
    const flow = answerFlow({ material: false });
    flow.found();
    expect(flow.text()).toEqual([]);
    expect(flow.finish([save])).toEqual([save]);
    const shown = answerFlow({ material: false });
    shown.found();
    shown.cards([save]);
    expect(shown.finish([{ ...save, item_id: id(2) }])).toEqual([save]);
  });

  it('does not label a plain reply or a follow-up in a conversation that already has saves', () => {
    const plain = answerFlow({ material: false });
    plain.plain();
    expect(plain.text()).toEqual([]);
    expect(answerFlow({ material: true }).text()).toEqual([]);
  });

  it('puts the saves first, then “Not from your saves”, then “From the web” with the provider’s rows', () => {
    const flow = answerFlow({ material: false });
    flow.found();
    expect(flow.text()).toEqual([]);
    flow.cards([save]);
    expect(flow.web(sources)).toEqual([save, { kind: 'label', text: NOT_FROM_YOUR_SAVES }]);
    expect(flow.text()).toEqual([]);
    expect(flow.finish()).toEqual([
      { kind: 'label', text: FROM_THE_WEB },
      {
        kind: 'web',
        rows: [
          { title: 'Rail pass or pay as you go? A fare comparison', url: 'https://railfare.example/compare', site: 'railfare.example' },
          { title: 'Getting around Tokyo: transit cards explained', url: 'https://www.tokyotransit.example/cards', site: 'tokyotransit.example' },
        ],
      },
    ]);
  });

  it('labels general knowledge once, with or without a web search', () => {
    const flow = answerFlow({ material: true });
    expect(flow.beyond()).toEqual([{ kind: 'label', text: NOT_FROM_YOUR_SAVES }]);
    expect(flow.beyond()).toEqual([]);
    expect(flow.web([])).toEqual([]);
    expect(flow.text()).toEqual([]);
    expect(flow.finish()).toEqual([]);
  });

  it('never repeats a web page and keeps at most six', () => {
    const flow = answerFlow({ material: false });
    flow.web([...sources, sources[0], ...Array.from({ length: 9 }, (_, n) => ({ title: `Page ${n}`, url: `https://site${n}.example/` }))]);
    const web = flow.finish().find((card) => card.kind === 'web');
    expect(web?.kind === 'web' && web.rows.length).toBe(6);
    expect(web?.kind === 'web' && new Set(web.rows.map((row) => row.url)).size).toBe(6);
  });

  it('drops a reserved label the model tries to write itself', () => {
    const flow = answerFlow({ material: false });
    flow.found();
    flow.cards([{ kind: 'label', text: 'From the web' }, { kind: 'label', text: ' not from your saves ' }, { kind: 'label', text: 'From these reels' }, save]);
    expect(flow.finish()).toEqual([{ kind: 'label', text: 'From these reels' }, save]);
  });

  it('reads the site from a link', () => {
    expect(webSite('https://www.tokyotransit.example/cards?x=1')).toBe('tokyotransit.example');
    expect(webSite('not a link')).toBe('');
  });
});

describe('the thinking timeline', () => {
  const hit = (n: number, type: string, areas: string[]) => ({ item_id: id(n), type, areas, title: `Save ${n}` });

  it('names a search by what it found', () => {
    expect(stepsFor('search_saves', {}, { hits: [1, 2, 3, 4, 5, 6].map((n) => hit(n, n < 5 ? 'reel' : 'document', ['Travel'])), library: { saves: 35, areas: 6 } })).toEqual([
      { icon: 'search', label: 'Searching your saves', detail: '6 saves in Travel' },
    ]);
    expect(stepsFor('search_saves', {}, { hits: [hit(1, 'document', ['Travel'])], library: { saves: 35, areas: 6 } })[0].detail).toBe('1 document in Travel');
    expect(stepsFor('search_saves', {}, { hits: [hit(1, 'reel', ['Travel']), hit(2, 'reel', ['Fun'])], library: { saves: 35, areas: 6 } })[0].detail).toBe('2 reels');
    expect(stepsFor('search_saves', {}, { hits: [], library: { saves: 30, areas: 6 } })[0].detail).toBe('30 saves in 6 Areas');
    expect(stepsFor('search_saves', {}, { hits: [], library: { saves: 0, areas: 0 } })[0]).toEqual({ icon: 'search', label: 'Checking your saves', detail: 'Nothing saved yet' });
    expect(stepsFor('search_saves', {}, { hits: [], library: { saves: 1, areas: 1 } })[0].detail).toBe('1 save in 1 Area');
  });

  it('names what it reads', () => {
    const reels = [1, 2, 3, 4].map((n) => ({ id: id(n), type: 'reel', title: `Reel ${n}` }));
    expect(stepsFor('get_item', {}, { items: reels })).toEqual([{ icon: 'video', label: 'Reading 4 reels', detail: 'Captions, on-screen text and audio' }]);
    expect(stepsFor('get_item', {}, { items: [{ id: id(1), type: 'screenshot', title: 'Hot pot night: the shopping list' }] })).toEqual([
      { icon: 'photo', label: 'Reading 1 screenshot', detail: 'Hot pot night: the shopping list' },
    ]);
    expect(stepsFor('get_item', {}, { items: [{ id: id(1), type: 'video', title: 'Talk', duration_seconds: 840 }] })).toEqual([{ icon: 'video', label: 'Reading 1 video', detail: '14 minutes, with transcript' }]);
    expect(
      stepsFor('get_item', {}, { items: [{ id: id(1), type: 'document', title: 'A' }, { id: id(2), type: 'chat', title: 'B' }, { id: id(3), type: 'screenshot', title: 'C' }] }),
    ).toEqual([{ icon: 'file', label: 'Reading 3 sources', detail: 'A document, an AI chat and a screenshot' }]);
    expect(stepsFor('get_item', {}, { items: [] })).toEqual([]);
  });

  it('names the cards it builds', () => {
    const places: Card = {
      kind: 'places',
      item_id: id(1),
      title: 'Six counters',
      meta: '6 places',
      total: 6,
      more: 'All 6, as an article',
      rows: ['Yurakucho, under the tracks', 'Shinjuku, west exit', 'Ebisu', 'Shimokitazawa'].map((neighborhood, n) => ({ name: `Place ${n}`, neighborhood, lat: null, lng: null })),
      neighborhoods: 6,
    };
    expect(stepsFor('show_cards', {}, { cards: [places] })).toEqual([{ icon: 'pin', label: 'Pulling places', detail: '6 places in 6 neighborhoods' }]);
    const list: Card = { kind: 'checklist', item_id: id(1), title: 'Hot pot night', rows: Array.from({ length: 8 }, (_, n) => ({ id: id(n + 1), text: `Item ${n}`, done: false })) };
    expect(stepsFor('show_cards', {}, { cards: [list] })).toEqual([{ icon: 'check', label: 'Pulling items', detail: '8 items' }]);
    expect(stepsFor('show_cards', {}, { cards: [{ kind: 'label', text: 'From these reels' }] })).toEqual([]);
  });

  it('names a reminder, a web search and a look at the map', () => {
    expect(
      stepsFor('create_reminder', { when_phrase: 'Saturday morning' }, { reminder: { title: 'Buy hot pot groceries', due_date: '2026-12-26', due_time: '09:00' }, item_title: 'Hot pot night: the shopping list' }),
    ).toEqual([
      { icon: 'clock', label: 'Reading the time', detail: 'Saturday morning is Sat, Dec 26, 9:00 AM' },
      { icon: 'link', label: 'Attaching the list', detail: 'Hot pot night: the shopping list' },
    ]);
    expect(stepsFor('create_reminder', {}, { reminder: { title: 'Call home', due_date: '2026-12-26', due_time: null }, item_title: null })).toEqual([
      { icon: 'clock', label: 'Reading the time', detail: 'Sat, Dec 26' },
    ]);
    expect(stepsFor('web_search', {}, { sources: [{}, {}] })).toEqual([{ icon: 'globe', label: 'Searching the web', detail: '2 results' }]);
    expect(stepsFor('web_search', {}, { sources: [{}] })[0].detail).toBe('1 result');
    expect(stepsFor('nearby_places', {}, { place: 'Hibiya, Tokyo', rows: [], total: 10, city: 'Tokyo' })).toEqual([
      { icon: 'loc', label: 'Checking where you are', detail: 'Hibiya, Tokyo' },
      { icon: 'pin', label: 'Measuring distance', detail: '10 saved places in Tokyo' },
    ]);
    // Nothing saved within reach: the step says so plainly instead of counting nothing.
    expect(stepsFor('nearby_places', {}, { place: 'Shibuya, Tokyo', rows: [], nearest: [{}, {}], within_km: 50, total: 0, city: 'Tokyo' })).toEqual([
      { icon: 'loc', label: 'Checking where you are', detail: 'Shibuya, Tokyo' },
      { icon: 'pin', label: 'Measuring distance', detail: 'Nothing within 50 km' },
    ]);
    expect(stepsFor('list_reminders', {}, { reminders: [{}, {}, {}] })).toEqual([{ icon: 'clock', label: 'Checking your reminders', detail: '3 reminders' }]);
    expect(stepsFor('plain_reply', {}, {})).toEqual([]);
  });

  it('says how long it thought', () => {
    expect(thoughtLabel(1)).toBe('Thought for 1 second');
    expect(thoughtLabel(6)).toBe('Thought for 6 seconds');
    expect(thoughtLabel(0.2)).toBe('Thought for 1 second');
  });
});

describe('cards', () => {
  it('writes a save’s caption as Areas, then type', () => {
    expect(saveMeta([{ name: 'Travel', emoji: '✈️' }], 'reel')).toBe('✈️ Travel · Reel');
    expect(saveMeta([{ name: 'Travel', emoji: '✈️' }, { name: 'Fun', emoji: '🎈' }], 'chat')).toBe('✈️ Travel, 🎈 Fun · Chat');
    expect(saveMeta([{ name: 'Travel', emoji: '' }], 'reel')).toBe('Travel · Reel');
    expect(saveMeta([], 'document')).toBe('Document');
  });

  it('writes a reminder’s time as the design does', () => {
    expect(reminderLine('2026-12-26', '09:00')).toBe('Sat, Dec 26 · 9:00 AM');
    expect(reminderLine('2026-12-26', '17:00:00')).toBe('Sat, Dec 26 · 5:00 PM');
    expect(reminderLine('2026-12-26', null)).toBe('Sat, Dec 26');
  });

  it('offers the morning, the late afternoon and the next morning', () => {
    expect(reminderTimeOptions({ due_date: '2026-12-26', due_time: '09:00' })).toEqual([
      { due_date: '2026-12-26', due_time: '09:00' },
      { due_date: '2026-12-26', due_time: '17:00' },
      { due_date: '2026-12-27', due_time: '09:00' },
    ]);
    // A time of the person's own stays the first choice.
    expect(reminderTimeOptions({ due_date: '2026-12-26', due_time: '14:30' })[0]).toEqual({ due_date: '2026-12-26', due_time: '14:30' });
    expect(reminderTimeOptions({ due_date: '2026-12-26', due_time: '14:30' })).toHaveLength(4);
    expect(reminderTimeOptions({ due_date: '2026-12-26', due_time: null })[0]).toEqual({ due_date: '2026-12-26', due_time: null });
  });

  it('writes a distance a person can read', () => {
    expect(distanceLabel(40)).toBe('40 m');
    expect(distanceLabel(349)).toBe('350 m');
    expect(distanceLabel(1240)).toBe('1.2 km');
    expect(distanceLabel(18400)).toBe('18 km');
    expect(distanceLabel(10_834_000)).toBe('10,834 km');
  });
});

describe('the drawer', () => {
  const row = (n: number, at: string) => ({ id: id(n), title: `Conversation ${n}`, summary: null, updated_at: at });

  it('groups conversations by Today, This week and Earlier, newest first', () => {
    const groups = conversationGroups(
      [row(1, '2026-12-10T12:00:00.000Z'), row(2, '2026-12-24T14:00:00.000Z'), row(3, '2026-12-21T12:00:00.000Z'), row(4, '2026-12-24T06:00:00.000Z'), row(5, '2026-12-24T04:00:00.000Z')],
      NOW,
      ZONE,
    );
    expect(groups.map((group) => [group.title, group.rows.map((entry) => entry.id)])).toEqual([
      ['Today', [id(2), id(4)]],
      // 04:00 UTC on the 24th is still the 23rd in New York.
      ['This week', [id(5), id(3)]],
      ['Earlier', [id(1)]],
    ]);
  });

  it('leaves out a group with nothing in it', () => {
    expect(conversationGroups([row(1, '2026-12-24T14:00:00.000Z')], NOW, ZONE).map((group) => group.title)).toEqual(['Today']);
    expect(conversationGroups([], NOW, ZONE)).toEqual([]);
  });
});

describe('the instructions the model gets', () => {
  const prompt = chatSystemPrompt({
    now: NOW,
    timeZone: ZONE,
    place: 'Hibiya, Tokyo',
    areas: [{ id: id(1), name: 'Travel', emoji: '✈️' }, { id: id(2), name: 'Fun', emoji: '🎈' }],
    goals: ['Eat well in Tokyo without the lines'],
    facts: ['Planning a trip to Japan in January'],
    chips: [area(1, '✈️ Travel'), { kind: 'period', period: 'week', label: 'This week' }],
    webSearch: true,
    hasPhoto: false,
  });

  it('carries the date, the time, the zone and the place', () => {
    expect(prompt).toContain('Thursday, December 24, 2026');
    expect(prompt).toContain('10:00 AM');
    expect(prompt).toContain(ZONE);
    expect(prompt).toContain('Hibiya, Tokyo');
  });

  it('carries the Areas, goals, facts and the context chips', () => {
    expect(prompt).toContain('Travel');
    expect(prompt).toContain(id(1));
    expect(prompt).toContain('Eat well in Tokyo without the lines');
    expect(prompt).toContain('Planning a trip to Japan in January');
    expect(prompt).toContain('This week');
  });

  it('states the rules for sources', () => {
    expect(prompt).toContain('show_cards');
    expect(prompt).toContain('beyond_saves');
    expect(prompt).toContain('plain_reply');
    expect(prompt).toContain('web_search');
  });

  it('keeps the web for what the saves do not cover (PRD section 3)', () => {
    expect(prompt).toContain('Use web_search only when the saves do not cover the question');
    expect(prompt).toContain('When the saves answer it, do not search the web');
  });

  it('says what to do when nothing saved is near (no tool talk, no address question)', () => {
    expect(prompt).toContain('nothing they saved is near them');
    expect(prompt).toContain('name the closest one');
    expect(prompt).toContain('Never talk about a lookup, a search or a tool');
  });

  it('tells the model when a nearby question came without a location', () => {
    const missing = chatSystemPrompt({ now: NOW, timeZone: ZONE, place: null, areas: [], goals: [], facts: [], chips: [], webSearch: false, hasPhoto: false, locationMissing: true });
    expect(missing).toContain('the phone did not share where they are');
    expect(missing).toContain('Do not ask them for an address');
    expect(prompt).not.toContain('the phone did not share where they are');
  });

  it('leaves out what it does not have', () => {
    const bare = chatSystemPrompt({ now: NOW, timeZone: ZONE, place: null, areas: [], goals: [], facts: [], chips: [], webSearch: false, hasPhoto: false });
    expect(bare).not.toContain('Hibiya');
    expect(bare).not.toContain('web_search');
    expect(bare).not.toContain('Goals');
  });
});

describe('answer text', () => {
  // Taken from a real answer: OpenAI's web search writes its own citations into the text.
  const real =
    'I didn’t find any coffee spots nearby in your saves. Try Turret Coffee for its signature latte—it’s about a minute from Exit 2 of the metro, and its listed Saturday opening time is 7 a.m. ([tabelog.com](https://tabelog.com/en/tokyo/A1313/A131301/13162482/?utm_source=openai))';

  it('drops a citation in brackets, with the space before it', () => {
    expect(cleanAnswerText(real)).toBe(
      'I didn’t find any coffee spots nearby in your saves. Try Turret Coffee for its signature latte—it’s about a minute from Exit 2 of the metro, and its listed Saturday opening time is 7 a.m.',
    );
    expect(cleanAnswerText('It opens at 7 ([tabelog.com](https://tabelog.com/a?utm_source=openai)). Go early.')).toBe('It opens at 7. Go early.');
  });

  it('keeps the words of a link and drops its address', () => {
    expect(cleanAnswerText('See [Turret Coffee](https://example.com/turret) near Exit 2.')).toBe('See Turret Coffee near Exit 2.');
  });

  it('drops a bare address', () => {
    expect(cleanAnswerText('More at https://tabelog.com/en/tokyo?utm_source=openai today.')).toBe('More at today.');
  });

  it('leaves ordinary text alone', () => {
    const plain = 'You saved four reels (two from October). Sushi Nami is [cash only] and opens at 11:30.';
    expect(cleanAnswerText(plain)).toBe(plain);
  });

  it('cleans streamed text the same way, wherever the chunks break', () => {
    for (const size of [1, 2, 3, 5, 8, 13, 40]) {
      const cleaner = createTextCleaner();
      let out = '';
      for (let at = 0; at < real.length; at += size) out += cleaner.push(real.slice(at, at + size));
      out += cleaner.flush();
      expect(out, `chunks of ${size}`).toBe(cleanAnswerText(real));
    }
  });

  it('does not hold back ordinary words while streaming', () => {
    const cleaner = createTextCleaner();
    expect(cleaner.push('Sushi Nami is ')).toBe('Sushi Nami is');
    expect(cleaner.push('close.')).toBe(' close.');
    expect(cleaner.flush()).toBe('');
  });
});

describe('conversation titles', () => {
  it('turns Title Case into sentence case', () => {
    expect(sentenceCaseTitle('Finding a Saved Place', 'Which of my saved places is closest to me? What address should I use as your starting point?')).toBe('Finding a saved place');
    expect(sentenceCaseTitle('Tokyo Dining Options', 'where should I eat in Tokyo. You saved four reels about eating in Tokyo.')).toBe('Tokyo dining options');
  });

  it('keeps names that the conversation itself writes with a capital', () => {
    expect(sentenceCaseTitle('Coffee near Turret', 'Coffee near me. Try Turret Coffee for its signature latte.')).toBe('Coffee near Turret');
    expect(sentenceCaseTitle('Cambridge Places to Try', 'Places I want to try in Cambridge.')).toBe('Cambridge places to try');
  });

  it('keeps short capitals such as PM and AI, and a title already in sentence case', () => {
    expect(sentenceCaseTitle('PM Interview Prep', 'my PM interview guide')).toBe('PM interview prep');
    expect(sentenceCaseTitle('Closest saved place', 'which is closest')).toBe('Closest saved place');
  });
});
