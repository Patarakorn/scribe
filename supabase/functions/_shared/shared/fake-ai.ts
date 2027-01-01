// GENERATED from packages/shared/src/fake-ai.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// A stand-in for the models, for local runs and screen tests. Its answers are fixed: notes are
// read by their words (like the design prototype), images by the pixel size of the test
// fixtures. It answers in the same raw shape as the real models, so everything downstream of
// the model call runs for real. It is never used on a hosted project.
import { assistantName, parseChatTurns } from './chat.ts';
import { addDays, comingWeekday } from './dates.ts';
import { FAKE_LECTURE, fakeSlide } from './fake-deck.ts';
import { FAKE_HARNESS, FAKE_MOBILITY, FAKE_PAGE, FAKE_PUSH_DAY, FAKE_SALMON, FAKE_TOKYO, fakeLinkAreas } from './fake-links.ts';
import { isLinkType, type ItemType } from './items.ts';
import { clockLabel, linkPreamble, parseLink, parseTimedText } from './links.ts';
import { samePlace, type KnownPlace } from './places.ts';
import { attachedWhen, type AttachedInput } from './mixed.ts';
import { isMarkerLine, lengthLabel } from './recording.ts';
import { LINKED_CHAT_HEADING, type RelateSave } from './relate.ts';
import type { AreaRef } from './triage.ts';

type Target = { name: string; emoji: string; confidence: number };

const TOPICS: { test: RegExp; area: Target }[] = [
  { test: /\b(flight|trip|hotel|tokyo|travel|airport|itinerary)\b/i, area: { name: 'Travel', emoji: '✈️', confidence: 0.84 } },
  { test: /\b(gym|workout|run|game|basketball|training)\b/i, area: { name: 'Sports', emoji: '🏀', confidence: 0.82 } },
  { test: /\b(resume|interview|job|career|offer|recruiter)\b/i, area: { name: 'Career', emoji: '💼', confidence: 0.83 } },
  { test: /\b(agent|agents|ship|build|code|feature|api|prompt|deploy)\b/i, area: { name: 'Building', emoji: '🛠️', confidence: 0.88 } },
  { test: /\b(lecture|exam|class|homework|study|essay|office hours|problem set)\b/i, area: { name: 'School', emoji: '🎓', confidence: 0.85 } },
];
const PICNIC = /\bpicnic\b/i;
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
/**
 * M11: a restaurant the stand-in knows by name, in a note or in a picture, so the same place can be
 * saved twice. The pictures are fixtures/m11/steak-1.jpg, steak-2.jpg and scribe-screenshot.jpg, known by their size.
 */
export const FAKE_STEAK = { name: 'Ember & Oak Steakhouse', neighborhood: 'Thonglor', city: 'Bangkok', address: null, note: 'Dry-aged ribeye. Book ahead.' };
const STEAK = /\bember\s*(?:&|and)\s*oak\b/i;
/** A picture of Scribe itself (a friction log): the restaurant on it is named in passing. */
const OF_SCRIBE = /^\s*Scribe\b/;
FIXTURES['1200x1500'] = { area: { ...FUN, confidence: 0.84 }, text: 'Ember & Oak Steakhouse\nThonglor, Bangkok\nDry-aged ribeye for two\nBook a week ahead', title: 'Ember & Oak Steakhouse in Thonglor', dek: 'Dry-aged ribeye for two. Book a week ahead.', kicker: 'Restaurant' };
FIXTURES['1200x1700'] = { area: { ...FUN, confidence: 0.84 }, text: 'Back at Ember and Oak\nSukhumvit 55, Thonglor\nThe ribeye again, and the creamed spinach', title: 'Back at Ember and Oak', dek: 'The ribeye again, and the creamed spinach.', kicker: 'Restaurant' };
FIXTURES['1200x2600'] = { area: { ...FUN, confidence: 0.8 }, text: 'Scribe\nApp Notes\nEmber & Oak Steakhouse\nThonglor\nThe pin for this place shows twice on the map.', title: 'The steakhouse pin shows twice', dek: 'A note about Scribe’s map.', kicker: 'App note' };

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

/**
 * The real model once answered a pile of screenshots with an Area called "App Screenshots" (M13).
 * The stand-in makes the same mistake for a note about a "screenshot pile", and only for that, so
 * the checks can see the server refuse an Area named after the medium.
 */
const MEDIUM_SLIP = /\bscreenshot pile\b/i;

// ------------------------------------------------------------------ suggested reminders (M18)

/** Engagement bait in a caption ("Comment CUT and I'll send you the list"): never a reminder. */
const BAIT = /\b[Cc]omment\s+["“'‘]?[A-Z]{2,}\b/;
const SIX_DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/**
 * The reminder a save asks for in so many words ("Create a reminder to go to the gym every day
 * except for Sunday"), with its repeat. Null when the save asks for none.
 */
export function fakeAskedReminder(text: string): { title: string; due_date: null; due_time: null; repeat: { every: 'day' | 'week'; weekdays: string[] | null } | null } | null {
  const asked = text.match(/\b(?:remind me to|reminder to)\s+(.+?)(?=\s+every\b|\s+daily\b|[.,;!?\n]|$)/i)?.[1]?.trim();
  if (!asked) return null;
  const repeat = /\bevery ?day,? except (?:for )?sundays?\b/i.test(text)
    ? { every: 'week' as const, weekdays: SIX_DAYS }
    : /\bevery ?day\b|\bdaily\b/i.test(text)
      ? { every: 'day' as const, weekdays: null }
      : null;
  return { title: `${asked[0].toUpperCase()}${asked.slice(1)}`.slice(0, 60), due_date: null, due_time: null, repeat };
}

/** What the stand-in suggests for a save, with M18's two new rules: bait gets nothing, a request gets what it asks. */
function sharpened<T extends { reminder: unknown }>(answer: T, text: string): T {
  return BAIT.test(text) ? { ...answer, reminder: null } : answer;
}

function noteAnswer(text: string, areas: readonly AreaRef[], today: string) {
  const answer = noteAnswerBase(text, areas, today);
  const asked = fakeAskedReminder(text);
  return asked ? { ...answer, reminder: asked } : answer;
}

function noteAnswerBase(text: string, areas: readonly AreaRef[], today: string) {
  if (MEDIUM_SLIP.test(text)) return { areas: [], new_area: { name: 'App Screenshots', emoji: '📸' }, reminder: null };
  // Unsure too, with a proposal no flow ever creates, so a flow can rely on the question being asked (M17).
  if (PICNIC.test(text)) {
    const guess = keyOf(areas, 'Fun');
    return { areas: guess ? [{ key: guess, confidence: 0.35 }] : [], new_area: { name: 'Picnics', emoji: '🧺' }, reminder: null };
  }
  if (HOSTING.test(text)) {
    const guess = keyOf(areas, 'Fun');
    return {
      areas: guess ? [{ key: guess, confidence: 0.35 }] : [],
      new_area: { name: 'Hosting', emoji: '🍲' },
      reminder: /saturday/i.test(text) ? { title: firstClause(text), due_date: comingWeekday(today, 6), due_time: null, repeat: null } : null,
    };
  }
  const topic = TOPICS.find((entry) => entry.test.test(text));
  return { ...file(areas, topic?.area ?? FUN), reminder: null as ReturnType<typeof fakeAskedReminder> };
}

// ------------------------------------------------------------------ a note about a save (M13)

/** The one topic the stand-in knows from a note alone: the app the person is building. */
const NOTE_TOPICS: { test: RegExp; area: Target }[] = [{ test: /\bfriction log\b|\bfor my app\b/i, area: { name: 'App Notes', emoji: '📱', confidence: 0.9 } }];
const NOTE_CONFIDENCE = 0.9;
const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Where the person's note says a save goes, when it says so: an Area it names, an Area whose
 * summary it shares three words with, or the one topic above. Null for a note that is only about
 * the save's content ("Ana is vegetarian"), which is every note the earlier milestones use.
 */
export function fakeNoteTarget(note: string | null | undefined, areas: readonly AreaRef[]): Target | null {
  const text = note?.trim();
  if (!text) return null;
  const said = ` ${plain(text)} `;
  const named = areas.find((area) => plain(area.name).length >= 3 && said.includes(` ${plain(area.name)} `));
  if (named) return { name: named.name, emoji: named.emoji, confidence: NOTE_CONFIDENCE };
  const words = fakeKeywords(text);
  const described = areas.find((area) => area.summary && fakeKeywords(`${area.name} ${area.summary}`).filter((word) => words.includes(word)).length >= 3);
  if (described) return { name: described.name, emoji: described.emoji, confidence: NOTE_CONFIDENCE };
  return NOTE_TOPICS.find((entry) => entry.test.test(text))?.area ?? null;
}

/** The name of the Area an answer points at: its first Area, or the one it proposes. */
function answerArea(answer: { areas?: readonly unknown[]; new_area?: unknown }, areas: readonly AreaRef[]): string | null {
  const first = answer.areas?.[0];
  const key = typeof first === 'string' ? first : (first as { key?: string } | undefined)?.key;
  const index = key ? Number(key.slice(1)) - 1 : -1;
  return areas[index]?.name ?? (answer.new_area as { name?: string } | null | undefined)?.name ?? null;
}
const sameName = (a: string | null, b: string) => a !== null && a.toLowerCase() === b.toLowerCase();

export type FakeTriageInput = {
  type: ItemType;
  text?: string | null;
  url?: string | null;
  width?: number | null;
  height?: number | null;
  areas: readonly AreaRef[];
  today: string;
  /** What the person wrote about the save. It can say where the save goes (see fakeNoteTarget). */
  note?: string | null;
  /** The names of the Areas the person put the save in: a reminder is kept only if the save belongs there. */
  filed?: readonly string[];
};

export function fakeTriageRaw(input: FakeTriageInput): unknown {
  const base = sharpened(triageAnswer(input) as { kind: unknown; areas: unknown[]; new_area: unknown; reminder: unknown }, input.text ?? '');
  const own = answerArea(base, input.areas);
  // The person said where it is: a reminder that fits another kind of save is not suggested.
  if (input.filed) return input.filed.some((name) => sameName(own, name)) ? base : { ...base, reminder: null };
  const target = fakeNoteTarget(input.note, input.areas);
  // A note that says the save is something else than it looks: filed by the note, and what the picture alone would suggest is dropped.
  if (target && !sameName(own, target.name)) return { kind: base.kind, ...file(input.areas, target), reminder: null };
  return base;
}

function triageAnswer(input: FakeTriageInput): unknown {
  const link = input.url ? parseLink(input.url) : null;
  const pair = link ? fakeLinkAreas(link.url, link.platform) : undefined;
  if (link && pair) {
    // Where it came from decides the Area; the second is only offered (the share card shows both).
    const first = keyOf(input.areas, pair[0].name);
    const second = keyOf(input.areas, pair[1].name);
    if (!first) return { kind: link.type, areas: [], new_area: pair[0], reminder: null };
    return { kind: link.type, areas: [{ key: first, confidence: 0.86 }, ...(second ? [{ key: second, confidence: 0.41 }] : [])], new_area: null, reminder: null };
  }
  if (input.type === 'note' || input.type === 'chat') return { kind: input.type, ...noteAnswer(input.text ?? '', input.areas, input.today) };
  // A recording is filed by its title and what was said in its first minute.
  if (input.type === 'recording') return { kind: null, ...noteAnswer(input.text ?? '', input.areas, input.today), reminder: null };
  const match = fixture(input.type, input.width, input.height);
  const groceries = match === FIXTURES['900x1948'];
  return {
    kind: input.type,
    ...file(input.areas, match.area),
    reminder: groceries ? { title: 'Buy groceries', due_date: comingWeekday(input.today, 6), due_time: '10:00', repeat: null } : null,
  };
}

export type FakeExtractInput = {
  type: ItemType;
  text: string | null;
  width: number | null;
  height: number | null;
  attempt: number;
  /** A PDF of slides: the words the file itself holds on each page. The stand-in reads those in place of its fixed document. */
  pages?: readonly string[];
};

/** Throws on the first attempt for the fixtures marked to fail, so the failed row and Retry can be walked. */
export function fakeExtract(input: FakeExtractInput): { text: string } {
  if (input.type === 'note' || input.type === 'chat') {
    if (/unreadable/i.test(input.text ?? '') && input.attempt < 2) throw new Error('stand-in failure on the first attempt');
    return { text: input.text ?? '' };
  }
  if (input.type === 'document' && input.pages?.length) {
    return { text: input.pages.map((page, index) => `Page ${index + 1}\n${page.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join('\n')}`).join('\n') };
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
  /** A recording: the title from the recorder, and the notes typed while it ran. */
  title?: string | null;
  notes?: readonly { t: number; text: string }[];
  /** The person's active goals, in the order the model is shown them (g1, g2). */
  goals?: readonly { text: string }[];
  /** AI chats the person linked to this save: each adds a "From your AI chat" section. */
  linkedChats?: readonly { title: string | null; text: string }[];
  /** A combined guide: how many saves the source is made of. */
  combined?: number;
  /** A recording: what was added to it (M14). The stand-in gives each a paragraph, with its time. */
  attached?: readonly AttachedInput[];
  /** A PDF whose pages are slides: how many. */
  deckPages?: number | null;
  /** The names of the Areas the person moved the save to: a reminder is kept only if the save belongs there. */
  filed?: readonly string[];
  /** The places the person already has, in the order the model is shown them (p1, p2). */
  places?: readonly Pick<KnownPlace, 'name' | 'neighborhood' | 'city'>[];
};

const empty = { blocks: [], actionables: [], places: [], goals: [], reminder: null, thread: null, event: null, transcript: null, follow_along: null, deck: null, kicker: null, dek: null };
const block = (type: string, text: string) => ({ type, text, attribution: null, name: null, neighborhood: null });

export function fakeUnderstandRaw(input: FakeUnderstandInput): unknown {
  const answer = sharpened(byNote(withPlaces(withGoals(whereFiled(understandAnswer(input) as Answer, input), input), input), input), input.rawText);
  if (answer.view === 'media_only') return answer;
  const note = input.contextNote?.trim();
  const chats = (input.linkedChats ?? []).flatMap((chat) => [block('h', LINKED_CHAT_HEADING), block('p', chatSettled(chat.text))]);
  return { ...answer, blocks: [...(note ? [block('p', `With your note in mind: ${note}`)] : []), ...answer.blocks, ...chats] };
}

type Answer = { blocks: unknown[]; view: string; title: string; goals: string[]; reminder: unknown; areas?: string[]; new_area?: unknown; places?: unknown[] };

/** The person moved the save: what the save alone would suggest is kept only if it belongs where they put it, as in triage. */
function whereFiled(answer: Answer, input: FakeUnderstandInput): Answer {
  if (!input.filed?.length || !answer.reminder) return answer;
  const own = answerArea(answer, input.areas);
  return input.filed.some((name) => sameName(own, name)) ? answer : { ...answer, reminder: null };
}

/** A note that says where the save goes (M13) wins over what the save looks like, as in triage. */
function byNote(answer: Answer, input: FakeUnderstandInput): Answer {
  const target = fakeNoteTarget(input.contextNote, input.areas);
  if (!target || sameName(answerArea(answer, input.areas), target.name)) return answer;
  const key = keyOf(input.areas, target.name);
  return { ...answer, areas: key ? [key] : [], new_area: key ? null : { name: target.name, emoji: target.emoji }, reminder: null };
}

/**
 * Places, as the real model answers them (M11): the restaurant is read wherever its name is, every
 * place says whether the save is about it (not when the picture is of Scribe itself), and a place
 * the person already has is named by its key.
 */
function withPlaces(answer: Answer, input: FakeUnderstandInput): Answer {
  const found = (answer.places ?? []) as { name: string; neighborhood: string | null; city?: string | null }[];
  const steak = STEAK.test(input.rawText) && !found.some((place) => STEAK.test(place.name)) ? [{ ...FAKE_STEAK, at: null }] : [];
  const passing = OF_SCRIBE.test(input.rawText);
  const places = [...found, ...steak].map((place) => {
    const twin = (input.places ?? []).findIndex((known) => samePlace(known, place));
    return { ...place, about: !(passing && STEAK.test(place.name)), same_as: twin >= 0 ? `p${twin + 1}` : null };
  });
  return { ...answer, places };
}

/** What a linked chat adds: the first thing the assistant said, or the chat's first line. */
function chatSettled(text: string): string {
  const said = parseChatTurns(text).find((turn) => turn.role === 'assistant')?.text;
  const first = (said ?? text).split('\n').map((line) => line.trim()).find(Boolean) ?? '';
  if (first.length <= 400) return first || 'A conversation about this save.';
  // A long answer is cut at the end of a sentence, not in the middle of a word.
  const cut = first.slice(0, 400);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return end > 80 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

/** Tags the save to the goals it helps. A save that helps a goal and names a day also gets a reminder. */
function withGoals(answer: Answer, input: FakeUnderstandInput): Answer {
  const text = `${answer.title} ${input.rawText.slice(0, 4000)}`;
  const goals = (input.goals ?? []).flatMap((goal, index) => (fakeGoalFits(goal.text, text) ? [`g${index + 1}`] : []));
  if (goals.length === 0) return answer;
  const day = WEEKDAYS.findIndex((name) => new RegExp(`\\b${name}\\b`, 'i').test(input.rawText));
  const reminder = answer.reminder ?? (day >= 0 && !input.combined ? { title: firstClause(input.rawText).slice(0, 60), due_date: comingWeekday(input.today, day), due_time: null, repeat: null } : null);
  return { ...answer, goals, reminder };
}

const PM_TODOS = ['Draft five behavioral stories', 'Practice one product-sense question out loud', 'Build a metric tree for an app you use', 'Book a mock interview'];

/** A guide written from several saves: every source's words, in order, under one title. */
function combinedAnswer(input: FakeUnderstandInput): unknown {
  const sources = input.rawText.split(/\n{2,}(?=Source \d+ of \d+\. )/).map((part) => part.replace(/^Source \d+ of \d+\. .*\n?/, '').trim());
  const words = sources.join('\n\n');
  const pm = /pm interview/i.test(words);
  const answer = noteAnswer(words, input.areas, input.today);
  const paragraphs = sources.flatMap((source) => source.split(/\n+/).map((line) => line.trim()).filter((line) => line && line !== '(nothing to read)'));
  return {
    ...empty,
    areas: answer.areas.filter((entry) => entry.confidence >= 0.6).map((entry) => entry.key),
    new_area: answer.areas.some((entry) => entry.confidence >= 0.6) ? null : answer.new_area,
    // (Named after what the first source says, not after the note the person wrote beside it.)
    title: pm ? 'Your PM interview guide, in one place' : `${firstClause(paragraphs.find((part) => !part.startsWith('The person’s note on this one:')) ?? paragraphs[0] ?? 'Notes')}, in one place`,
    dek: `${input.combined} saves about the same thing, merged.`,
    kicker: 'Guide',
    view: 'article',
    blocks: paragraphs.map((part) => block('p', part)),
    actionables: pm ? PM_TODOS.map((text) => ({ text, detail: null, url: null, reminder_title: null })) : [],
  };
}

function understandAnswer(input: FakeUnderstandInput): unknown {
  if (input.combined) return combinedAnswer(input);
  if (isLinkType(input.type)) return linkAnswer(input);
  if (input.type === 'recording') return recordingAnswer(input);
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

  if (input.type === 'document' && input.deckPages) return deckAnswer(input);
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
      reminder: { title: 'Buy groceries', due_date: comingWeekday(input.today, 6), due_time: '10:00', repeat: null },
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
      places: [{ name: 'Sanders Theatre', neighborhood: 'Cambridge', city: 'Cambridge', address: '45 Quincy St, Cambridge', note: 'Winter concert, Jan 16 at 8 PM.' }],
      reminder: { title: 'Winter concert tomorrow, 8 PM', due_date: '2027-01-15', due_time: '18:00', repeat: null },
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

const timed = (at: string, title: string, text: string) => ({ ...block('ts', text), at, title });
const placed = (name: string, neighborhood: string, text: string) => ({ ...block('place', text), name, neighborhood });

/** A link's page: the design's own examples by their titles, and anything else from its words. */
function linkAnswer(input: FakeUnderstandInput): unknown {
  const to = (name: string, emoji: string) => {
    const key = keyOf(input.areas, name);
    return key ? { areas: [key], new_area: null } : { areas: [], new_area: { name, emoji } };
  };
  if (input.rawText.includes(FAKE_HARNESS.title)) {
    return {
      ...empty,
      ...to('Building', '🛠️'),
      title: FAKE_HARNESS.title,
      dek: 'A 14-minute talk, as timestamped notes.',
      kicker: 'Video',
      view: 'transcript',
      blocks: [
        block('p', 'The talk argues that most of an agent’s behavior comes from the loop around the model: what it is allowed to see, call and remember. These notes follow the video’s order. Tap a timestamp to jump there.'),
        ...FAKE_HARNESS.notes.slice(0, 2).map(([at, title, text]) => timed(at, title, text)),
        { ...block('q', 'The model is the engine. The harness is the rest of the car.'), attribution: 'At 3:02' },
        ...FAKE_HARNESS.notes.slice(2).map(([at, title, text]) => timed(at, title, text)),
      ],
      actionables: ['Sketch the loop for your own agent', 'List the tools that need approval', 'Write ten eval tasks'].map((text) => ({ text, detail: null, url: null, reminder_title: null })),
      transcript: { summary: FAKE_HARNESS.summary, key_points: FAKE_HARNESS.points, chapters: FAKE_HARNESS.chapters.map(([at, title, summary]) => ({ at, title, summary })) },
    };
  }
  if (input.rawText.includes(FAKE_TOKYO.title)) {
    return {
      ...empty,
      ...to('Travel', '✈️'),
      title: FAKE_TOKYO.title,
      dek: FAKE_TOKYO.dek,
      kicker: 'Places',
      view: 'map',
      blocks: [
        block('p', 'The reel moves fast: half a minute, six restaurants. Slowed down, it is a tidy itinerary, and nothing needs a reservation more than a week out.'),
        ...FAKE_TOKYO.places.slice(0, 3).map(([, name, neighborhood, note]) => placed(name, neighborhood, note)),
        { ...block('q', 'Go before 11:30 or after two. In between, everyone has the same idea.'), attribution: 'Said in the reel at 0:21' },
        ...FAKE_TOKYO.places.slice(3).map(([, name, neighborhood, note]) => placed(name, neighborhood, note)),
      ],
      actionables: FAKE_TOKYO.places.map(([, name, neighborhood]) => ({ text: name, detail: neighborhood, url: null, reminder_title: null })),
      places: FAKE_TOKYO.places.map(([at, name, neighborhood, note]) => ({ name, neighborhood, city: 'Tokyo', address: null, note, at })),
    };
  }
  if (input.rawText.includes(FAKE_PUSH_DAY.title)) {
    const moves = FAKE_PUSH_DAY.moves;
    return {
      ...empty,
      ...to('Sports', '🏀'),
      title: FAKE_PUSH_DAY.title,
      dek: FAKE_PUSH_DAY.dek,
      kicker: 'Workout',
      view: 'follow_along',
      blocks: [
        block('p', FAKE_PUSH_DAY.intro),
        block('h', 'The routine'),
        ...moves.map(([at, name, sets, reps, cue]) => ({ ...block('ex', ''), name, sets: `${sets} × ${reps}`, cue, at })),
        { ...block('q', FAKE_PUSH_DAY.quote[0]), attribution: FAKE_PUSH_DAY.quote[1] },
      ],
      actionables: moves.map(([, name, sets, reps]) => ({ text: `${name}, ${sets} × ${reps}`, detail: null, url: null, reminder_title: null })),
      follow_along: {
        kind: 'workout',
        total_minutes: FAKE_PUSH_DAY.minutes,
        serves: null,
        ingredients: [],
        sections: FAKE_PUSH_DAY.sections.map(([title, which]) => ({
          title,
          steps: which.map((index) => moves[index]).map(([at, name, sets, reps, cue]) => ({ name, detail: cue, sets, reps, rest_seconds: FAKE_PUSH_DAY.rest, duration_seconds: null, at })),
        })),
      },
    };
  }
  if (input.rawText.includes(FAKE_SALMON.title)) {
    return {
      ...empty,
      ...to('Fun', '🎈'),
      title: FAKE_SALMON.title,
      dek: FAKE_SALMON.dek,
      kicker: 'Recipe',
      view: 'follow_along',
      blocks: [...FAKE_SALMON.blocks.map(([type, text]) => block(type, text)), { ...block('q', FAKE_SALMON.quote[0]), attribution: FAKE_SALMON.quote[1] }],
      actionables: FAKE_SALMON.shopping.map((text) => ({ text, detail: null, url: null, reminder_title: null })),
      follow_along: {
        kind: 'recipe',
        total_minutes: FAKE_SALMON.minutes,
        serves: FAKE_SALMON.serves,
        ingredients: FAKE_SALMON.ingredients,
        sections: FAKE_SALMON.sections.map(([title, which]) => ({
          title,
          steps: which.map((index) => FAKE_SALMON.steps[index]).map(([at, name, detail, seconds]) => ({ name, detail, sets: null, reps: null, rest_seconds: null, duration_seconds: seconds || null, at })),
        })),
      },
    };
  }
  if (input.rawText.includes(FAKE_MOBILITY.title)) {
    return {
      ...empty,
      ...to('Sports', '🏀'),
      title: FAKE_MOBILITY.title,
      dek: FAKE_MOBILITY.dek,
      kicker: 'Warm-up',
      view: 'article',
      blocks: [block('p', 'Three movements to open the hips before a lifting session, about a minute each.'), ...FAKE_MOBILITY.moves.map(([at, title, text]) => timed(at, title, text))],
    };
  }
  if (input.rawText.includes(FAKE_PAGE.title)) {
    return { ...empty, ...to('School', '🎓'), title: FAKE_PAGE.title, dek: FAKE_PAGE.dek, kicker: 'Study skills', view: 'article', blocks: [...FAKE_PAGE.paragraphs.map((part) => block('p', part))] };
  }
  // Any other link: the page's own title and words, filed by them. A long timed transcript opens as one.
  const preamble = linkPreamble(input.rawText);
  const named = preamble.match(/^Title: (.+)$/m)?.[1]?.trim();
  const body = preamble.split('\n').filter((line) => !/^(Title|By|Caption): /.test(line)).join('\n');
  // Words that say nothing about where they go are read with the person's note, as the real model
  // reads both: a tsukemen reel "for the January trip" is Travel, not Fun.
  const own = `${named ?? ''} ${body}`;
  const note = input.contextNote ?? '';
  const told = !TOPICS.some((entry) => entry.test.test(own)) && TOPICS.some((entry) => entry.test.test(note));
  const answer = noteAnswer(told ? note : own, input.areas, input.today);
  const filed = { areas: answer.areas.filter((entry) => entry.confidence >= 0.6).map((entry) => entry.key), new_area: answer.new_area };
  const spoken = parseTimedText(input.rawText);
  const paragraphs = body.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  const title = (named ?? firstClause(body || spoken[0]?.text || 'Link')).slice(0, 120);
  if (!named && spoken.length === 0 && paragraphs.length > 0) {
    // Words that came with the save and say nothing about themselves (a seeded library): headline, then a line under it, then the rest.
    const [first, ...rest] = paragraphs;
    const dek = rest.length > 1 && rest[0].length <= 160 ? rest[0] : null;
    return { ...empty, ...filed, title: first.split('\n')[0].slice(0, 120), dek, view: 'article', blocks: (dek ? rest.slice(1) : rest).map((part) => block('p', part)) };
  }
  if (spoken.length === 0) return { ...empty, ...filed, title, view: 'article', blocks: paragraphs.map((part) => block('p', part)) };
  const every = Math.max(1, Math.ceil(spoken.length / 6));
  const heads = spoken.filter((_, index) => index % every === 0);
  const long = spoken[spoken.length - 1].t >= 300;
  return {
    ...empty,
    ...filed,
    title,
    view: long ? 'transcript' : 'article',
    blocks: heads.map((line) => timed(clockLabel(line.t), firstClause(line.text).slice(0, 48), line.text)),
    transcript: long ? { summary: [spoken[0].text], key_points: heads.slice(0, 3).map((line) => line.text), chapters: heads.map((line) => ({ at: clockLabel(line.t), title: firstClause(line.text).slice(0, 48), summary: null })) } : null,
  };
}

// ------------------------------------------------------------------ decks (M8)

/** The words of each page, from the "Page N" lines the reader writes. */
function pagesOf(rawText: string): string[][] {
  const pages: string[][] = [];
  for (const line of rawText.split('\n').map((entry) => entry.trim()).filter(Boolean)) {
    if (/^Page \d+$/.test(line)) pages.push([]);
    else pages[pages.length - 1]?.push(line);
  }
  return pages;
}

/** A PDF of slides: the design's lecture by its first slide, and any other deck from its own titles. */
function deckAnswer(input: FakeUnderstandInput): unknown {
  const school = keyOf(input.areas, 'School');
  const filed = school ? { areas: [school], new_area: null } : { areas: [], new_area: { name: 'School', emoji: '🎓' } };
  const pages = pagesOf(input.rawText);
  if (pages[0]?.[0] === FAKE_LECTURE.slides[0][0]) {
    return {
      ...empty,
      ...filed,
      title: FAKE_LECTURE.title,
      dek: FAKE_LECTURE.dek,
      kicker: FAKE_LECTURE.kicker,
      view: 'deck',
      blocks: FAKE_LECTURE.blocks.map(([type, text, attribution]) => ({ ...block(type, text), attribution: attribution ?? null })),
      actionables: FAKE_LECTURE.actionables.map((text) => ({ text, detail: null, url: null, reminder_title: null })),
      deck: { key_points: FAKE_LECTURE.points },
    };
  }
  const titles = pages.map((page) => page[0]).filter(Boolean);
  return {
    ...empty,
    ...filed,
    title: (titles[0] ?? 'Slides').slice(0, 80),
    dek: `${input.deckPages} slides, with notes on each one.`,
    kicker: 'Slides',
    view: 'deck',
    blocks: pages.filter((page) => page.length > 1).slice(0, 12).flatMap(([title, ...rest]) => [block('h', title), block('p', rest.join(' '))]),
    deck: { key_points: pages.filter((page) => page.length > 1).slice(1, 5).map(([title, ...rest]) => `${title}: ${rest.join(' ')}`.slice(0, 200)) },
  };
}

/** Notes for a batch of slides: each from the words on its own page, with the term the lecture's slide defines. */
export function fakeDeckNotesRaw(input: { pages: readonly { n: number; text: string }[] }): unknown {
  return {
    pages: input.pages.map((page) => {
      const [title = '', ...rest] = page.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const term = fakeSlide(title)?.[3];
      return { n: page.n, title, notes: rest.join(' '), terms: term ? [term] : [] };
    }),
  };
}

// ------------------------------------------------------------------ recordings (M6)

const LECTURE = [
  'This lecture looks at how a table of answers is filled one row at a time.',
  'Every cell holds the best answer for a smaller question, and the next row reads from the one above it.',
  'The order matters, because a cell may only use cells that are already filled.',
  'A good way to check the idea is to fill a small table by hand before writing anything down.',
  'The cost is the number of cells times the work done in each one.',
  'Most mistakes come from the first row and the first column, so those are worth a second look.',
  'When the table is full, the answer sits in the last cell, and the path back to the start explains it.',
  'Keep the notes from this part of the class, since the exam asks for the same steps.',
];
const OVERLAP_WORDS = 3;

/**
 * What the stand-in hears in one segment of a recording: the same words every time, different for
 * every segment. A segment that overlaps the one before starts with that one's last words, as a
 * real transcription does, so the stitching has something to remove.
 */
export function fakeTranscript(ord: number, overlapSeconds = 0): string {
  const turn = ord % LECTURE.length;
  const body = `Part ${ord + 1}. ${[...LECTURE.slice(turn), ...LECTURE.slice(0, turn)].join(' ')} That closes minute ${ord + 1} of the lecture.`;
  if (overlapSeconds <= 0 || ord === 0) return body;
  return `${fakeTranscript(ord - 1).split(' ').slice(-OVERLAP_WORDS).join(' ')} ${body}`;
}

/**
 * Which slide was up when (M14): each slide at the first line, from the one before on, that says
 * its title. The fixture deck's titles are phrases of the stand-in lecture, so a local run has
 * slides that match and one that does not.
 */
export function fakeSlideMatchRaw(input: { slides: readonly { n: number; title: string; text?: string }[]; lines: readonly { t: number; text: string }[]; on?: number | null }): unknown {
  const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const spoken = input.lines.filter((line) => !isMarkerLine(line.text));
  const found: { n: number; at: string }[] = [];
  let from = 0;
  for (const slide of input.slides) {
    // In a part of a long recording: only the slides after the one the speaker was on.
    if (input.on && slide.n <= input.on) continue;
    const title = plain(slide.title);
    if (!title) continue;
    const at = spoken.findIndex((line, index) => index >= from && plain(line.text).includes(title));
    if (at < 0) continue;
    found.push({ n: slide.n, at: clockLabel(spoken[at].t) });
    from = at;
  }
  return { slides: found };
}

/** Chapters for one part of a long transcript: where it starts and, when it is long enough, its middle. */
export function fakeChaptersRaw(input: { text: string; max: number }): unknown {
  const lines = parseTimedText(input.text).filter((line) => !isMarkerLine(line.text));
  const heads = lines.length > 4 && input.max > 1 ? [lines[0], lines[Math.floor(lines.length / 2)]] : lines.slice(0, 1);
  return { chapters: heads.map((line) => ({ at: clockLabel(line.t), title: firstClause(line.text).slice(0, 48), summary: line.text.split(/(?<=[.!?])\s/).slice(0, 2).join(' ').slice(0, 200), points: [] })) };
}

/** A recording's page: the title from the recorder, the typed notes first, then the moments worth jumping to. */
function recordingAnswer(input: FakeUnderstandInput): unknown {
  const spoken = parseTimedText(input.rawText).filter((line) => !isMarkerLine(line.text));
  const answer = noteAnswer(`${input.title ?? ''} ${spoken.map((line) => line.text).join(' ').slice(0, 4000)}`, input.areas, input.today);
  // A voice note is suggested a reminder only when it asks for one (M18).
  const filed = { areas: answer.areas.filter((entry) => entry.confidence >= 0.6).map((entry) => entry.key), new_area: answer.new_area, reminder: fakeAskedReminder(spoken.map((line) => line.text).join(' ')) };
  const every = Math.max(1, Math.ceil(spoken.length / 6));
  const heads = spoken.filter((_, index) => index % every === 0);
  const length = spoken.at(-1)?.t ?? 0;
  return {
    ...empty,
    ...filed,
    title: (input.title?.trim() || firstClause(spoken[0]?.text ?? 'Recording')).slice(0, 120),
    dek: length >= 300 ? `A recording of ${lengthLabel(length)}, as timestamped notes.` : 'A short recording, transcribed.',
    kicker: 'Recording',
    view: 'transcript',
    blocks: [
      ...(input.notes ?? []).map((note) => block('p', `You noted at ${clockLabel(note.t)}: ${note.text}`)),
      ...(input.attached ?? []).map((thing) => block('p', `${attachedWhen(thing.at)}. ${thing.label}${thing.text ? `: ${thing.text.replace(/\s+/g, ' ').slice(0, 400)}` : ''}`)),
      ...heads.map((line) => timed(clockLabel(line.t), firstClause(line.text).slice(0, 48), line.text)),
    ],
    transcript: {
      summary: spoken.slice(0, 1).map((line) => line.text),
      key_points: heads.slice(0, 3).map((line) => line.text),
      chapters: heads.map((line) => ({ at: clockLabel(line.t), title: firstClause(line.text).slice(0, 48), summary: null })),
    },
  };
}

/** What to paint for an Area: fixed words, so a local cover needs no model. */
/** The rolling summary of an Area (M13): the titles it holds, the newest last. One the stand-in did not write is kept as it is. */
export function fakeAreaSummaryRaw(input: { summary: string | null; title: string }): unknown {
  const HEAD = 'Holds: ';
  const title = input.title.replace(/[;\s]+/g, ' ').trim().slice(0, 60);
  if (input.summary && !input.summary.startsWith(HEAD)) return { summary: input.summary };
  const held = input.summary ? input.summary.slice(HEAD.length).split('; ').filter(Boolean) : [];
  const titles = held.includes(title) || !title ? held : [...held, title].slice(-4);
  return { summary: `${HEAD}${titles.join('; ')}` };
}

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

const SMALL_WORDS = new Set(
  'a an the of and or to in on at for from with by is are was were be been it its this that these those my your our me i you we they he she what where when which who how do does did should can could would will about as into than then so if not no yes any some there here have has had just also up out over under again more most very too show tell find give get'.split(
    ' ',
  ),
);

/** The words of a text that carry meaning, lower-cased and cut back to a rough stem ("groceries" and "grocery" are one word). */
export function fakeKeywords(text: string): string[] {
  const words: string[] = [];
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 2 || SMALL_WORDS.has(raw)) continue;
    let word = raw;
    if (word.endsWith('ies') && word.length > 4) word = `${word.slice(0, -3)}y`;
    else if (word.endsWith('sses')) word = word.slice(0, -2);
    else if (word.endsWith('s') && !word.endsWith('ss') && word.length > 3) word = word.slice(0, -1);
    if (word.endsWith('ing') && word.length > 5) word = word.slice(0, -3);
    if (!words.includes(word)) words.push(word);
  }
  return words;
}

/**
 * A fixed vector per text, so embedding needs no model either. Each word that carries meaning
 * lights one dimension, so two texts are close when they share words: local search then ranks
 * by something a person can predict. A text with no such words is the zero vector.
 */
export function fakeEmbedding(text: string, dimensions: number): number[] {
  const vector = new Array<number>(dimensions).fill(0);
  const words = fakeKeywords(text);
  for (const word of words) {
    let hash = 2166136261;
    for (let i = 0; i < word.length; i++) hash = Math.imul(hash ^ word.charCodeAt(i), 16777619) >>> 0;
    vector[hash % dimensions] += 1;
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return norm === 0 ? vector : vector.map((value) => (value === 0 ? 0 : Number((value / norm).toFixed(6))));
}

// ------------------------------------------------------------------ goals, facts and relations (M7)

// What a goal is about, and the words of a save or reminder that is a step toward it.
const GOAL_TOPICS: { goal: RegExp; step: RegExp }[] = [
  { goal: /\b(product role|pm role|job|career|interviews?)\b/i, step: /\b(interviews?|recruiter|resume|résumé|product roles?|product sense|behavioral|pm)\b/i },
  { goal: /\b(tokyo|japan)\b/i, step: /\b(tokyo|japan|ramen|tsukemen|sushi|izakaya|ryokan|rail pass(es)?)\b/i },
  { goal: /\b(push day|lift|lifting|gym|workout)\b/i, step: /\b(push day|workout|bench|mobility|lift|lifting|gym)\b/i },
  { goal: /\b(agents?|side project)\b/i, step: /\b(agents?|harness|evals?)\b/i },
];

/** True when a text is plainly a step toward a goal: a known subject, or two words that carry meaning in common. */
export function fakeGoalFits(goal: string, text: string): boolean {
  if (GOAL_TOPICS.some((topic) => topic.goal.test(goal) && topic.step.test(text))) return true;
  const words = fakeKeywords(text);
  return fakeKeywords(goal).filter((word) => words.includes(word)).length >= 2;
}

/** The saves and reminders a new goal is about. */
export function fakeGoalMatchRaw(input: { goal: string; saves: readonly { title: string | null; dek: string | null }[]; reminders: readonly { title: string }[] }): unknown {
  return {
    saves: input.saves.flatMap((save, index) => (fakeGoalFits(input.goal, `${save.title ?? ''} ${save.dek ?? ''}`) ? [`s${index + 1}`] : [])),
    reminders: input.reminders.flatMap((reminder, index) => (fakeGoalFits(input.goal, reminder.title) ? [`r${index + 1}`] : [])),
  };
}

/** The one goal a hand-typed reminder helps. */
export function fakeTagReminderRaw(input: { title: string; goals: readonly { text: string }[] }): unknown {
  const index = input.goals.findIndex((goal) => fakeGoalFits(goal.text, input.title));
  return { goal: index >= 0 ? `g${index + 1}` : null };
}

const EMOJI: [RegExp, string][] = [
  [/\b(hot pot|host|hosting)\b/i, '🍲'],
  [/\b(eat|food|ramen|restaurants?)\b/i, '🍜'],
  [/\b(japan|tokyo)\b/i, '🗾'],
  [/\b(trip|travel|flight)\b/i, '✈️'],
  [/\b(books?|read|reads|reading)\b/i, '📚'],
  [/\b(lift|lifts|gym|push day|workout)\b/i, '💪'],
  [/\b(product|roles?|job|interviews?|interviewing|career)\b/i, '💼'],
  [/\b(agents?|ship|project|code)\b/i, '🚀'],
  [/\b(neighborhoods?|places?|map)\b/i, '📍'],
  [/\b(lists?|aisle|groceries)\b/i, '🧾'],
  [/\b(bake|bread|sourdough)\b/i, '🍞'],
  [/\b(juggle|juggling)\b/i, '🤹'],
];

/** One emoji for a new fact or goal, by its words. */
export function fakeEmojiRaw(kind: 'fact' | 'goal', text: string): unknown {
  return { emoji: EMOJI.find(([test]) => test.test(text))?.[1] ?? (kind === 'goal' ? '🎯' : '📝') };
}

const VIEW_WORDS: Record<string, string> = { article: 'an article', list: 'a list', map: 'a map', transcript: 'a transcript', thread: 'a thread', event: 'an event', media_only: 'a photo', follow_along: 'a follow-along', deck: 'a deck' };

export type FakeFactInput = {
  kind: 'answer' | 'area' | 'view';
  /** What the person typed under "What was off?". */
  note?: string | null;
  /** The save that was moved or shown differently. */
  title?: string | null;
  /** Where it went (Area names), or how it is shown now (a view). */
  after?: readonly string[] | string | null;
  known: readonly string[];
};

/** The one fact a correction may become. "I want …" is a preference; a bare "wrong" is not. */
export function fakeFactRaw(input: FakeFactInput): unknown {
  if (input.kind === 'answer') {
    const wish = (input.note ?? '').trim().match(/^i(?: would| 'd|’d|'d)? (?:want|wanted|prefer|like|need)(?:ed)? (?:to see |to have )?(.+)$/i)?.[1];
    if (!wish) return { fact: null, emoji: null };
    const fact = `Wants ${wish.replace(/[.!]+$/, '')}`;
    return { fact, emoji: (fakeEmojiRaw('fact', fact) as { emoji: string }).emoji };
  }
  const title = input.title?.trim();
  if (!title) return { fact: null, emoji: null };
  if (input.kind === 'area') {
    const area = Array.isArray(input.after) ? input.after[0] : null;
    return area ? { fact: `Saves like “${title}” go under ${area}`, emoji: '🗂️' } : { fact: null, emoji: null };
  }
  const view = typeof input.after === 'string' ? VIEW_WORDS[input.after] : null;
  return view ? { fact: `Likes saves like “${title}” shown as ${view}`, emoji: '👀' } : { fact: null, emoji: null };
}

/**
 * Whether a save should be combined with or linked to the saves nearest to it. The stand-in is
 * strict, so ordinary test saves gain no proposals: only saves titled as PM interview material
 * are combined, and a chat is linked only when its title carries every word of the other's.
 */
export function fakeRelateRaw(input: { save: RelateSave; candidates: readonly RelateSave[] }): unknown {
  const pm = (save: RelateSave) => save.type !== 'chat' && /pm interview/i.test(save.title ?? '');
  const combine = pm(input.save) ? input.candidates.flatMap((other, index) => (pm(other) ? [`s${index + 1}`] : [])) : [];
  const about = (chat: RelateSave, other: RelateSave) => {
    const words = fakeKeywords(other.title ?? '');
    const said = fakeKeywords(chat.title ?? '');
    return words.length >= 2 && words.every((word) => said.includes(word));
  };
  const link = input.candidates.findIndex((other) =>
    input.save.type === 'chat' ? other.type !== 'chat' && about(input.save, other) : other.type === 'chat' && about(other, input.save),
  );
  return {
    combine,
    combine_reason: combine.length > 0 ? 'Same topic as your other PM interview saves' : null,
    link: link >= 0 ? `s${link + 1}` : null,
    link_reason: link >= 0 ? 'You asked an AI about this' : null,
  };
}

// ------------------------------------------------------------------ Ask (M3)

export type FakeToolResult = { tool: string; input: unknown; output: unknown };
export type FakeChatInput = {
  question: string;
  /** YYYY-MM-DD in the person's time zone. */
  today: string;
  hasLocation: boolean;
  hasPhoto: boolean;
  /** What the last answer in this conversation showed. */
  shown: { kind: string; item_id: string | null; title: string | null }[];
  /** The tools that have run for this question so far, in order. */
  results: FakeToolResult[];
  /** The saves the question is limited to by its context chips ("Ask about this"), M18. */
  items?: string[];
};
export type FakeChatStep = { text?: string; calls?: { tool: string; input: Record<string, unknown> }[] };

type Hit = { item_id: string; type: string; title: string; dek?: string | null; snippet?: string | null; areas?: string[]; places?: number; actionables?: number; view?: string | null };

const WEBISH = /\b(worth|how much|price|prices|cost|costs|latest|news|weather|what is|what's|who is|when is|open now|exchange rate)\b/i;
const NEAR = /\bnear me\b|\bnearby\b|\baround here\b|\bclosest\b|\bclose to me\b/i;
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Two fixed pages on reserved example domains, so a local run never touches the web. */
export function fakeWebSources(_query: string): { title: string; url: string }[] {
  return [
    { title: 'Rail pass or pay as you go? A fare comparison', url: 'https://railfare.example/compare' },
    { title: 'Getting around Tokyo: transit cards explained', url: 'https://tokyotransit.example/cards' },
  ];
}

function fakeWhen(phrase: string | null, today: string): { due_date: string; due_time: string | null } {
  const words = (phrase ?? '').toLowerCase();
  const weekday = WEEKDAYS.findIndex((name) => words.includes(name));
  const [year, month, date] = today.split('-').map(Number);
  const shift = (days: number) => {
    const next = new Date(Date.UTC(year, month - 1, date + days));
    return next.toISOString().slice(0, 10);
  };
  const due_date = weekday >= 0 ? comingWeekday(today, weekday) : /\btoday\b|\btonight\b/.test(words) ? today : shift(1);
  const clock = words.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/);
  const due_time = clock
    ? `${String((Number(clock[1]) % 12) + (clock[3] === 'pm' ? 12 : 0)).padStart(2, '0')}:${clock[2] ?? '00'}`
    : /\bmorning\b/.test(words)
      ? '09:00'
      : /\bafternoon\b/.test(words)
        ? '15:00'
        : /\bevening\b/.test(words)
          ? '18:00'
          : /\btonight\b/.test(words)
            ? '20:00'
            : null;
  return { due_date, due_time };
}

const ANSWERS: { test: RegExp; text: string }[] = [
  { test: /six counters worth the wait/i, text: 'You saved four reels about eating in Tokyo this fall. One of them names six places, and all six sit on two train lines.' },
  { test: /hot pot night/i, text: 'This is the list you screenshotted on Friday for hot pot night. Tick things off here and the article stays in sync.' },
  { test: /agent harness/i, text: 'Here is the talk you saved on Dec 15. The part on tools and permissions starts at 2:14, and the AI chat you had about it is linked in the article.' },
  { test: /push day/i, text: 'The push day reel from Dec 9, written out as five movements with sets and reps.' },
  { test: /pm interview guide/i, text: 'Your interview prep lives in three places. I merged them into one guide and kept the originals attached.' },
];
const RAIL = {
  test: /rail pass/i,
  lead: 'Your rail pass PDF only covers the national pass, and by its own table that pays off once you add a long round trip.',
  beyond: 'For five days inside Tokyo, a prepaid transit card is usually the cheaper choice. A national pass starts to make sense when you add a return trip to Kyoto or Osaka.',
};

// ------------------------------------------------------------------ Ask edits a save (M18)

/** The edits the stand-in knows how to make. Anything else goes to the usual rules. */
const EDITS_KNOWN = [
  /^(?:please\s+)?(?:make|shorten|cut)\b.*\bsummary\b/i,
  /^(?:please\s+)?add (?:a )?(?:section|part) (?:on|about) /i,
  /^(?:please\s+)?(?:remove|delete|drop|cut) the last paragraph\b/i,
  /^(?:please\s+)?rename (?:it|this|the save)\b/i,
];

/** A shorter summary line that always reads differently: the first sentence, else the first clause, else half the words. */
export function shorterSummary(dek: string): string {
  const text = dek.replace(/\s+/g, ' ').trim();
  const sentence = text.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? text;
  if (sentence !== text) return sentence;
  const clause = text.split(/[,;:—–]/)[0].replace(/[.!?]+$/, '').trim();
  if (clause && clause.length < text.replace(/[.!?]+$/, '').length) return `${clause}.`;
  const words = text.replace(/[.!?]+$/, '').split(' ');
  return `${words.slice(0, Math.max(1, Math.floor(words.length / 2))).join(' ')}.`;
}

type WriteupRead = { item_id: string; title: string; dek: string | null; blocks: { i: number; type: string }[] };

/** The edit the stand-in makes for a request it knows, from the write-up it read. Null when it knows none. */
function fakeEdit(question: string, writeup: WriteupRead): Record<string, unknown> | null {
  const kept = writeup.blocks.map((block) => ({ keep: block.i }));
  if (/\bsummary\b/i.test(question) && /\b(shorten|shorter|short|one sentence|brief)\b/i.test(question) && writeup.dek) {
    return { dek: shorterSummary(writeup.dek), summary: 'Shortened the summary' };
  }
  const section = question.match(/\badd (?:a )?(?:section|part) (?:on|about) (.+?)[.!]?$/i);
  if (section) {
    const topic = section[1].trim();
    return { blocks: [...kept, { type: 'h', text: capitalize(topic) }, { type: 'p', text: `A section on ${topic}, to fill in.` }], summary: `Added a section on ${topic}` };
  }
  if (/\b(remove|delete|drop|cut) the last paragraph\b/i.test(question)) {
    const last = writeup.blocks.findLast((block) => block.type === 'p');
    if (!last) return null;
    return { blocks: kept.filter((entry) => entry.keep !== last.i), summary: 'Removed the last paragraph' };
  }
  const rename = question.match(/^(?:please\s+)?rename (?:it|this|the save)\s+(?:to\s+)?(.+?)[.!]?$/i);
  if (rename) return { title: rename[1].trim(), summary: `Renamed it ${rename[1].trim()}` };
  return null;
}

/**
 * Editing a save the question is about (M18): the save chipped with "Ask about this", else the
 * one the last answer edited or showed. Read its write-up, send the edit, confirm in a sentence.
 * Null for anything that is not a request to change a save's words.
 */
function fakeEditStep(input: FakeChatInput, question: string, last: (tool: string) => Record<string, unknown> | undefined): FakeChatStep | null {
  if (!EDITS_KNOWN.some((known) => known.test(question))) return null;
  const target = input.items?.[0] ?? input.shown.find((card) => card.item_id && (card.kind === 'edit' || card.kind === 'save'))?.item_id ?? null;
  if (!target) return null;
  const read = last('get_writeup');
  if (!read) return { calls: [{ tool: 'get_writeup', input: { item_id: target } }] };
  if (typeof read.error === 'string') return { text: `I couldn’t change it. ${read.error}` };
  const done = last('edit_save');
  if (done) {
    if (typeof done.error === 'string') return { text: `I couldn’t change it. ${done.error}` };
    const summary = (done.edited as { summary?: string } | undefined)?.summary ?? 'Changed it';
    return { text: `Done. ${summary}.` };
  }
  const edit = fakeEdit(question, read as unknown as WriteupRead);
  if (!edit) return { text: 'I’m not sure what to change. Tell me which part, and how.' };
  return { calls: [{ tool: 'edit_save', input: { item_id: target, ...edit } }] };
}

/**
 * The stand-in for the chat model: given the question and what the tools have returned so far,
 * the next step. It follows the same rules the real model is given (search first, cards before
 * words, say so when going beyond the saves), with fixed wording for the design's questions.
 */
export function fakeChatStep(input: FakeChatInput): FakeChatStep {
  const question = input.question.replace(/^slowly:\s*/i, '').trim();
  const last = (tool: string) => input.results.filter((result) => result.tool === tool).at(-1)?.output as Record<string, unknown> | undefined;
  const call = (tool: string, args: Record<string, unknown>): FakeChatStep => ({ calls: [{ tool, input: args }] });

  if (input.hasPhoto) {
    if (!last('beyond_saves')) return call('beyond_saves', { source: 'general' });
    return { text: 'I can see the photo you attached, but nothing in your saves matches it yet. Save it with + and I can find it again later.' };
  }

  if (/^what can i ask\b/i.test(question)) return last('plain_reply') ? {} : call('plain_reply', { kind: 'help' });

  const editing = fakeEditStep(input, question, last);
  if (editing) return editing;

  const remind = question.match(/^remind me\s+(?:(.+?)\s+)?to\s+(.+?)[.!]?$/i);
  if (remind) {
    const phrase = remind[1] ?? null;
    const task = remind[2];
    const refers = /\b(these|this|it|them|that)\b/i;
    const about = refers.test(task) ? input.shown.find((card) => card.item_id) : undefined;
    if (last('create_reminder')) return { text: about ? `Done. I’ll remind you ${phrase ?? 'then'}, with the list attached.` : `Done. I’ll remind you${phrase ? ` ${phrase}` : ''}.` };
    const title = about ? (/hot pot/i.test(about.title ?? '') && /^buy\b/i.test(task) ? 'Buy hot pot groceries' : capitalize(task.replace(refers, `“${about.title ?? 'that'}”`))) : capitalize(task);
    return call('create_reminder', { title, ...fakeWhen(phrase, input.today), when_phrase: phrase, item_id: about?.item_id ?? null });
  }

  if (NEAR.test(question)) {
    if (!input.hasLocation) {
      if (!last('plain_reply')) return call('plain_reply', { kind: 'chat' });
      return { text: 'I couldn’t tell where you are right now, so I can’t say what is close. Turn on location for Scribe in Settings to see distances.' };
    }
    const near = last('nearby_places');
    if (!near) return call('nearby_places', { query: question.replace(NEAR, '').replace(/\s+/g, ' ').trim() });
    const places = (near.rows ?? []) as { item_id: string; name: string; note?: string | null; distance_m: number }[];
    if (places.length === 0) {
      const nearest = ((near as { nearest?: unknown }).nearest ?? []) as { item_id: string; name: string; neighborhood?: string | null; distance: string }[];
      if (nearest.length > 0) {
        if (!last('show_cards')) return call('show_cards', { cards: [{ kind: 'save', item_id: nearest[0].item_id }] });
        const where = nearest[0].neighborhood ? ` in ${nearest[0].neighborhood}` : '';
        return { text: `Nothing you saved is near you. The closest is ${nearest[0].name}${where}, about ${nearest[0].distance} away.` };
      }
      if (!last('plain_reply')) return call('plain_reply', { kind: 'chat' });
      return { text: 'None of the places you saved are near where you are now.' };
    }
    if (!last('show_cards')) return call('show_cards', { cards: [{ kind: 'near' }, { kind: 'save', item_id: places[0].item_id }] });
    const minutes = Math.max(1, Math.round(places[0].distance_m / 80));
    const walk = minutes <= 60 ? `about ${NUMBER_WORDS[minutes] ?? minutes} ${minutes === 1 ? 'minute' : 'minutes'} on foot` : 'a ride away';
    return { text: `The closest place you saved is ${places[0].name}, ${walk}.${places[0].note ? ` ${places[0].note}` : ''}` };
  }

  const search = last('search_saves');
  if (!search) return call('search_saves', { query: question });

  const hits = (search.hits ?? []) as Hit[];
  const asked = fakeKeywords(question);
  const score = (hit: Hit) => {
    const words = new Set(fakeKeywords(`${hit.title} ${hit.dek ?? ''} ${hit.snippet ?? ''}`));
    return asked.filter((word) => words.has(word)).length;
  };
  const best = Math.max(0, ...hits.map(score));
  const top = best > 0 ? hits.filter((hit) => score(hit) === best) : [];
  const webish = WEBISH.test(question);

  if (top.length === 0) {
    if (webish) {
      if (!last('web_search')) return call('web_search', { query: question });
      return { text: 'Nothing you saved covers this, so this is from the two pages below. Check them before you rely on a number.' };
    }
    return last('plain_reply') ? {} : call('plain_reply', { kind: 'nothing_found' });
  }

  const lead = top[0];
  const save = (hit: Hit) => ({ kind: 'save', item_id: hit.item_id });

  if (webish) {
    if (!last('show_cards')) return call('show_cards', { cards: [save(lead)] });
    const rail = RAIL.test.test(lead.title);
    if (!last('web_search')) return { text: rail ? RAIL.lead : `You saved “${lead.title}”, which covers part of this.`, calls: [{ tool: 'web_search', input: { query: question } }] };
    return { text: rail ? RAIL.beyond : 'The rest is from the two pages below. Check them before you rely on a number.' };
  }

  const kind = (lead.places ?? 0) > 0 ? 'places' : lead.view === 'list' && (lead.actionables ?? 0) > 0 ? 'checklist' : lead.type === 'video' || lead.type === 'reel' ? 'media' : 'saves';
  const area = lead.areas?.[0];
  const related = [
    ...top.slice(1),
    ...hits.filter((hit) => !top.includes(hit) && area !== undefined && (hit.areas ?? []).includes(area) && score(hit) >= Math.ceil(best / 2)),
  ];

  const read = last('get_item');
  if (!read) {
    const ids = kind === 'places' ? top.map((hit) => hit.item_id) : kind === 'saves' ? [lead, ...related.slice(0, 2)].map((hit) => hit.item_id) : [lead.item_id];
    return call('get_item', { ids });
  }

  if (!last('show_cards')) {
    if (kind === 'places') {
      const reels = top.every((hit) => hit.type === 'reel');
      return call('show_cards', { cards: [{ kind: 'places', item_id: lead.item_id }, ...(top.length > 1 ? [{ kind: 'label', text: reels ? 'From these reels' : 'From these saves' }] : []), ...top.slice(0, 2).map(save)] });
    }
    if (kind === 'checklist') return call('show_cards', { cards: [{ kind: 'checklist', item_id: lead.item_id }, save(lead)] });
    if (kind === 'media') {
      const items = (read.items ?? []) as { id: string; marks?: { time: number }[] }[];
      const marks = items.find((item) => item.id === lead.item_id)?.marks ?? [];
      return call('show_cards', { cards: [{ kind: 'media', item_id: lead.item_id, at_seconds: marks[1]?.time ?? marks[0]?.time ?? null }, save(lead), ...related.slice(0, 1).map(save)] });
    }
    return call('show_cards', { cards: [save(lead), ...(related.length > 0 && area ? [{ kind: 'label', text: `Also in ${area}` }] : []), ...related.slice(0, 2).map(save)] });
  }

  const fixed = ANSWERS.find((answer) => answer.test.test(lead.title));
  if (fixed) return { text: fixed.text };
  if (kind === 'places') return { text: `“${lead.title}” names ${lead.places} places. They are in the card below.` };
  if (kind === 'checklist') return { text: `Here is the list from “${lead.title}”. Tick things off here and the save stays in sync.` };
  if (kind === 'media') return { text: `Here is “${lead.title}”.` };
  return { text: `Here is what you saved about that, starting with “${lead.title}”.` };
}

const TOPICS_ASKED: { test: RegExp; emoji: string; label: string; question: string; title: string; summary: string }[] = [
  { test: /tokyo|japan/i, emoji: '🗾', label: 'Japan places', question: 'where should I eat in Tokyo', title: 'Eating in Tokyo', summary: 'Six places from four reels' },
  { test: /grocer|hot pot night|remind me .*buy/i, emoji: '🛒', label: 'Grocery list', question: 'what was on my grocery list?', title: 'Hot pot groceries', summary: 'A list and a Saturday reminder' },
  { test: /agent harness/i, emoji: '🎬', label: 'Agent harness video', question: 'that YouTube video on agent harnesses', title: 'Agent harness notes', summary: 'A talk and the chat about it' },
  { test: /push day|workout/i, emoji: '🏋️', label: 'Push day workout', question: 'show me that push day workout', title: 'Push day routine', summary: 'Five movements from a reel' },
  { test: /interview/i, emoji: '💼', label: 'PM interview guide', question: 'my PM interview guide', title: 'PM interview prep', summary: 'Three sources, one guide' },
];
const TYPE_EMOJI: Record<string, string> = { reel: '🎬', video: '🎬', screenshot: '📸', photo: '📷', document: '📄', chat: '💬', recording: '🎙️', note: '📝', article: '📰' };
const clip = (text: string, length: number) => (text.length <= length ? text : `${text.slice(0, length - 1).trimEnd()}…`);

/** Three starter questions from recent saves: the design's own where its saves are present, then one per recent save. */
export function fakeSuggestions(saves: readonly { title: string; type: string }[]): { emoji: string; label: string; question: string }[] {
  const chips: { emoji: string; label: string; question: string }[] = [];
  for (const topic of TOPICS_ASKED) {
    if (chips.length < 3 && saves.some((entry) => topic.test.test(entry.title))) chips.push({ emoji: topic.emoji, label: topic.label, question: topic.question });
  }
  for (const entry of saves) {
    if (chips.length >= 3) break;
    if (!entry.title || TOPICS_ASKED.some((topic) => topic.test.test(entry.title))) continue;
    const label = clip(entry.title, 24);
    // The same page saved twice is one chip.
    if (chips.some((chip) => chip.label === label)) continue;
    chips.push({ emoji: TYPE_EMOJI[entry.type] ?? '🔖', label, question: entry.title });
  }
  return chips.slice(0, 3);
}

/** A short title and one line for the drawer, from the first question and its answer. */
export function fakeConversationTitle(question: string, answer: string): { title: string; summary: string } {
  const asked = question.replace(/^slowly:\s*/i, '').trim();
  if (/rail pass/i.test(asked)) return { title: 'Rail pass for Tokyo', summary: 'A PDF and two web pages' };
  if (NEAR.test(asked)) return { title: clip(capitalize(asked), 40), summary: 'Saved places by distance' };
  if (/^what can i ask/i.test(asked)) return { title: 'What you can ask', summary: 'How to ask for a save' };
  const topic = TOPICS_ASKED.find((entry) => entry.test.test(asked));
  if (topic) return { title: topic.title, summary: topic.summary };
  const first = answer.split(/(?<=[.!?])\s/)[0] ?? '';
  return { title: clip(capitalize(asked.replace(/[?.!]+$/, '')), 40), summary: clip(first, 60) };
}

// ------------------------------------------------------------------ a reminder said out loud (M18)

const SPOKEN_DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const SPOKEN_CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
const DAY_NAME = `(${SPOKEN_DAYS.join('|')})s?`;
/** The words of a request that say when, taken out of the title. */
const WHEN_WORDS = [
  new RegExp(`\\bevery day except (?:on )?${DAY_NAME}`, 'gi'),
  new RegExp(`\\bevery ${DAY_NAME}(?:\\s+and\\s+${DAY_NAME})*`, 'gi'),
  /\bevery (?:day|week|month|morning|evening|weekday)\b|\b(?:daily|weekly|monthly)\b/gi,
  /\bon the \d{1,2}(?:st|nd|rd|th)?\b/gi,
  new RegExp(`\\b(?:on |this |next )?${DAY_NAME}\\b`, 'gi'),
  /\b(?:today|tonight|tomorrow)\b/gi,
  /\bat \d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?/gi,
];
const FILLER = /^(?:um+|uh+|hmm+|er+|okay|ok|so|nothing|never ?mind)$/i;
/** A remark, not an ask: "the weather is nice today", "I am tired". The real model reads these as no reminder too. */
const REMARK = /^(?:the|it|it's|its|this|that|there|i'm|i am|we're|we are|today is)\b/i;
/** What the stand-in turns a bare noun into: "gym" is a place to go. */
const SPOKEN_TITLES: Record<string, string> = { gym: 'Go to the gym' };

const stripWhen = (clause: string) => WHEN_WORDS.reduce((rest, pattern) => rest.replace(pattern, ' '), clause).replace(/\s+/g, ' ').trim();

function spokenClauses(text: string): string[] {
  const parts = text.split(/\s*(?:[,.;!?](?!\d)|\band\b|\bthen\b)\s*/i).map((part) => part.trim()).filter(Boolean);
  const clauses: string[] = [];
  for (const part of parts) {
    // "every Monday and Thursday": the second day belongs to the clause before it.
    if (clauses.length > 0 && !stripWhen(part)) clauses[clauses.length - 1] += ` and ${part}`;
    else clauses.push(part);
  }
  return clauses;
}

function spokenDraft(clause: string, today: string): { title: string; due_date: string | null; due_time: string | null; repeat: unknown } | null {
  const words = clause.toLowerCase().replace(/^(?:please\s+)?remind me(?:\s+to)?\s+/, '').replace(/^to\s+/, '');
  const bare = stripWhen(words);
  if (!bare || FILLER.test(bare) || (!/^(?:please\s+)?remind me\b/i.test(clause.trim()) && REMARK.test(bare))) return null;
  const title = SPOKEN_TITLES[bare] ?? capitalize(bare);

  let repeat: { every: 'day' | 'week' | 'month'; weekdays: string[] | null } | null = null;
  const except = words.match(new RegExp(`every day except (?:on )?${DAY_NAME}`));
  const everyDays = [...words.matchAll(new RegExp(`every ${DAY_NAME}((?:\\s+and\\s+${DAY_NAME})*)`, 'g'))];
  if (except) repeat = { every: 'week', weekdays: SPOKEN_CODES.filter((_, index) => SPOKEN_DAYS[index] !== except[1]) };
  else if (everyDays.length > 0) {
    const named = SPOKEN_DAYS.filter((name) => new RegExp(`\\b${name}`).test(everyDays.map((match) => match[0]).join(' ')));
    repeat = { every: 'week', weekdays: SPOKEN_CODES.filter((_, index) => named.includes(SPOKEN_DAYS[index])) };
  } else if (/\bevery weekday\b/.test(words)) repeat = { every: 'week', weekdays: ['MO', 'TU', 'WE', 'TH', 'FR'] };
  else if (/\bevery (?:day|morning|evening)\b|\bdaily\b/.test(words)) repeat = { every: 'day', weekdays: null };
  else if (/\bevery week\b|\bweekly\b/.test(words)) repeat = { every: 'week', weekdays: null };
  else if (/\bevery month\b|\bmonthly\b/.test(words)) repeat = { every: 'month', weekdays: null };

  let due_date: string | null = null;
  const monthDay = words.match(/\bon the (\d{1,2})(?:st|nd|rd|th)?\b/);
  const weekday = SPOKEN_DAYS.findIndex((name) => new RegExp(`\\b${name}`).test(words));
  if (/\btomorrow\b/.test(words)) due_date = addDays(today, 1);
  else if (/\btoday\b|\btonight\b/.test(words)) due_date = today;
  else if (monthDay) {
    const [year, month, date] = today.split('-').map(Number);
    const wanted = Number(monthDay[1]);
    const next = date < wanted ? new Date(Date.UTC(year, month - 1, wanted)) : new Date(Date.UTC(year, month, wanted));
    due_date = next.toISOString().slice(0, 10);
  } else if (!repeat && weekday >= 0) due_date = comingWeekday(today, (weekday + 1) % 7);

  let due_time: string | null = null;
  const clock = words.match(/\bat (\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?/);
  if (clock) {
    const hour = Number(clock[1]);
    const half = clock[3]?.replace(/\./g, '');
    // "At 6" with no half of the day: an evening from one to seven, a morning from eight to eleven.
    const hours = half === 'am' ? hour % 12 : half === 'pm' ? (hour % 12) + 12 : hour >= 1 && hour <= 7 ? hour + 12 : hour;
    due_time = `${String(hours).padStart(2, '0')}:${clock[2] ?? '00'}`;
  } else if (/\btonight\b/.test(words)) due_time = '20:00';
  return { title: title.slice(0, 60), due_date, due_time, repeat };
}

/** Every reminder in a few spoken words, as the model answers `spokenRemindersPrompt`. */
export function fakeSpokenRemindersRaw(input: { text: string; today: string }): unknown {
  return { reminders: spokenClauses(input.text).flatMap((clause) => spokenDraft(clause, input.today) ?? []) };
}
