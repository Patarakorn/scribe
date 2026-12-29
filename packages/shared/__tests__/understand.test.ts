import { describe, expect, it } from 'vitest';

import { Article, normalizeUnderstand, UNDERSTAND_JSON_SCHEMA, UnderstandResult } from '../src/understand';

const fun = { id: '11111111-1111-4111-8111-111111111111', name: 'Fun', emoji: '🎈' };
const school = { id: '22222222-2222-4222-8222-222222222222', name: 'School', emoji: '🎓' };
const goal = { id: '99999999-9999-4999-8999-999999999999' };
const ctx = { type: 'screenshot' as const, areas: [fun, school], goals: [goal], turns: [] };

const raw = (over: Record<string, unknown> = {}) => ({
  title: 'Hot pot night groceries',
  dek: 'Eight things to pick up before Saturday.',
  kicker: 'Shopping list',
  view: 'list',
  blocks: [
    { type: 'p', text: 'Two broths, one mild and one spicy.', attribution: null, name: null, neighborhood: null },
    { type: 'h', text: 'What to buy', attribution: null, name: null, neighborhood: null },
    { type: 'p', text: '   ', attribution: null, name: null, neighborhood: null },
  ],
  actionables: [
    { text: ' Eggs ', detail: null, url: null, reminder_title: null },
    { text: '', detail: null, url: null, reminder_title: null },
    { text: 'Sesame sauce', detail: 'The one with the red lid', url: 'javascript:alert(1)', reminder_title: 'Buy sesame sauce' },
  ],
  places: [],
  areas: ['a1', 'a7'],
  new_area: null,
  goals: ['g1', 'g4'],
  reminder: { title: 'Buy groceries', due_date: '2026-12-26', due_time: '10:00' },
  thread: null,
  event: null,
  ...over,
});

describe('normalizeUnderstand', () => {
  it('produces a valid result with ids in place of keys', () => {
    const result = normalizeUnderstand(raw(), ctx)!;
    expect(UnderstandResult.safeParse(result).success).toBe(true);
    expect(result.view).toBe('list');
    expect(result.area_ids).toEqual([fun.id]);
    expect(result.goal_ids).toEqual([goal.id]);
    expect(result.title).toBe('Hot pot night groceries');
  });

  it('cleans actionables: trims, drops empties and unsafe links', () => {
    const result = normalizeUnderstand(raw(), ctx)!;
    expect(result.actionables).toEqual([
      { text: 'Eggs', detail: null, url: null, reminder_title: null },
      { text: 'Sesame sauce', detail: 'The one with the red lid', url: null, reminder_title: 'Buy sesame sauce' },
    ]);
  });

  it('builds the article in the stored shape and drops empty blocks', () => {
    const article = normalizeUnderstand(raw(), ctx)!.article!;
    expect(Article.safeParse(article).success).toBe(true);
    expect(article.headline).toBe('Hot pot night groceries');
    expect(article.kicker).toBe('Shopping list');
    expect(article.blocks).toEqual([
      { type: 'p', text: 'Two broths, one mild and one spicy.' },
      { type: 'h', text: 'What to buy' },
    ]);
    expect(article.hero).toBeNull();
  });

  it('numbers place blocks in order', () => {
    const result = normalizeUnderstand(
      raw({
        view: 'article',
        blocks: [
          { type: 'place', text: 'Thick toast and siphon coffee.', attribution: null, name: 'Kissa Lune', neighborhood: 'Shimokitazawa' },
          { type: 'q', text: 'Go early.', attribution: 'the reel', name: null, neighborhood: null },
          { type: 'place', text: 'Standing soba.', attribution: null, name: 'Soba Ichi', neighborhood: null },
        ],
      }),
      ctx,
    )!;
    expect(result.article!.blocks).toEqual([
      { type: 'place', number: 1, name: 'Kissa Lune', neighborhood: 'Shimokitazawa', text: 'Thick toast and siphon coffee.' },
      { type: 'q', text: 'Go early.', attribution: 'the reel' },
      { type: 'place', number: 2, name: 'Soba Ichi', neighborhood: null, text: 'Standing soba.' },
    ]);
  });

  it('falls back to an article when the chosen view has nothing to show', () => {
    expect(normalizeUnderstand(raw({ actionables: [] }), ctx)!.view).toBe('article');
    expect(normalizeUnderstand(raw({ view: 'event' }), ctx)!.view).toBe('article');
    expect(normalizeUnderstand(raw({ view: 'thread' }), ctx)!.view).toBe('article');
    expect(normalizeUnderstand(raw({ view: 'map' }), ctx)!.view).toBe('article');
    expect(normalizeUnderstand(raw({ view: 'transcript' }), ctx)!.view).toBe('article');
  });

  it('a plain photo has no article', () => {
    const result = normalizeUnderstand(raw({ view: 'media_only', blocks: [], actionables: [] }), { ...ctx, type: 'photo' })!;
    expect(result.view).toBe('media_only');
    expect(result.article).toBeNull();
    expect(normalizeUnderstand(raw({ view: 'media_only' }), { ...ctx, type: 'note' })!.view).not.toBe('media_only');
  });

  it('an AI chat becomes a thread with the pasted turns, word for word', () => {
    const turns = [
      { role: 'user' as const, text: 'How should I scope agent permissions?' },
      { role: 'assistant' as const, text: 'Start with read-only tools.' },
    ];
    const result = normalizeUnderstand(
      raw({ view: 'thread', actionables: [], thread: { assistant_name: 'ChatGPT', takeaways: ['Start read-only.', ' '] } }),
      { ...ctx, type: 'chat', turns },
    )!;
    expect(result.view).toBe('thread');
    expect(result.view_data).toEqual({ assistant_name: 'ChatGPT', takeaways: ['Start read-only.'], turns });
    // No speaker lines in the paste: there is nothing to show as bubbles.
    expect(normalizeUnderstand(raw({ view: 'thread', thread: { assistant_name: 'ChatGPT', takeaways: [] } }), { ...ctx, type: 'chat' })!.view).toBe(
      'article',
    );
  });

  it('an event keeps its fields and has no coordinates yet', () => {
    const event = {
      title: 'Winter concert',
      starts_at: '2026-12-28T19:30:00',
      ends_at: null,
      timezone: 'America/New_York',
      venue: 'Sanders Theatre',
      address: '45 Quincy St, Cambridge',
      url: null,
      details: [{ label: 'Price', value: '$12' }],
    };
    const result = normalizeUnderstand(raw({ view: 'event', event }), ctx)!;
    expect(result.view).toBe('event');
    expect(result.view_data).toEqual({ ...event, organizer: null, lat: null, lng: null });
  });

  it('a proposed Area that nearly repeats an existing one becomes that Area', () => {
    const result = normalizeUnderstand(raw({ areas: [], new_area: { name: 'schools', emoji: '🏫' } }), ctx)!;
    expect(result.new_area).toBeNull();
    expect(result.area_ids).toEqual([school.id]);
    expect(normalizeUnderstand(raw({ areas: [], new_area: { name: 'Hosting', emoji: '🍲' } }), ctx)!.new_area).toEqual({ name: 'Hosting', emoji: '🍲' });
  });

  it('shortens an overlong title and refuses an empty one', () => {
    const long = normalizeUnderstand(raw({ title: 'word '.repeat(40) }), ctx)!;
    expect(long.title.length).toBeLessThanOrEqual(90);
    expect(long.title.endsWith('…')).toBe(true);
    expect(normalizeUnderstand(raw({ title: '  ' }), ctx)).toBeNull();
    expect(normalizeUnderstand({ nope: true }, ctx)).toBeNull();
  });
});

describe('M2 blocks and views', () => {
  it('keeps timestamped notes and exercises, and drops ones with nothing in them', () => {
    const article = normalizeUnderstand(
      raw({
        view: 'article',
        blocks: [
          { type: 'ts', at: ' 0:42 ', title: 'Why harnesses matter', text: 'The loop around the model does most of the work.' },
          { type: 'ts', at: null, title: 'No time', text: 'Dropped: a timestamped note needs its time.' },
          { type: 'ex', name: 'Incline dumbbell press', sets: '4 × 8', cue: 'Elbows at 45 degrees.', at: '0:05' },
          { type: 'ex', name: 'Push-ups', sets: null, cue: null, at: null },
          { type: 'ex', name: '  ', sets: '3 × 10', cue: null, at: null },
        ],
      }),
      ctx,
    )!.article!;
    expect(Article.safeParse(article).success).toBe(true);
    expect(article.blocks).toEqual([
      { type: 'ts', at: '0:42', title: 'Why harnesses matter', text: 'The loop around the model does most of the work.' },
      { type: 'ex', name: 'Incline dumbbell press', sets: '4 × 8', cue: 'Elbows at 45 degrees.', at: '0:05' },
      { type: 'ex', name: 'Push-ups', sets: null, cue: null, at: null },
    ]);
  });

  it('never takes a picture block from the model, which cannot know where pictures are stored', () => {
    const article = normalizeUnderstand(raw({ view: 'article', blocks: [{ type: 'img', path: 'someone-else/secret.jpg', caption: 'x', text: 'x' }] }), ctx)!.article!;
    expect(article.blocks).toEqual([]);
  });

  it('stores picture blocks written by the server', () => {
    const stored = { kicker: null, headline: 'Tokyo', dek: null, source_line: null, hero: null, marks: [], pages: [], blocks: [{ type: 'img', path: 'u/i/img-1.jpg', caption: 'Shibuya at dusk' }] };
    expect(Article.safeParse(stored).success).toBe(true);
    expect(Article.safeParse({ ...stored, blocks: [{ type: 'img', caption: 'no path' }] }).success).toBe(false);
  });

  it('leads an image save’s article with the picture itself', () => {
    const withHero = normalizeUnderstand(raw({ view: 'article' }), { ...ctx, hero: { path: 'u/i/original.jpg', focus: 'top' } })!;
    expect(withHero.article!.hero).toEqual({ path: 'u/i/original.jpg', caption: null, focus: 'top' });
    expect(normalizeUnderstand(raw({ view: 'article' }), ctx)!.article!.hero).toBeNull();
  });

  it('keeps who is putting an event on, when the flyer says', () => {
    const event = { title: 'Winter concert', starts_at: '2027-01-16T20:00:00', ends_at: null, timezone: 'America/New_York', venue: 'Sanders Theatre', address: '45 Quincy St', url: null, details: [] };
    const withOrganizer = normalizeUnderstand(raw({ view: 'event', event: { ...event, organizer: ' Harvard-Radcliffe Orchestra ' } }), ctx)!;
    expect((withOrganizer.view_data as { organizer: string | null }).organizer).toBe('Harvard-Radcliffe Orchestra');
    const without = normalizeUnderstand(raw({ view: 'event', event }), ctx)!;
    expect((without.view_data as { organizer: string | null }).organizer).toBeNull();
    // Events stored before M2 have no organizer field at all and still read.
    expect(UnderstandResult.shape.view_data.safeParse({ ...event, lat: null, lng: null }).success).toBe(true);
  });
});

describe('UNDERSTAND_JSON_SCHEMA', () => {
  it('lets the model write timestamped notes and exercises, and name an organizer', () => {
    const block = (UNDERSTAND_JSON_SCHEMA.properties.blocks as any).items;
    expect(block.properties.type.enum).toEqual(['p', 'h', 'q', 'place', 'ts', 'ex']);
    expect(block.required).toEqual(expect.arrayContaining(['title', 'at', 'sets', 'cue']));
    expect((UNDERSTAND_JSON_SCHEMA.properties.event as any).required).toContain('organizer');
  });

  it('meets strict structured-output rules', () => {
    const visit = (node: any) => {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'object' || (Array.isArray(node.type) && node.type.includes('object'))) {
        expect(node.additionalProperties).toBe(false);
        expect([...node.required].sort()).toEqual(Object.keys(node.properties).sort());
      }
      Object.values(node).forEach(visit);
    };
    visit(UNDERSTAND_JSON_SCHEMA);
  });
});

describe('M5 views', () => {
  const video = { ...ctx, type: 'video' as const, timed: true };
  const transcript = {
    summary: ['The talk argues that most of an agent’s behavior comes from the loop around the model.', '  '],
    key_points: ['The harness decides what the model sees, calls and remembers.', ''],
    chapters: [
      { at: '0:42', title: 'The loop', summary: 'Propose, run, read the result, repeat.' },
      { at: '2:14', title: 'Tools and permissions', summary: null },
      { at: 'soon', title: 'No time', summary: 'Dropped: a chapter needs its time.' },
      { at: '1:02:03', title: '  ', summary: 'Dropped: a chapter needs a title.' },
    ],
  };

  it('offers the transcript and the map to the model', () => {
    const schema = UNDERSTAND_JSON_SCHEMA as unknown as { required: string[]; properties: { view: { enum: string[] }; places: { items: { properties: Record<string, unknown> } } } };
    expect(schema.properties.view.enum).toEqual(expect.arrayContaining(['article', 'list', 'thread', 'event', 'media_only', 'transcript', 'map']));
    expect(schema.required).toContain('transcript');
    expect(Object.keys(schema.properties.places.items.properties)).toContain('at');
  });

  it('a long video with a timed transcript opens as a transcript with chapters', () => {
    const result = normalizeUnderstand(raw({ view: 'transcript', actionables: [], transcript }), video)!;
    expect(UnderstandResult.safeParse(result).success).toBe(true);
    expect(result.view).toBe('transcript');
    expect(result.view_data).toEqual({
      summary: ['The talk argues that most of an agent’s behavior comes from the loop around the model.'],
      key_points: ['The harness decides what the model sees, calls and remembers.'],
      chapters: [
        { t_start: 42, title: 'The loop', summary: 'Propose, run, read the result, repeat.' },
        { t_start: 134, title: 'Tools and permissions', summary: null },
      ],
    });
    // The article is still written: it is one tap away in the bar.
    expect(result.article).not.toBeNull();
  });

  it('keeps the transcript view only when there is a timed transcript to show', () => {
    expect(normalizeUnderstand(raw({ view: 'transcript', transcript }), { ...video, timed: false })!.view).toBe('article');
    expect(normalizeUnderstand(raw({ view: 'transcript', transcript }), { ...ctx, type: 'note', timed: true })!.view).toBe('article');
    expect(normalizeUnderstand(raw({ view: 'transcript', transcript: { summary: [], key_points: [], chapters: [] } }), video)!.view).toBe('article');
    expect(normalizeUnderstand(raw({ view: 'transcript', transcript: null }), video)!.view).toBe('article');
    // The chapters are kept for the other views even when the page opens as an article.
    expect(normalizeUnderstand(raw({ view: 'article', transcript }), video)!.view_data).toBeNull();
  });

  const place = (name: string, at: string | null, neighborhood: string | null = null) => ({ name, neighborhood, address: null, note: `Why ${name}.`, at });

  it('a save that is mostly places opens as a map, and each place keeps its time in the video', () => {
    const result = normalizeUnderstand(
      raw({ view: 'map', actionables: [], places: [place('Sushi Nami', '0:08', 'Yurakucho'), place('Tsukemen Roku', ' 0:14 '), place('Kissa Lune', null), place('  ', '0:30')] }),
      { ...ctx, type: 'reel', timed: true },
    )!;
    expect(result.view).toBe('map');
    expect(result.view_data).toBeNull();
    expect(result.places).toEqual([
      { name: 'Sushi Nami', neighborhood: 'Yurakucho', city: null, address: null, note: 'Why Sushi Nami.', t_seconds: 8 },
      { name: 'Tsukemen Roku', neighborhood: null, city: null, address: null, note: 'Why Tsukemen Roku.', t_seconds: 14 },
      { name: 'Kissa Lune', neighborhood: null, city: null, address: null, note: 'Why Kissa Lune.', t_seconds: null },
    ]);
    // One place is a mention, not a map.
    expect(normalizeUnderstand(raw({ view: 'map', actionables: [], places: [place('Sushi Nami', null)] }), ctx)!.view).toBe('article');
  });

  it('never keeps a time from a source that has none', () => {
    const result = normalizeUnderstand(raw({ view: 'map', actionables: [], places: [place('Sushi Nami', '0:08'), place('Soba Ichi', '0:20')] }), ctx)!;
    expect(result.places.map((entry) => entry.t_seconds)).toEqual([null, null]);
  });

  it('marks the moments worth jumping to: timestamped notes first, then exercises, places, chapters', () => {
    const ts = (at: string, title: string) => ({ type: 'ts', at, title, text: 'Body.' });
    const notes = normalizeUnderstand(raw({ view: 'article', blocks: [ts('0:42', 'The loop'), ts('2:14', 'Tools and permissions')], transcript }), video)!;
    expect(notes.article!.marks).toEqual([
      { time: 42, label: 'The loop' },
      { time: 134, label: 'Tools and permissions' },
    ]);
    const moves = normalizeUnderstand(raw({ view: 'article', blocks: [{ type: 'ex', name: 'Incline press', sets: '4 × 8', cue: null, at: '0:05' }, { type: 'ex', name: 'Push-ups', sets: null, cue: null, at: null }] }), video)!;
    expect(moves.article!.marks).toEqual([{ time: 5, label: 'Incline press' }]);
    const places = normalizeUnderstand(raw({ view: 'map', blocks: [], places: [place('Sushi Nami', '0:08'), place('Tsukemen Roku', '0:14')] }), { ...ctx, type: 'reel', timed: true })!;
    expect(places.article!.marks).toEqual([
      { time: 8, label: 'Sushi Nami' },
      { time: 14, label: 'Tsukemen Roku' },
    ]);
    const chapters = normalizeUnderstand(raw({ view: 'transcript', blocks: [{ type: 'p', text: 'A talk.', attribution: null, name: null, neighborhood: null }], transcript }), video)!;
    expect(chapters.article!.marks).toEqual([
      { time: 42, label: 'The loop' },
      { time: 134, label: 'Tools and permissions' },
    ]);
    // A screenshot has no moments.
    expect(normalizeUnderstand(raw({ view: 'article', blocks: [ts('0:42', 'The loop')] }), ctx)!.article!.marks).toEqual([]);
  });
});
