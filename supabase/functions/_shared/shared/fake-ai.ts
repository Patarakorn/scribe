// GENERATED from packages/shared/src/fake-ai.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// A stand-in for the models, for local runs and screen tests. Its answers are fixed: notes are
// read by their words (like the design prototype), images by the pixel size of the test
// fixtures. It answers in the same raw shape as the real models, so everything downstream of
// the model call runs for real. It is never used on a hosted project.
import { assistantName, parseChatTurns } from './chat.ts';
import { comingWeekday } from './dates.ts';
import type { ItemType } from './items.ts';
import type { AreaRef } from './triage.ts';

type Target = { name: string; emoji: string; confidence: number };

const TOPICS: { test: RegExp; area: Target }[] = [
  { test: /\b(flight|trip|hotel|tokyo|travel|airport|itinerary)\b/i, area: { name: 'Travel', emoji: '✈️', confidence: 0.84 } },
  { test: /\b(gym|workout|run|game|basketball|training)\b/i, area: { name: 'Sports', emoji: '🏀', confidence: 0.82 } },
  { test: /\b(resume|interview|job|career|offer|recruiter)\b/i, area: { name: 'Career', emoji: '💼', confidence: 0.83 } },
  { test: /\b(agent|agents|ship|build|code|feature|api|prompt|deploy)\b/i, area: { name: 'Building', emoji: '🛠️', confidence: 0.88 } },
  { test: /\b(lecture|exam|class|homework|study|essay|office hours|problem set)\b/i, area: { name: 'School', emoji: '🎓', confidence: 0.85 } },
];
const HOSTING = /\b(hot pot|dinner|cook|cooking|host|hosting|recipe|party)\b/i;
const FUN: Target = { name: 'Fun', emoji: '🎈', confidence: 0.72 };

const GROCERIES = ['Napa cabbage', 'Enoki mushrooms', 'Thin-sliced beef', 'Fish balls', 'Tofu puffs', 'Udon noodles', 'Sesame sauce', 'Chili oil'];

type Fixture = { area: Target; text: string; title: string; dek: string; kicker: string; failsOnce?: boolean };
/** Test images, keyed by "width x height". */
const FIXTURES: Record<string, Fixture> = {
  '900x1948': {
    area: { ...FUN, confidence: 0.86 },
    text: `Hot pot night\nSaturday at mine, 7 PM\n\nTo buy:\n${GROCERIES.join('\n')}`,
    title: 'Hot pot night groceries',
    dek: 'Eight things to pick up before Saturday’s hot pot.',
    kicker: 'Shopping list',
  },
  '1000x1500': { area: { ...FUN, confidence: 0.82 }, text: 'Trivia night at The Sinclair\nEvery Tuesday, 8 PM\nTeams of up to six', title: 'Trivia night at The Sinclair', dek: 'Tuesdays at 8 PM, teams of up to six.', kicker: 'Night out' },
  '1000x1600': { area: { ...FUN, confidence: 0.81 }, text: 'Board game café\nOpen late on Fridays\nTry: Wingspan, Azul, Cascadia', title: 'Board game café picks', dek: 'Three games to try on a late Friday.', kicker: 'Things to try' },
  '1000x1700': { area: { ...FUN, confidence: 0.8 }, text: 'Karaoke playlist\nDancing Queen\nMr. Brightside\nTotal Eclipse of the Heart', title: 'Karaoke playlist', dek: 'Three songs for the next karaoke night.', kicker: 'Playlist' },
  '1000x1800': { area: { ...FUN, confidence: 0.83 }, text: 'Movie night shortlist\nPast Lives\nThe Holdovers\nPerfect Days', title: 'Movie night shortlist', dek: 'Three films for the next movie night.', kicker: 'Watch list' },
  '1000x1900': { area: { name: 'School', emoji: '🎓', confidence: 0.84 }, text: 'CS 124 problem set 9\nDue Friday at 5 PM\nNetwork flows and linear programming', title: 'CS 124 problem set 9', dek: 'Network flows and linear programming, due Friday at 5 PM.', kicker: 'Problem set' },
  '1000x2000': {
    area: { name: 'School', emoji: '🎓', confidence: 0.84 },
    text: 'Office hours moved\nNow Wednesdays 3 to 5 PM\nScience Center 309',
    title: 'Office hours moved to Wednesdays',
    dek: 'Wednesdays from 3 to 5 PM in Science Center 309.',
    kicker: 'Course notice',
    failsOnce: true,
  },
};
/** The concert flyer: fixtures/m2/flyer.jpg. */
const FLYER: Fixture = {
  area: { ...FUN, confidence: 0.85 },
  text: 'University Symphony\nWinter concert\nSaturday, January 16 · 8:00 PM\nSanders Theatre, 45 Quincy St, Cambridge\nDoors open 7:30 PM\nStudents $10 · General $25\nBring your student ID\nSibelius, Tchaikovsky',
  title: 'Winter concert at Sanders Theatre',
  dek: 'Saturday, Jan 16 at 8 PM. Doors at 7:30.',
  kicker: 'Concert',
};
FIXTURES['1080x1620'] = FLYER;

const PDF: Fixture = {
  area: { name: 'School', emoji: '🎓', confidence: 0.8 },
  text: 'Page 1\nLecture 14: Agent harnesses\nPage 2\nTools, permissions and the loop that calls them.',
  title: 'Lecture 14: Agent harnesses',
  dek: 'Slides on tools, permissions and the loop that calls them.',
  kicker: 'Lecture slides',
};
const PHOTO: Fixture = { area: FUN, text: 'Scene: A photo with nothing to read.', title: 'Photo', dek: '', kicker: '' };

const fixture = (type: string, width?: number | null, height?: number | null): Fixture =>
  type === 'document' ? PDF : (FIXTURES[`${width}x${height}`] ?? PHOTO);

const keyOf = (areas: readonly AreaRef[], name: string) => {
  const index = areas.findIndex((area) => area.name.toLowerCase() === name.toLowerCase());
  return index >= 0 ? `a${index + 1}` : null;
};

/** The Area answer: a match when the person has that Area, otherwise a proposal to create it. */
function file(areas: readonly AreaRef[], target: Target) {
  const key = keyOf(areas, target.name);
  return key ? { areas: [{ key, confidence: target.confidence }], new_area: null } : { areas: [], new_area: { name: target.name, emoji: target.emoji } };
}

const firstClause = (text: string) => text.trim().split(/[.:\n?!]/)[0].trim().slice(0, 80) || 'Note';

function noteAnswer(text: string, areas: readonly AreaRef[], today: string) {
  if (HOSTING.test(text)) {
    const guess = keyOf(areas, 'Fun');
    return {
      areas: guess ? [{ key: guess, confidence: 0.35 }] : [],
      new_area: { name: 'Hosting', emoji: '🍲' },
      reminder: /saturday/i.test(text) ? { title: firstClause(text), due_date: comingWeekday(today, 6), due_time: null } : null,
    };
  }
  const topic = TOPICS.find((entry) => entry.test.test(text));
  return { ...file(areas, topic?.area ?? FUN), reminder: null };
}

export type FakeTriageInput = { type: ItemType; text?: string | null; width?: number | null; height?: number | null; areas: readonly AreaRef[]; today: string };

export function fakeTriageRaw(input: FakeTriageInput): unknown {
  if (input.type === 'note' || input.type === 'chat') return { kind: input.type, ...noteAnswer(input.text ?? '', input.areas, input.today) };
  const match = fixture(input.type, input.width, input.height);
  const groceries = match === FIXTURES['900x1948'];
  return {
    kind: input.type,
    ...file(input.areas, match.area),
    reminder: groceries ? { title: 'Buy groceries', due_date: comingWeekday(input.today, 6), due_time: '10:00' } : null,
  };
}

export type FakeExtractInput = { type: ItemType; text: string | null; width: number | null; height: number | null; attempt: number };

/** Throws on the first attempt for the fixtures marked to fail, so the failed row and Retry can be walked. */
export function fakeExtract(input: FakeExtractInput): { text: string } {
  if (input.type === 'note' || input.type === 'chat') {
    if (/unreadable/i.test(input.text ?? '') && input.attempt < 2) throw new Error('stand-in failure on the first attempt');
    return { text: input.text ?? '' };
  }
  const match = fixture(input.type, input.width, input.height);
  if (match.failsOnce && input.attempt < 2) throw new Error('stand-in failure on the first attempt');
  return { text: match.text };
}

export type FakeUnderstandInput = {
  type: ItemType;
  rawText: string;
  width: number | null;
  height: number | null;
  areas: readonly AreaRef[];
  today: string;
  /** "Your context". The stand-in opens the article with it, so a rewrite shows. */
  contextNote?: string | null;
};

const empty = { blocks: [], actionables: [], places: [], goals: [], reminder: null, thread: null, event: null, kicker: null, dek: null };
const block = (type: string, text: string) => ({ type, text, attribution: null, name: null, neighborhood: null });

export function fakeUnderstandRaw(input: FakeUnderstandInput): unknown {
  const answer = understandAnswer(input) as { blocks: unknown[]; view: string };
  const note = input.contextNote?.trim();
  if (!note || answer.view === 'media_only') return answer;
  return { ...answer, blocks: [block('p', `With your note in mind: ${note}`), ...answer.blocks] };
}

function understandAnswer(input: FakeUnderstandInput): unknown {
  if (input.type === 'note' || input.type === 'chat') {
    const answer = noteAnswer(input.rawText, input.areas, input.today);
    const filed = { areas: answer.areas.filter((entry) => entry.confidence >= 0.6).map((entry) => entry.key), new_area: answer.new_area, reminder: answer.reminder };
    const paragraphs = input.rawText.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
    if (input.type === 'chat') {
      const turns = parseChatTurns(input.rawText);
      const question = turns.find((turn) => turn.role === 'user')?.text ?? input.rawText;
      const answerText = turns.find((turn) => turn.role === 'assistant')?.text ?? '';
      return {
        ...empty,
        ...filed,
        title: firstClause(question),
        dek: 'A conversation with an AI assistant.',
        kicker: 'AI chat',
        view: turns.length > 0 ? 'thread' : 'article',
        blocks: paragraphs.map((part) => block('p', part)),
        thread: { assistant_name: assistantName(input.rawText), takeaways: answerText ? [answerText.split('\n')[0]] : [] },
      };
    }
    return { ...empty, ...filed, title: firstClause(input.rawText), dek: null, kicker: 'Note', view: 'article', blocks: paragraphs.map((part) => block('p', part)) };
  }

  const match = fixture(input.type, input.width, input.height);
  const key = keyOf(input.areas, match.area.name);
  const filed = key ? { areas: [key], new_area: null } : { areas: [], new_area: { name: match.area.name, emoji: match.area.emoji } };
  if (match === PHOTO) {
    // Words came with the save (a link's text, a seeded library): write the article from them.
    const parts = input.rawText.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
    if (parts.length === 0 || parts[0].startsWith('Scene:')) return { ...empty, ...filed, title: 'Photo', view: 'media_only' };
    const [title, ...rest] = parts;
    const dek = rest.length > 1 && rest[0].length <= 160 ? rest[0] : null;
    return { ...empty, ...filed, title: title.split('\n')[0].slice(0, 120), dek, view: 'article', blocks: (dek ? rest.slice(1) : rest).map((part) => block('p', part)) };
  }
  if (match === FIXTURES['900x1948']) {
    return {
      ...empty,
      ...filed,
      title: match.title,
      dek: match.dek,
      kicker: match.kicker,
      view: 'list',
      blocks: [block('p', 'Hot pot at home on Saturday at 7 PM. Eight things to buy first.')],
      actionables: GROCERIES.map((text) => ({ text, detail: null, url: null, reminder_title: null })),
      reminder: { title: 'Buy groceries', due_date: comingWeekday(input.today, 6), due_time: '10:00' },
    };
  }
  if (match === FLYER) {
    return {
      ...empty,
      ...filed,
      title: match.title,
      dek: match.dek,
      kicker: match.kicker,
      view: 'event',
      blocks: [
        block('p', 'You photographed this flyer. Scribe read the date, the venue and the small print at the bottom.'),
        block('h', 'The details'),
        block('p', 'Saturday, January 16 at 8 PM in Sanders Theatre. Doors open at 7:30. Student tickets are ten dollars with an ID; general admission is twenty-five.'),
        block('h', 'The program'),
        block('p', 'Sibelius and Tchaikovsky, played by the University Symphony.'),
      ],
      actionables: [
        { text: 'Buy a student ticket', detail: '$10 with your ID', url: null, reminder_title: 'Buy a ticket for the winter concert' },
        { text: 'Bring your student ID', detail: null, url: null, reminder_title: null },
      ],
      places: [{ name: 'Sanders Theatre', neighborhood: 'Cambridge', address: '45 Quincy St, Cambridge', note: 'Winter concert, Jan 16 at 8 PM.' }],
      reminder: { title: 'Winter concert tomorrow, 8 PM', due_date: '2027-01-15', due_time: '18:00' },
      event: {
        title: 'Winter concert',
        organizer: 'University Symphony',
        starts_at: '2027-01-16T20:00:00',
        ends_at: null,
        timezone: 'America/New_York',
        venue: 'Sanders Theatre',
        address: '45 Quincy St, Cambridge',
        url: null,
        details: [
          { label: 'Price', value: 'Students $10 · General $25' },
          { label: 'Doors open', value: '7:30 PM' },
          { label: 'What to bring', value: 'Your student ID' },
          { label: 'Program', value: 'Sibelius, Tchaikovsky' },
        ],
      },
    };
  }
  const lines = input.rawText.split('\n').map((line) => line.trim()).filter(Boolean);
  return { ...empty, ...filed, title: match.title, dek: match.dek, kicker: match.kicker, view: 'article', blocks: lines.map((line) => block('p', line)) };
}

/** What to paint for an Area: fixed words, so a local cover needs no model. */
export function fakeCoverPick(area: { name: string; emoji: string; titles: readonly string[] }): unknown {
  return { subject: `A still life for ${area.name}${area.titles[0] ? `: ${area.titles[0]}` : ''}`, style: 'painting', focus: 'center' };
}

/** Where each save of a deleted Area goes: by its title, like notes are filed. */
export function fakeRefileRaw(input: { saves: readonly { title: string | null }[]; areas: readonly AreaRef[] }): unknown {
  let proposal: { name: string; emoji: string } | null = null;
  const moves = input.saves.map((save, index) => {
    const answer = noteAnswer(save.title ?? '', input.areas, '2026-01-01');
    const best = answer.areas.find((entry) => entry.confidence >= 0.6);
    if (!best) proposal ??= answer.new_area;
    return { save: `s${index + 1}`, area: best?.key ?? null };
  });
  return { moves, new_area: proposal };
}

/** A fixed vector per text, so embedding needs no model either. */
export function fakeEmbedding(text: string, dimensions: number): number[] {
  let seed = 2166136261;
  for (let i = 0; i < text.length; i++) seed = Math.imul(seed ^ text.charCodeAt(i), 16777619) >>> 0;
  const vector = new Array<number>(dimensions);
  let norm = 0;
  for (let i = 0; i < dimensions; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    vector[i] = seed / 0xffffffff - 0.5;
    norm += vector[i] * vector[i];
  }
  const scale = 1 / Math.sqrt(norm);
  return vector.map((value) => Number((value * scale).toFixed(6)));
}
