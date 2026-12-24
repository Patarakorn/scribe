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
    expect(result.view_data).toEqual({ ...event, lat: null, lng: null });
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

describe('UNDERSTAND_JSON_SCHEMA', () => {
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
