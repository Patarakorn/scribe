import { describe, expect, it } from 'vitest';

import { fakeChatStep, fakeCoverPick, fakeSuggestions, fakeEmbedding, fakeExtract, fakeTriageRaw, fakeUnderstandRaw, fakeWebSources, type FakeChatInput } from '../src/fake-ai';
import { isLowConfidence, normalizeTriage } from '../src/triage';
import { normalizeUnderstand } from '../src/understand';

const id = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const areas = [
  { id: id(1), name: 'School', emoji: '🎓' },
  { id: id(2), name: 'Sports', emoji: '🏀' },
  { id: id(3), name: 'Fun', emoji: '🎈' },
  { id: id(4), name: 'Travel', emoji: '✈️' },
  { id: id(5), name: 'Career', emoji: '💼' },
  { id: id(6), name: 'Building', emoji: '🛠️' },
];
const today = '2026-12-24';

// The stand-in model used by local runs and screen tests. Its answers are fixed, so flows can assert on them.
describe('stand-in triage', () => {
  it('files the grocery screenshot in Fun and suggests a Saturday reminder', () => {
    const result = normalizeTriage(fakeTriageRaw({ type: 'screenshot', width: 900, height: 1948, areas, today }), areas)!;
    expect(result.areas[0]).toEqual({ area_id: id(3), confidence: 0.86 });
    expect(result.reminder).toEqual({ title: 'Buy groceries', due_date: '2026-12-26', due_time: '10:00', repeat: null });
    expect(result.kind).toBe('screenshot');
  });

  it('files the six batch screenshots four in Fun and two in School', () => {
    const heights = [1500, 1600, 1700, 1800, 1900, 2000];
    const picked = heights.map((height) => normalizeTriage(fakeTriageRaw({ type: 'screenshot', width: 1000, height, areas, today }), areas)!.areas[0].area_id);
    expect(picked).toEqual([id(3), id(3), id(3), id(3), id(1), id(1)]);
  });

  it('files a note by its words, like the prototype', () => {
    const building = normalizeTriage(fakeTriageRaw({ type: 'note', text: 'Ship the agent permissions feature', areas, today }), areas)!;
    expect(building.areas[0].area_id).toBe(id(6));
    expect(isLowConfidence(building)).toBe(false);
  });

  it('proposes Hosting for the hot pot note, with a Saturday reminder', () => {
    const text = 'Hot pot Saturday: two broths, one mild and one spicy. Borrow a second induction burner.';
    const result = normalizeTriage(fakeTriageRaw({ type: 'note', text, areas, today }), areas)!;
    expect(isLowConfidence(result)).toBe(true);
    expect(result.new_area).toEqual({ name: 'Hosting', emoji: '🍲' });
    expect(result.reminder).toEqual({ title: 'Hot pot Saturday', due_date: '2026-12-26', due_time: null, repeat: null });
  });

  it('proposes an Area for someone who has none yet', () => {
    const result = normalizeTriage(fakeTriageRaw({ type: 'note', text: 'Lecture notes for the exam', areas: [], today }), [])!;
    expect(result.new_area).toEqual({ name: 'School', emoji: '🎓' });
  });
});

describe('stand-in pipeline', () => {
  it('reads the grocery screenshot as a checkable list', () => {
    const text = fakeExtract({ type: 'screenshot', width: 900, height: 1948, text: null, attempt: 1 }).text;
    expect(text).toContain('Napa cabbage');
    const result = normalizeUnderstand(fakeUnderstandRaw({ type: 'screenshot', width: 900, height: 1948, rawText: text, areas, today }), {
      type: 'screenshot',
      areas,
      goals: [],
      turns: [],
    })!;
    expect(result.view).toBe('list');
    expect(result.title).toBe('Hot pot night groceries');
    expect(result.actionables.length).toBe(8);
  });

  it('fails once on the marked fixtures, then reads them', () => {
    expect(() => fakeExtract({ type: 'screenshot', width: 1000, height: 2000, text: null, attempt: 1 })).toThrow();
    expect(fakeExtract({ type: 'screenshot', width: 1000, height: 2000, text: null, attempt: 2 }).text).toContain('Office hours');
    expect(() => fakeExtract({ type: 'note', text: 'An unreadable scan', width: null, height: null, attempt: 1 })).toThrow();
    expect(fakeExtract({ type: 'note', text: 'An unreadable scan', width: null, height: null, attempt: 2 }).text).toBe('An unreadable scan');
  });

  it('titles a note with its first sentence and keeps its words', () => {
    const text = 'Hot pot Saturday: two broths, one mild and one spicy. Borrow a second induction burner.';
    const result = normalizeUnderstand(fakeUnderstandRaw({ type: 'note', width: null, height: null, rawText: text, areas, today }), {
      type: 'note',
      areas,
      goals: [],
      turns: [],
    })!;
    expect(result.title).toBe('Hot pot Saturday');
  });

  it('turns a pasted chat into a thread', () => {
    const rawText = 'You said:\nHow should I scope agent permissions?\n\nChatGPT said:\nStart with read-only tools.';
    const turns = [
      { role: 'user' as const, text: 'How should I scope agent permissions?' },
      { role: 'assistant' as const, text: 'Start with read-only tools.' },
    ];
    const result = normalizeUnderstand(fakeUnderstandRaw({ type: 'chat', width: null, height: null, rawText, areas, today }), {
      type: 'chat',
      areas,
      goals: [],
      turns,
    })!;
    expect(result.view).toBe('thread');
    expect(result.area_ids).toEqual([id(6)]);
  });

  it('reads the concert flyer as an event with a time, a venue and the small print', () => {
    const text = fakeExtract({ type: 'photo', width: 1080, height: 1620, text: null, attempt: 1 }).text;
    expect(text).toContain('Sanders Theatre');
    const result = normalizeUnderstand(fakeUnderstandRaw({ type: 'photo', width: 1080, height: 1620, rawText: text, areas, today }), { type: 'photo', areas, goals: [], turns: [] })!;
    expect(result.view).toBe('event');
    expect(result.title).toBe('Winter concert at Sanders Theatre');
    expect(result.view_data).toMatchObject({
      title: 'Winter concert',
      organizer: 'University Symphony',
      starts_at: '2027-01-16T20:00:00',
      timezone: 'America/New_York',
      venue: 'Sanders Theatre',
      address: '45 Quincy St, Cambridge',
      details: [
        { label: 'Price', value: 'Students $10 · General $25' },
        { label: 'Doors open', value: '7:30 PM' },
        { label: 'What to bring', value: 'Your student ID' },
        { label: 'Program', value: 'Sibelius, Tchaikovsky' },
      ],
    });
    expect(result.actionables.length).toBeGreaterThan(0);
  });

  it('writes the article again around a context note', () => {
    const rawText = 'Hot pot Saturday: two broths, one mild and one spicy.';
    const input = { type: 'note' as const, width: null, height: null, rawText, areas, today };
    const plain = normalizeUnderstand(fakeUnderstandRaw(input), { type: 'note', areas, goals: [], turns: [] })!;
    const noted = normalizeUnderstand(fakeUnderstandRaw({ ...input, contextNote: 'Ana is vegetarian' }), { type: 'note', areas, goals: [], turns: [] })!;
    expect(JSON.stringify(plain.article)).not.toContain('Ana is vegetarian');
    expect(noted.article!.blocks[0]).toEqual({ type: 'p', text: 'With your note in mind: Ana is vegetarian' });
    expect(noted.article!.blocks.slice(1)).toEqual(plain.article!.blocks);
  });

  it('reads the note with a link whose own words name no topic, as the real model would', () => {
    // The seeded tsukemen reel says nothing about travel; its note does. A note edit must not move it to Fun (e2e 21).
    const rawText = 'Tsukemen, explained in ninety seconds\n\nHow to order it, dip it and finish the broth.\n\nTsukemen is ramen taken apart.';
    const input = { type: 'reel' as const, width: null, height: null, rawText, areas, today };
    const read = (contextNote?: string) => normalizeUnderstand(fakeUnderstandRaw({ ...input, contextNote }), { type: 'reel', areas, goals: [], turns: [] })!.area_ids;
    expect(read()).toEqual([id(3)]);
    expect(read('For the January trip. We land at Haneda on the 3rd. Ana is vegetarian.')).toEqual([id(4)]);
    // A save that names its own topic keeps it, whatever the note's words.
    const gym = { ...input, rawText: 'Push day at the gym\n\nFive movements.' };
    expect(normalizeUnderstand(fakeUnderstandRaw({ ...gym, contextNote: 'For the trip' }), { type: 'reel', areas, goals: [], turns: [] })!.area_ids).toEqual([id(2)]);
  });

  it('picks a cover subject from the Area and what is saved in it', () => {
    expect(fakeCoverPick({ name: 'Fun', emoji: '🎈', titles: ['Hot pot night groceries'] })).toEqual({
      subject: 'A still life for Fun: Hot pot night groceries',
      style: 'painting',
      focus: 'center',
    });
  });
});

// ------------------------------------------------------------------ Ask (M3)


const cosine = (a: number[], b: number[]) => a.reduce((sum, value, index) => sum + value * b[index], 0);

describe('stand-in embeddings', () => {
  it('are unit vectors of the asked size, the same every time', () => {
    const vector = fakeEmbedding('Where to eat in Tokyo', 1536);
    expect(vector).toHaveLength(1536);
    expect(Math.abs(cosine(vector, vector) - 1)).toBeLessThan(1e-6);
    expect(fakeEmbedding('Where to eat in Tokyo', 1536)).toEqual(vector);
  });

  it('put texts that share words closer than texts that do not', () => {
    const question = fakeEmbedding('where should I eat in Tokyo', 1536);
    const near = cosine(question, fakeEmbedding('Six counters worth the wait in Tokyo. Places to eat.', 1536));
    const far = cosine(question, fakeEmbedding('A 25-minute push day with two dumbbells', 1536));
    expect(near).toBeGreaterThan(0.3);
    expect(far).toBeLessThan(0.05);
  });

  it('ignore small words, case and plurals', () => {
    const a = fakeEmbedding('The grocery LIST', 1536);
    const b = fakeEmbedding('groceries lists', 1536);
    expect(cosine(a, b)).toBeGreaterThan(0.99);
    expect(cosine(fakeEmbedding('what was on my', 1536), fakeEmbedding('push day', 1536))).toBe(0);
  });
});

describe('stand-in chat model', () => {
  const sid = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
  const hit = (n: number, type: string, title: string, snippet: string, more: Record<string, unknown> = {}) => ({ item_id: sid(n), type, title, dek: '', snippet, areas: ['Travel'], places: 0, actionables: 0, view: 'article', ...more });
  const base: FakeChatInput = { question: '', today: '2026-12-24', hasLocation: false, hasPhoto: false, shown: [], results: [] };
  const tool = (name: string, input: unknown, output: unknown) => ({ tool: name, input, output });
  const library = { saves: 35, areas: 6 };

  const tokyoHits = [
    hit(1, 'reel', 'Six counters worth the wait in Tokyo', 'Where to eat in Tokyo: six places.', { places: 6 }),
    hit(2, 'reel', 'Tsukemen, explained in ninety seconds', 'How to eat tsukemen in Tokyo.'),
    hit(3, 'reel', 'Where Ebisu eats after midnight', 'Late places to eat in Tokyo.'),
    hit(4, 'reel', 'Old-school coffee shops for slow mornings', 'Where to eat breakfast in Tokyo.'),
    hit(5, 'document', 'Rail passes: what each one covers', 'Rail passes for Tokyo and beyond.'),
    hit(6, 'chat', 'A Kyoto ryokan shortlist', 'Ryokan options for the Japan trip after Tokyo.'),
  ];

  it('searches first', () => {
    expect(fakeChatStep({ ...base, question: 'where should I eat in Tokyo' })).toEqual({ calls: [{ tool: 'search_saves', input: { query: 'where should I eat in Tokyo' } }] });
  });

  it('answers the Tokyo question with a places card, a label and two saves', () => {
    const question = 'where should I eat in Tokyo';
    const searched = [tool('search_saves', {}, { hits: tokyoHits, library })];
    expect(fakeChatStep({ ...base, question, results: searched })).toEqual({ calls: [{ tool: 'get_item', input: { ids: [sid(1), sid(2), sid(3), sid(4)] } }] });
    const read = [...searched, tool('get_item', {}, { items: [] })];
    expect(fakeChatStep({ ...base, question, results: read })).toEqual({
      calls: [
        {
          tool: 'show_cards',
          input: { cards: [{ kind: 'places', item_id: sid(1) }, { kind: 'label', text: 'From these reels' }, { kind: 'save', item_id: sid(1) }, { kind: 'save', item_id: sid(2) }] },
        },
      ],
    });
    const shown = [...read, tool('show_cards', {}, { shown: 4 })];
    expect(fakeChatStep({ ...base, question, results: shown })).toEqual({
      text: 'You saved four reels about eating in Tokyo this fall. One of them names six places, and all six sit on two train lines.',
    });
  });

  it('answers the grocery question with the checklist and its save', () => {
    const question = 'what was on my grocery list?';
    const hits = [hit(7, 'screenshot', 'Hot pot night: the shopping list', 'Grocery list for hot pot night.', { actionables: 8, view: 'list', areas: ['Fun'] }), hit(8, 'reel', 'Hot pot broth, two ways', 'Broth for hot pot.', { areas: ['Fun'] })];
    const read = [tool('search_saves', {}, { hits, library }), tool('get_item', {}, { items: [] })];
    expect(fakeChatStep({ ...base, question, results: read.slice(0, 1) })).toEqual({ calls: [{ tool: 'get_item', input: { ids: [sid(7)] } }] });
    expect(fakeChatStep({ ...base, question, results: read })).toEqual({ calls: [{ tool: 'show_cards', input: { cards: [{ kind: 'checklist', item_id: sid(7) }, { kind: 'save', item_id: sid(7) }] } }] });
    expect(fakeChatStep({ ...base, question, results: [...read, tool('show_cards', {}, { shown: 2 })] }).text).toContain('hot pot night');
  });

  it('sets a reminder for what the last answer showed', () => {
    const question = 'remind me Saturday morning to buy these';
    const shown = [{ kind: 'checklist', item_id: sid(7), title: 'Hot pot night' }];
    expect(fakeChatStep({ ...base, question, shown })).toEqual({
      calls: [{ tool: 'create_reminder', input: { title: 'Buy hot pot groceries', due_date: '2026-12-26', due_time: '09:00', when_phrase: 'Saturday morning', item_id: sid(7) } }],
    });
    expect(fakeChatStep({ ...base, question, shown, results: [tool('create_reminder', {}, { reminder: {} })] })).toEqual({ text: 'Done. I’ll remind you Saturday morning, with the list attached.' });
    // With nothing on screen, the words after "to" are the title.
    expect(fakeChatStep({ ...base, question: 'remind me tomorrow to call the landlord' }).calls?.[0]).toEqual({
      tool: 'create_reminder',
      input: { title: 'Call the landlord', due_date: '2026-12-25', due_time: null, when_phrase: 'tomorrow', item_id: null },
    });
  });

  it('answers a video question with a media card at its second chapter', () => {
    const question = 'that YouTube video on agent harnesses';
    const hits = [
      hit(9, 'video', 'What an agent harness actually does', 'A YouTube video about the agent harness.', { areas: ['Building'] }),
      hit(10, 'chat', 'Permissions: prompt or harness?', 'The AI chat about the agent talk.', { areas: ['Building'] }),
      hit(11, 'video', 'Fix a flat jump shot in three cues', 'A YouTube video.', { areas: ['Sports'] }),
    ];
    const searched = [tool('search_saves', {}, { hits, library })];
    expect(fakeChatStep({ ...base, question, results: searched })).toEqual({ calls: [{ tool: 'get_item', input: { ids: [sid(9)] } }] });
    const read = [...searched, tool('get_item', {}, { items: [{ id: sid(9), marks: [{ time: 42, label: 'The loop' }, { time: 134, label: 'Tools' }] }] })];
    expect(fakeChatStep({ ...base, question, results: read })).toEqual({
      calls: [{ tool: 'show_cards', input: { cards: [{ kind: 'media', item_id: sid(9), at_seconds: 134 }, { kind: 'save', item_id: sid(9) }, { kind: 'save', item_id: sid(10) }] } }],
    });
  });

  it('answers a document question with the save and the others in its Area', () => {
    const question = 'my PM interview guide';
    const hits = [
      hit(12, 'document', 'Your PM interview guide, in one place', 'PM interview guide.', { areas: ['Career'] }),
      hit(13, 'chat', 'Five stories for behavioral rounds', 'Stories for the PM interview.', { areas: ['Career'] }),
      hit(14, 'screenshot', 'Mock interview feedback, by hand', 'Feedback from a mock PM interview.', { areas: ['Career'] }),
      hit(15, 'document', 'Resume, December version', 'Resume.', { areas: ['Career'] }),
    ];
    const read = [tool('search_saves', {}, { hits, library }), tool('get_item', {}, { items: [] })];
    expect(fakeChatStep({ ...base, question, results: read })).toEqual({
      calls: [{ tool: 'show_cards', input: { cards: [{ kind: 'save', item_id: sid(12) }, { kind: 'label', text: 'Also in Career' }, { kind: 'save', item_id: sid(13) }, { kind: 'save', item_id: sid(14) }] } }],
    });
  });

  it('goes to the web for a question the saves only half answer', () => {
    const question = 'is a rail pass worth it for five days in Tokyo?';
    const hits = [hit(5, 'document', 'Rail passes: what each one covers', 'Rail pass fares for Tokyo.')];
    const searched = [tool('search_saves', {}, { hits, library })];
    expect(fakeChatStep({ ...base, question, results: searched })).toEqual({ calls: [{ tool: 'show_cards', input: { cards: [{ kind: 'save', item_id: sid(5) }] } }] });
    const shown = [...searched, tool('show_cards', {}, { shown: 1 })];
    expect(fakeChatStep({ ...base, question, results: shown })).toEqual({
      text: 'Your rail pass PDF only covers the national pass, and by its own table that pays off once you add a long round trip.',
      calls: [{ tool: 'web_search', input: { query: question } }],
    });
    const web = [...shown, tool('web_search', {}, { sources: fakeWebSources(question) })];
    expect(fakeChatStep({ ...base, question, results: web }).text).toContain('prepaid transit card');
    expect(fakeChatStep({ ...base, question, results: web }).calls).toBeUndefined();
  });

  it('goes to the web when the saves have nothing and the question is about the world', () => {
    const question = 'how much is a taxi from Haneda to Shibuya?';
    const searched = [tool('search_saves', {}, { hits: [], library })];
    expect(fakeChatStep({ ...base, question, results: searched })).toEqual({ calls: [{ tool: 'web_search', input: { query: question } }] });
    expect(fakeChatStep({ ...base, question, results: [...searched, tool('web_search', {}, { sources: fakeWebSources(question) })] }).text).toBeTruthy();
  });

  it('says so when nothing is found, and explains itself when asked', () => {
    const searched = [tool('search_saves', {}, { hits: [], library })];
    expect(fakeChatStep({ ...base, question: 'my dentist appointment', results: searched })).toEqual({ calls: [{ tool: 'plain_reply', input: { kind: 'nothing_found' } }] });
    expect(fakeChatStep({ ...base, question: 'my dentist appointment', results: [...searched, tool('plain_reply', {}, {})] })).toEqual({});
    expect(fakeChatStep({ ...base, question: 'What can I ask?' })).toEqual({ calls: [{ tool: 'plain_reply', input: { kind: 'help' } }] });
  });

  it('measures distance for a question about nearby places, and asks for location without it', () => {
    const question = 'sushi near me';
    expect(fakeChatStep({ ...base, question, hasLocation: true })).toEqual({ calls: [{ tool: 'nearby_places', input: { query: 'sushi' } }] });
    const rows = [{ item_id: sid(1), name: 'Sushi Nami', distance_m: 380 }, { item_id: sid(1), name: 'Tsukemen Roku', distance_m: 6100 }];
    const near = [tool('nearby_places', {}, { rows, total: 10, place: 'Hibiya, Tokyo' })];
    expect(fakeChatStep({ ...base, question, hasLocation: true, results: near })).toEqual({ calls: [{ tool: 'show_cards', input: { cards: [{ kind: 'near' }, { kind: 'save', item_id: sid(1) }] } }] });
    expect(fakeChatStep({ ...base, question, hasLocation: true, results: [...near, tool('show_cards', {}, { shown: 2 })] }).text).toContain('Sushi Nami');
    expect(fakeChatStep({ ...base, question })).toEqual({ calls: [{ tool: 'plain_reply', input: { kind: 'chat' } }] });
    expect(fakeChatStep({ ...base, question, results: [tool('plain_reply', {}, {})] }).text).toContain('location');
  });

  it('names the closest saved place when nothing is within reach, with its save and no map', () => {
    const question = 'which of my saved places is closest to me';
    const nearest = [{ item_id: sid(1), name: 'Sushi Nami', neighborhood: 'Yurakucho', distance: '10,834 km' }];
    const far = [tool('nearby_places', {}, { rows: [], total: 0, nearest, within_km: 50 })];
    expect(fakeChatStep({ ...base, question, hasLocation: true, results: far })).toEqual({ calls: [{ tool: 'show_cards', input: { cards: [{ kind: 'save', item_id: sid(1) }] } }] });
    expect(fakeChatStep({ ...base, question, hasLocation: true, results: [...far, tool('show_cards', {}, { shown: 1 })] }).text).toBe(
      'Nothing you saved is near you. The closest is Sushi Nami in Yurakucho, about 10,834 km away.',
    );
  });

  it('describes a photo sent with the question, as general knowledge', () => {
    const question = 'what is this?';
    expect(fakeChatStep({ ...base, question, hasPhoto: true })).toEqual({ calls: [{ tool: 'beyond_saves', input: { source: 'general' } }] });
    expect(fakeChatStep({ ...base, question, hasPhoto: true, results: [tool('beyond_saves', {}, {})] }).text).toContain('photo');
  });

  it('has two fixed web results on example domains', () => {
    const sources = fakeWebSources('anything');
    expect(sources).toHaveLength(2);
    for (const source of sources) expect(new URL(source.url).hostname.endsWith('.example')).toBe(true);
  });
});

describe('stand-in starter chips', () => {
  it('never offers the same chip twice, even when the same page was saved twice', () => {
    const page = { title: 'Spaced repetition, explained', type: 'article' };
    const chips = fakeSuggestions([page, page, { title: 'Spaced repetition, explained again and again', type: 'article' }, { title: 'A walk in the park', type: 'note' }]);
    const labels = chips.map((chip) => chip.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).toContain('A walk in the park');
  });
});
