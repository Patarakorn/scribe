// GENERATED from packages/shared/src/fake-links.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// A stand-in for reading links, for local runs and screen tests: one fixed answer per kind of
// link, in the shape the real readers (Supadata, the page reader) answer in. Never used on a
// hosted project. The words follow the design's own examples.
import { clockSeconds, parseLink, type ResolvedLink, type Segment } from './links.ts';

const lines = (pairs: [string, string][]): Segment[] => pairs.map(([at, text]) => ({ t: clockSeconds(at) ?? 0, text }));

export const FAKE_HARNESS = {
  title: 'What an agent harness actually does',
  author: 'Agent Lab',
  duration: 848,
  summary: [
    'The talk argues that most of an agent’s behavior comes from the loop around the model, not the model itself.',
    'It walks through four parts of that loop: tools, permissions, context management and evals.',
    'It closes on the claim that you cannot tune a harness by feel, only against a fixed set of tasks.',
  ],
  points: ['The harness decides what the model sees, calls and remembers.', 'Permissions are described in the prompt and enforced in code.', 'Run the same eval tasks on every change.'],
  chapters: [
    ['0:42', 'The loop', 'Propose, run, read the result, repeat.'],
    ['2:14', 'Tools and permissions', 'Which calls run freely and which wait for a person.'],
    ['5:30', 'Context management', 'Summarize or file away old steps.'],
    ['9:05', 'Evals', 'A fixed task set, run on every change.'],
    ['12:20', 'Questions', 'Three from the audience.'],
  ] as [string, string, string][],
  notes: [
    ['0:42', 'The loop', 'The model proposes an action, the harness runs it, the result goes back in. Everything else is a variation on this.'],
    ['2:14', 'Tools and permissions', 'Tools are described to the model as text. The harness decides which calls run without asking and which wait for a person.'],
    ['5:30', 'Context management', 'Long tasks overflow the window. The harness summarizes, drops or files away older steps so the model keeps the thread.'],
    ['9:05', 'Evals', 'You cannot tune a harness by feel. Keep a fixed set of tasks and run them again on every change.'],
  ] as [string, string, string][],
  lines: lines([
    ['0:00', 'Thanks for coming. I want to talk about the part of an agent that nobody demos.'],
    ['0:18', 'When people say the agent did something clever, they usually mean the model. I think that’s about a third of the story.'],
    ['0:42', 'Here is the loop. The model proposes an action. The harness runs it. The result goes back in. That’s it.'],
    ['1:10', 'Everything else you have heard of, memory, planning, sub-agents, is a variation on that loop.'],
    ['2:14', 'So, tools. A tool is described to the model as text. A name, what it does, what it takes.'],
    ['2:40', 'The harness decides which calls run without asking and which wait for a person. That list is your permission model.'],
    ['3:02', 'The model is the engine. The harness is the rest of the car.'],
    ['3:30', 'If you only tell the model the rules, you have a suggestion. If the harness enforces them, you have a rule.'],
    ['5:30', 'Context management. Long tasks overflow the window, so something has to go.'],
    ['6:05', 'A good harness summarizes older steps, drops tool output it no longer needs and files the rest where the model can look it up.'],
    ['9:05', 'Evals. You cannot tune any of this by feel.'],
    ['9:40', 'Keep a fixed set of tasks. Twenty is enough to start. Run them again on every change to the harness.'],
    ['11:15', 'A change that fixes one task will quietly break three others. You only see it if you run all of them.'],
    ['12:20', 'Let’s take a few questions.'],
  ]),
};

export const FAKE_TOKYO = {
  title: 'Six counters worth the wait in Tokyo',
  dek: 'One reel, six stops, and a route that stays on two train lines.',
  author: 'tokyo.eats',
  duration: 34,
  caption: 'Six counters worth the wait in Tokyo. Go before 11:30 or after two. Save this for your trip.',
  places: [
    ['0:08', 'Sushi Nami', 'Yurakucho, under the tracks', 'It is cash only, and the line is shortest before 11:30.'],
    ['0:14', 'Tsukemen Roku', 'Shinjuku, west exit', 'Thick noodles. Ask for the hot stone at the end.'],
    ['0:19', 'Yakitori Sumi', 'Ebisu', 'Open until two. The tsukune sells out by ten.'],
    ['0:23', 'Curry Hatch', 'Shimokitazawa', 'Six stools. Order the half-and-half plate.'],
    ['0:27', 'Kissa Lune', 'Jimbocho', 'Thick toast, siphon coffee, no laptops.'],
    ['0:31', 'Onigiri Tomo', 'Asakusa', 'Made to order. Salmon and salted plum.'],
  ] as [string, string, string, string][],
  lines: lines([
    ['0:02', 'Six counters in Tokyo that are worth the wait.'],
    ['0:08', 'Sushi Nami in Yurakucho, under the tracks. Standing only, cash only. Get the three-piece tuna set.'],
    ['0:14', 'Tsukemen Roku at the Shinjuku west exit. Ask for the hot stone at the end.'],
    ['0:19', 'Yakitori Sumi in Ebisu, open until two in the morning.'],
    ['0:21', 'Go before 11:30 or after two. In between, everyone has the same idea.'],
    ['0:23', 'Curry Hatch in Shimokitazawa. Six stools, half-and-half plate.'],
    ['0:27', 'Kissa Lune in Jimbocho for thick toast and siphon coffee.'],
    ['0:31', 'And Onigiri Tomo in Asakusa, made to order.'],
  ]),
};

export const FAKE_MOBILITY = {
  title: 'Three hip openers before you lift',
  dek: 'About a minute each, in the order the video does them.',
  author: '@mobility.min',
  duration: 58,
  caption: 'Three hip openers to do before you lift. About a minute each.',
  moves: [
    ['0:04', '90/90 switches', 'Sit tall and rotate from one side to the other without using your hands.'],
    ['0:22', 'Couch stretch', 'Back knee against the wall, squeeze the glute on that side. Thirty seconds a side.'],
    ['0:41', 'Deep squat hold', 'Heels down, elbows push the knees out. Breathe out slowly at the bottom.'],
  ] as [string, string, string][],
  lines: lines([
    ['0:00', 'Three hip openers to do before you lift.'],
    ['0:04', 'First, 90/90 switches. Sit tall and rotate from one side to the other. Try not to use your hands.'],
    ['0:22', 'Second, the couch stretch. Back knee against the wall and squeeze the glute on that side.'],
    ['0:41', 'Last, a deep squat hold. Heels down, elbows push the knees out, long breath out.'],
    ['0:54', 'About a minute each. That’s it.'],
  ]),
};

export const FAKE_PAGE = {
  title: 'Spaced repetition, explained',
  dek: 'Why reviewing just before you forget beats rereading.',
  author: 'Learning Lab',
  description: 'A short guide to spacing your reviews.',
  paragraphs: [
    'Most students study by rereading. It feels productive because the page looks familiar, but familiar is not the same as remembered. Spaced repetition replaces rereading with short reviews that are timed to land just before you would forget.',
    'The idea goes back to the forgetting curve: memory for something new drops quickly at first and then levels off. Each review at the right moment flattens the curve, so the next review can wait longer. A fact reviewed after one day, then three, then a week, then a month, is kept with far less total time than the same fact read ten times in one night.',
    'In practice, start with questions rather than notes. Turn each idea from a lecture into a question you could get wrong, and answer it from memory before you check. If you get it right, push the next review further out. If you miss it, bring it back tomorrow.',
    'Two habits make the method work. Keep cards small, one idea each, so a miss tells you exactly what to fix. And review every day for a few minutes instead of saving it for the week before an exam, when the spacing no longer has room to help.',
  ],
};

export const FAKE_SHARED_CHAT =
  'You: Should tool permissions for an agent live in the system prompt or in the harness code?\n\nChatGPT: Both, and they do different jobs. Describe the rules in the prompt so the model can plan around them, and enforce them in the harness so a mistaken plan still cannot act.\n\nYou: What is a sensible default?\n\nChatGPT: Three tiers: read freely, log writes, and ask before anything leaves the machine.';

const video = (fixture: { title: string; author: string; duration: number; lines: Segment[]; caption?: string }): ResolvedLink => ({
  title: fixture.title,
  author: fixture.author,
  description: fixture.caption ?? null,
  duration_seconds: fixture.duration,
  thumbnail_url: null,
  segments: fixture.lines,
  text: null,
  basis: 'transcript',
  credits: 1,
});

/** What the stand-in reads from a link. Throws, like the real reader, when the page cannot be read. */
export function fakeLink(url: string): ResolvedLink {
  const link = parseLink(url);
  if (!link || /unreadable/i.test(link.url)) throw new Error('Couldn’t read this link.');
  if (link.platform === 'youtube') return video(FAKE_HARNESS);
  if (link.platform === 'instagram') return video(FAKE_TOKYO);
  if (link.platform === 'tiktok') return video(FAKE_MOBILITY);
  if (link.type === 'chat') return { title: null, author: null, description: null, duration_seconds: null, thumbnail_url: null, segments: null, text: FAKE_SHARED_CHAT, basis: 'page', credits: 1 };
  return { title: FAKE_PAGE.title, author: FAKE_PAGE.author, description: FAKE_PAGE.description, duration_seconds: null, thumbnail_url: null, segments: null, text: FAKE_PAGE.paragraphs.join('\n\n'), basis: 'page', credits: 0 };
}

/** The title a link shows before it is read (what YouTube's or TikTok's own preview service would say). */
export function fakeLinkTitle(url: string): string | null {
  const link = parseLink(url);
  if (!link) return null;
  return link.platform === 'youtube' ? FAKE_HARNESS.title : link.platform === 'tiktok' ? FAKE_MOBILITY.title : null;
}

/** Where the stand-in files each kind of link: the Area it picks, then a second one to offer. */
export const FAKE_LINK_AREAS: Record<string, [{ name: string; emoji: string }, { name: string; emoji: string }]> = {
  instagram: [{ name: 'Travel', emoji: '✈️' }, { name: 'Fun', emoji: '🎈' }],
  tiktok: [{ name: 'Sports', emoji: '🏀' }, { name: 'Fun', emoji: '🎈' }],
  youtube: [{ name: 'Building', emoji: '🛠️' }, { name: 'School', emoji: '🎓' }],
  web: [{ name: 'School', emoji: '🎓' }, { name: 'Career', emoji: '💼' }],
};
