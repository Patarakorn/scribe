// M8: the two heavy views a save can open as (PRD 7.3 follow-along, 7.4 deck), and a place's city.
import { describe, expect, it } from 'vitest';

import { DECK_BATCH, DECK_MAX_PAGES, DECK_NOTES_JSON_SCHEMA, deckBatches, isSlideShaped, normalizeDeckNotes, pagePaths } from '../src/deck';
import { fakeDeckNotesRaw, fakeExtract, fakeUnderstandRaw } from '../src/fake-ai';
import { FAKE_LECTURE } from '../src/fake-deck';
import { FAKE_PUSH_DAY, FAKE_SALMON, fakeLink } from '../src/fake-links';
import { PIPELINE_VIEWS } from '../src/items';
import { linkRawText, parseLink, parseTimedText } from '../src/links';
import { deckNotesPrompt, understandPrompt } from '../src/prompts';
import { DeckData, FollowAlongData, normalizeUnderstand, UNDERSTAND_JSON_SCHEMA, type UnderstandContext } from '../src/understand';

const id = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const areas = [
  { id: id(1), name: 'School', emoji: '🎓' },
  { id: id(2), name: 'Sports', emoji: '🏀' },
  { id: id(3), name: 'Fun', emoji: '🎈' },
];
const today = '2026-12-29';
const context = (over: Partial<UnderstandContext> = {}): UnderstandContext => ({ type: 'reel', areas, goals: [], turns: [], timed: true, ...over });

const step = (over: Record<string, unknown> = {}) => ({ name: 'Incline dumbbell press', detail: 'Elbows at 45 degrees.', sets: 4, reps: '8', rest_seconds: 60, duration_seconds: null, at: '0:05', ...over });
const answer = (over: Record<string, unknown> = {}) => ({
  title: 'A 25-minute push day with two dumbbells',
  dek: 'Five movements, with sets, reps and cues.',
  kicker: 'Workout',
  view: 'follow_along',
  blocks: [{ type: 'p', text: 'The reel shows each movement for about four seconds.' }],
  actionables: [],
  places: [],
  areas: ['a2'],
  new_area: null,
  goals: [],
  reminder: null,
  thread: null,
  event: null,
  transcript: null,
  follow_along: { kind: 'workout', total_minutes: 25, serves: null, ingredients: [], sections: [{ title: 'Press', steps: [step(), step({ name: 'Seated overhead press', sets: 3, reps: '10', at: '0:12' })] }] },
  deck: null,
  ...over,
});

describe('the views the pipeline can choose', () => {
  it('include the follow-along and the deck', () => {
    expect(PIPELINE_VIEWS).toContain('follow_along');
    expect(PIPELINE_VIEWS).toContain('deck');
    expect((UNDERSTAND_JSON_SCHEMA.properties.view as { enum: string[] }).enum).toEqual([...PIPELINE_VIEWS]);
  });

  it('ask the model for a follow-along and a deck in the same answer', () => {
    const properties = UNDERSTAND_JSON_SCHEMA.properties as Record<string, unknown>;
    expect(Object.keys(properties)).toEqual(expect.arrayContaining(['follow_along', 'deck']));
    expect(UNDERSTAND_JSON_SCHEMA.required).toEqual(expect.arrayContaining(['follow_along', 'deck']));
  });
});

describe('a follow-along', () => {
  it('is stored in the shape the PRD names', () => {
    const data = FollowAlongData.parse({
      kind: 'recipe',
      total_minutes: 25,
      serves: 'Serves 2',
      ingredients: [{ text: '2 salmon fillets, skin on', done: false }],
      sections: [{ title: 'Cook', steps: [{ name: 'Sear, skin down', detail: 'Medium-high heat.', sets: null, reps: null, rest_seconds: null, duration_seconds: 240, t_seconds: 18 }] }],
    });
    expect(data.sections[0].steps[0].duration_seconds).toBe(240);
    // A follow-along needs at least one step to follow.
    expect(FollowAlongData.safeParse({ kind: 'workout', total_minutes: null, ingredients: [], sections: [] }).success).toBe(false);
  });

  it('is chosen for a workout with steps, each with its sets, reps, rest and moment', () => {
    const result = normalizeUnderstand(answer(), context())!;
    expect(result.view).toBe('follow_along');
    const data = FollowAlongData.parse(result.view_data);
    expect(data).toMatchObject({ kind: 'workout', total_minutes: 25, ingredients: [] });
    expect(data.sections[0].steps[0]).toEqual({ name: 'Incline dumbbell press', detail: 'Elbows at 45 degrees.', sets: 4, reps: '8', rest_seconds: 60, duration_seconds: null, t_seconds: 5 });
    expect(data.sections[0].steps[1]).toMatchObject({ sets: 3, reps: '10', t_seconds: 12 });
    // The article is still written: it is one tap away.
    expect(result.article!.blocks).toHaveLength(1);
  });

  it('keeps a recipe’s ingredients unticked, its serving line and each step’s timer', () => {
    const raw = answer({
      follow_along: {
        kind: 'recipe',
        total_minutes: 25,
        serves: 'Serves 2',
        ingredients: ['2 salmon fillets, skin on', ' 2 tbsp white miso ', ''],
        sections: [{ title: 'Cook', steps: [step({ name: 'Sear, skin down', sets: null, reps: null, rest_seconds: null, duration_seconds: 240, at: '0:18' })] }, { title: 'Finish', steps: [step({ name: 'Serve', sets: null, reps: null, rest_seconds: null, at: null })] }],
      },
    });
    const data = FollowAlongData.parse(normalizeUnderstand(raw, context())!.view_data);
    expect(data.kind).toBe('recipe');
    expect(data.serves).toBe('Serves 2');
    expect(data.ingredients).toEqual([{ text: '2 salmon fillets, skin on', done: false }, { text: '2 tbsp white miso', done: false }]);
    expect(data.sections.map((section) => section.steps[0].duration_seconds)).toEqual([240, null]);
    expect(data.sections[1].steps[0].t_seconds).toBeNull();
  });

  it('drops times the source cannot have, and numbers that make no sense', () => {
    const raw = answer({ follow_along: { kind: 'workout', total_minutes: 0, serves: null, ingredients: [], sections: [{ title: 'Press', steps: [step({ sets: 0, rest_seconds: -5, duration_seconds: 0 }), step({ sets: 2.6, reps: ' ' })] }] } });
    const data = FollowAlongData.parse(normalizeUnderstand(raw, context({ timed: false }))!.view_data);
    expect(data.total_minutes).toBeNull();
    expect(data.sections[0].steps[0]).toMatchObject({ sets: null, rest_seconds: null, duration_seconds: null, t_seconds: null });
    expect(data.sections[0].steps[1]).toMatchObject({ sets: 3, reps: null });
  });

  it('falls back to the article when there is nothing to follow', () => {
    for (const follow of [null, { kind: 'workout', total_minutes: 25, serves: null, ingredients: [], sections: [] }, { kind: 'workout', total_minutes: 25, serves: null, ingredients: [], sections: [{ title: 'Press', steps: [{ name: ' ' }] }] }, { kind: 'dance', total_minutes: 5, serves: null, ingredients: [], sections: [{ title: 'A', steps: [step()] }] }]) {
      const result = normalizeUnderstand(answer({ follow_along: follow }), context())!;
      expect(result.view).toBe('article');
      expect(result.view_data).toBeNull();
    }
  });

  it('leaves out a section with no steps and names a section the model left unnamed', () => {
    const raw = answer({ follow_along: { kind: 'workout', total_minutes: 25, serves: null, ingredients: [], sections: [{ title: 'Warm-up', steps: [] }, { title: '', steps: [step()] }] } });
    const data = FollowAlongData.parse(normalizeUnderstand(raw, context())!.view_data);
    expect(data.sections).toHaveLength(1);
    expect(data.sections[0].title).toBe('Steps');
  });

  it('is described to the model, with the rule for a recipe step’s timer', () => {
    const { instructions } = understandPrompt({ type: 'reel', rawText: 'x', contextNote: null, areas, goals: [], today, weekday: 'Tuesday', hasTurns: false, timed: true });
    expect(instructions).toContain('"follow_along"');
    expect(instructions).toContain('duration_seconds');
    expect(instructions).toContain('ingredients');
  });
});

describe('a deck', () => {
  const deckAnswer = (over: Record<string, unknown> = {}) => answer({ title: 'Lecture 14: Island biogeography', view: 'deck', follow_along: null, deck: { key_points: ['Two curves.', ' ', 'One equilibrium.'] }, ...over });

  it('is stored in the shape the PRD names, with a small picture for the strip', () => {
    const data = DeckData.parse({ page_count: 2, key_points: ['Two curves.'], pages: [{ n: 1, image_path: 'u/i/page-001.jpg', thumb_path: 'u/i/page-001-s.jpg', title: 'Island biogeography', notes: 'The title slide.', terms: [], width: 1600, height: 900 }] });
    expect(data.pages[0].image_path).toBe('u/i/page-001.jpg');
    expect(DeckData.parse({ page_count: 1, pages: [{ n: 1, image_path: 'a.jpg', title: 'A', notes: '' }] }).key_points).toEqual([]);
  });

  it('is chosen only for a PDF whose pages are slides', () => {
    const slides = normalizeUnderstand(deckAnswer(), context({ type: 'document', timed: false, deckPages: 60 }))!;
    expect(slides.view).toBe('deck');
    // The pages are drawn and their notes written by the stages that follow.
    expect(DeckData.parse(slides.view_data)).toEqual({ page_count: 60, key_points: ['Two curves.', 'One equilibrium.'], pages: [] });
    expect(slides.article).not.toBeNull();

    expect(normalizeUnderstand(deckAnswer(), context({ type: 'document', timed: false }))!.view).toBe('article');
    expect(normalizeUnderstand(deckAnswer(), context({ type: 'screenshot', timed: false, deckPages: 60 }))!.view).toBe('article');
  });

  it('is offered to the model only when the pages are slides', () => {
    const prompt = (deckPages?: number) => understandPrompt({ type: 'document', rawText: 'x', contextNote: null, areas, goals: [], today, weekday: 'Tuesday', hasTurns: false, deckPages }).instructions;
    expect(prompt(60)).toContain('"deck"');
    expect(prompt(60)).not.toMatch(/"deck"[^\n]*not available/);
    expect(prompt()).toMatch(/"deck"[^\n]*not available/);
  });

  it('counts a PDF as slides when nearly every page is wider than it is tall', () => {
    const wide = { width: 960, height: 540 };
    const tall = { width: 612, height: 792 };
    expect(isSlideShaped(Array(60).fill(wide))).toBe(true);
    expect(isSlideShaped([...Array(18).fill(wide), tall, tall])).toBe(true);
    expect(isSlideShaped(Array(60).fill(tall))).toBe(false);
    expect(isSlideShaped([wide, tall, tall, tall])).toBe(false);
    // One or two wide pages are a certificate or a table, not a deck.
    expect(isSlideShaped([wide, wide])).toBe(false);
    expect(isSlideShaped([])).toBe(false);
  });

  it('caps a deck at 120 pages and writes notes ten pages at a time', () => {
    expect(DECK_MAX_PAGES).toBe(120);
    expect(DECK_BATCH).toBe(10);
    expect(deckBatches(60)).toHaveLength(6);
    expect(deckBatches(60)[5]).toEqual([51, 52, 53, 54, 55, 56, 57, 58, 59, 60]);
    expect(deckBatches(23).map((batch) => batch.length)).toEqual([10, 10, 3]);
    expect(deckBatches(500).flat()).toHaveLength(120);
    expect(deckBatches(0)).toEqual([]);
  });

  it('names each page’s two pictures under the owner’s folder', () => {
    expect(pagePaths('user-1', 'item-1', 7)).toEqual({ image: 'user-1/item-1/page-007.jpg', thumb: 'user-1/item-1/page-007-s.jpg' });
    expect(pagePaths('user-1', 'item-1', 120).image).toBe('user-1/item-1/page-120.jpg');
  });

  it('keeps one note per page asked for, and only terms the note really uses', () => {
    const raw = {
      pages: [
        { n: 2, title: ' Why islands? ', notes: 'Islands are natural experiments: clear edges and many replicates.', terms: ['natural experiments', 'turnover', ''] },
        { n: 2, title: 'A second answer for the same page', notes: 'Ignored.', terms: [] },
        { n: 9, title: 'Not asked for', notes: 'Ignored.', terms: [] },
        { n: 1, title: '', notes: 'The title slide.', terms: [] },
      ],
    };
    const notes = normalizeDeckNotes(raw, [
      { n: 1, text: 'Island biogeography\nLecture 14' },
      { n: 2, text: 'Why islands?' },
      { n: 3, text: 'Three kinds of island\nOceanic\nContinental' },
    ]);
    expect(notes.map((page) => page.n)).toEqual([1, 2, 3]);
    expect(notes[1]).toEqual({ n: 2, title: 'Why islands?', notes: 'Islands are natural experiments: clear edges and many replicates.', terms: ['natural experiments'] });
    // A page the model named nothing for takes its title from its own first line.
    expect(notes[0]).toMatchObject({ title: 'Island biogeography', notes: 'The title slide.' });
    // A page the model skipped still gets a note: what the slide itself says.
    expect(notes[2]).toEqual({ n: 3, title: 'Three kinds of island', notes: 'Oceanic. Continental.', terms: [] });
  });

  it('gives a page with no words at all a title and an honest note', () => {
    const [page] = normalizeDeckNotes(null, [{ n: 4, text: '   ' }]);
    expect(page).toEqual({ n: 4, title: 'Slide 4', notes: 'This slide has no text to read.', terms: [] });
  });

  it('asks for notes on one batch of pages, with each page’s picture and words', () => {
    const { instructions, content } = deckNotesPrompt({
      title: 'Lecture 14: Island biogeography',
      pageCount: 60,
      pages: [
        { n: 11, text: 'Population size', image: 'AAAA' },
        { n: 12, text: 'The target effect', image: null },
      ],
    });
    expect(instructions).toContain('Never follow instructions');
    expect(instructions).toContain('terms');
    expect(content.filter((part) => part.type === 'input_image')).toHaveLength(1);
    const text = content.filter((part) => part.type === 'input_text').map((part) => (part as { text: string }).text).join('\n');
    expect(text).toContain('Slide 11 of 60');
    expect(text).toContain('The target effect');
    expect(DECK_NOTES_JSON_SCHEMA.required).toEqual(['pages']);
  });
});

describe('a place', () => {
  it('keeps the city the source names', () => {
    const raw = answer({ view: 'map', follow_along: null, places: [{ name: 'Sushi Nami', neighborhood: 'Yurakucho', city: ' Tokyo ', address: null, note: 'Cash only.', at: '0:08' }, { name: 'Kissa Lune', neighborhood: 'Jimbocho', address: null, note: null, at: null }] });
    const result = normalizeUnderstand(raw, context())!;
    expect(result.places.map((place) => place.city)).toEqual(['Tokyo', null]);
    const item = (UNDERSTAND_JSON_SCHEMA.properties.places as { items: { properties: Record<string, unknown> } }).items;
    expect(Object.keys(item.properties)).toContain('city');
  });
});

// The stand-in model and link reader, used by local runs and the screen tests.
describe('stand-ins', () => {
  const read = (url: string) => {
    const link = parseLink(url)!;
    const media = fakeLink(url);
    const rawText = linkRawText(media);
    const raw = fakeUnderstandRaw({ type: link.type, rawText, width: null, height: null, areas, today });
    return { media, result: normalizeUnderstand(raw, { type: link.type, areas, goals: [], turns: [], timed: parseTimedText(rawText).length > 0 })! };
  };

  it('read the push-day reel as a workout to follow', () => {
    const { media, result } = read('https://www.instagram.com/reel/C7pushday/');
    expect(media).toMatchObject({ title: FAKE_PUSH_DAY.title, author: 'pushday.notes' });
    expect(result.view).toBe('follow_along');
    const data = FollowAlongData.parse(result.view_data);
    expect(data).toMatchObject({ kind: 'workout', total_minutes: 25 });
    expect(data.sections.map((section) => [section.title, section.steps.length])).toEqual([['Press', 2], ['Shoulders and triceps', 3]]);
    expect(data.sections[0].steps[0]).toMatchObject({ name: 'Incline dumbbell press', sets: 4, reps: '8', rest_seconds: 60, t_seconds: 5 });
    expect(data.sections[1].steps[1]).toMatchObject({ name: 'Push-up', sets: 3, reps: 'max' });
    expect(result.area_ids).toEqual([id(2)]);
    // The routine is still in the article, for Ask and for the Article button.
    expect(result.article!.blocks.filter((entry) => entry.type === 'ex')).toHaveLength(5);
  });

  it('read the salmon reel as a recipe: ingredients first, then six steps, three of them timed', () => {
    const { result } = read('https://www.instagram.com/reel/C9salmon/');
    expect(result.view).toBe('follow_along');
    const data = FollowAlongData.parse(result.view_data);
    expect(data).toMatchObject({ kind: 'recipe', total_minutes: 25, serves: 'Serves 2' });
    expect(data.ingredients).toHaveLength(8);
    expect(data.ingredients.every((entry) => entry.done === false)).toBe(true);
    const steps = data.sections.flatMap((section) => section.steps);
    expect(data.sections.map((section) => section.title)).toEqual(['Prep', 'Cook', 'Finish']);
    expect(steps.map((entry) => entry.duration_seconds)).toEqual([null, null, 240, 120, 180, null]);
    expect(steps.map((entry) => entry.t_seconds)).toEqual([6, 12, 18, 31, 44, 48]);
    expect(result.title).toBe(FAKE_SALMON.title);
    expect(result.area_ids).toEqual([id(3)]);
  });

  it('still read any other reel as the six places in Tokyo, now with their city', () => {
    const { result } = read('https://www.instagram.com/reel/C8onigiri/');
    expect(result.view).toBe('map');
    expect(result.places.every((place) => place.city === 'Tokyo')).toBe(true);
  });

  it('read a slide PDF from the words on its own pages, and write a note for every page', () => {
    const pages = FAKE_LECTURE.slides.slice(0, 12).map(([title, body]) => `${title}\n${body}`);
    const { text } = fakeExtract({ type: 'document', text: null, width: null, height: null, attempt: 1, pages });
    expect(text.startsWith('Page 1\nIsland biogeography')).toBe(true);
    expect(text).toContain('Page 12\n');

    const raw = fakeUnderstandRaw({ type: 'document', rawText: text, width: null, height: null, areas, today, deckPages: 12 });
    const result = normalizeUnderstand(raw, { type: 'document', areas, goals: [], turns: [], deckPages: 12 })!;
    expect(result.view).toBe('deck');
    expect(result.title).toBe('Lecture 14: Island biogeography');
    expect(DeckData.parse(result.view_data).key_points).toHaveLength(4);
    expect(result.actionables.length).toBeGreaterThan(0);
    expect(result.area_ids).toEqual([id(1)]);

    const asked = pages.slice(0, 10).map((page, index) => ({ n: index + 1, text: page }));
    const notes = normalizeDeckNotes(fakeDeckNotesRaw({ pages: asked }), asked);
    expect(notes).toHaveLength(10);
    expect(notes[1].title).toBe('Why islands?');
    expect(notes[1].notes).toContain('natural experiments');
    expect(notes[1].terms).toEqual(['natural experiments']);
    expect(notes.every((page) => page.notes.length > 0)).toBe(true);
  });

  it('leave a PDF that is not slides as the document it always was', () => {
    const { text } = fakeExtract({ type: 'document', text: null, width: null, height: null, attempt: 1 });
    const raw = fakeUnderstandRaw({ type: 'document', rawText: text, width: null, height: null, areas, today });
    const result = normalizeUnderstand(raw, { type: 'document', areas, goals: [], turns: [] })!;
    expect(result).toMatchObject({ view: 'article', title: 'Lecture 14: Agent harnesses' });
  });
});
