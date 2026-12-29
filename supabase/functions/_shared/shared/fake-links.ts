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

/** The design's push-day reel: five movements in two blocks, sixty seconds of rest between sets. */
export const FAKE_PUSH_DAY = {
  title: 'A 25-minute push day with two dumbbells',
  dek: 'Five movements, with sets, reps and cues.',
  author: 'pushday.notes',
  duration: 41,
  caption: 'Push day with two dumbbells. Five movements, sixty seconds of rest, about 25 minutes. Save it for your next session.',
  minutes: 25,
  rest: 60,
  intro: 'The reel shows each movement for about four seconds. Here it is as a routine you can follow without scrubbing back. Rest sixty seconds between sets; the whole thing runs about twenty-five minutes.',
  quote: ['If the last two reps look like the first two, go heavier next week.', 'Voiceover at 0:38'] as [string, string],
  sections: [
    ['Press', [0, 1]],
    ['Shoulders and triceps', [2, 3, 4]],
  ] as [string, number[]][],
  /** [when it is shown, the movement, sets, reps, the cue] */
  moves: [
    ['0:05', 'Incline dumbbell press', 4, '8', 'Elbows at 45 degrees. Pause for a second at the bottom.'],
    ['0:12', 'Seated overhead press', 3, '10', 'Ribs down. Stop just short of lockout.'],
    ['0:19', 'Lateral raise', 3, '15', 'Lead with the elbows, pinkies slightly up.'],
    ['0:26', 'Push-up', 3, 'max', 'Leave two reps in the tank on the first set.'],
    ['0:33', 'Overhead triceps extension', 3, '12', 'Keep the elbows pointed at the ceiling.'],
  ] as [string, string, number, string, string][],
  lines: lines([
    ['0:01', 'Push day with two dumbbells. Five movements, about twenty-five minutes.'],
    ['0:05', 'Incline dumbbell press, four sets of eight. Elbows at 45 degrees and pause for a second at the bottom.'],
    ['0:12', 'Seated overhead press, three sets of ten. Ribs down, and stop just short of lockout.'],
    ['0:19', 'Lateral raise, three sets of fifteen. Lead with the elbows, pinkies slightly up.'],
    ['0:26', 'Push-ups, three sets to the max. Leave two reps in the tank on the first set.'],
    ['0:33', 'Overhead triceps extension, three sets of twelve. Keep the elbows pointed at the ceiling.'],
    ['0:38', 'Rest sixty seconds between sets. If the last two reps look like the first two, go heavier next week.'],
  ]),
};

/** The design's salmon reel: eight ingredients, six steps, three of them on a timer. */
export const FAKE_SALMON = {
  title: 'Miso butter salmon',
  dek: 'One pan, eight ingredients, about twenty-five minutes.',
  author: 'weeknight.pan',
  duration: 52,
  caption: 'Miso butter salmon. Serves 2, about 25 minutes. 2 salmon fillets (skin on), 2 tbsp white miso, 2 tbsp soft unsalted butter, 1 tbsp mirin, 1 tsp soy sauce, 2 scallions, sesame seeds, short-grain rice.',
  minutes: 25,
  serves: 'Serves 2',
  ingredients: ['2 salmon fillets, skin on', '2 tbsp white miso', '2 tbsp unsalted butter, soft', '1 tbsp mirin', '1 tsp soy sauce', '2 scallions, sliced', 'Sesame seeds', 'Cooked short-grain rice'],
  shopping: ['2 salmon fillets, skin on', 'White miso', 'Unsalted butter', 'Mirin', 'Soy sauce', 'Scallions', 'Sesame seeds', 'Short-grain rice'],
  blocks: [
    ['p', 'The reel is fifty-two seconds and never shows a measurement. These are the quantities from the caption, and the six steps in the order the cook does them.'],
    ['h', 'What makes it work'],
    ['p', 'The glaze goes on after the flip, not before. Miso burns fast, so it only ever sees low heat.'],
  ] as [string, string][],
  quote: ['Dry skin, hot pan, and then leave it alone.', 'Voiceover at 0:18'] as [string, string],
  sections: [
    ['Prep', [0, 1]],
    ['Cook', [2, 3, 4]],
    ['Finish', [5]],
  ] as [string, number[]][],
  /** [when it is shown, the step, how to do it, the seconds it takes when it is timed] */
  steps: [
    ['0:06', 'Mix the glaze', 'Stir the miso, butter, mirin and soy sauce until smooth.', 0],
    ['0:12', 'Dry and salt', 'Pat the fillets dry with a paper towel. Salt the skin side.', 0],
    ['0:18', 'Sear, skin down', 'Medium-high heat. Press each fillet flat for ten seconds, then leave it alone.', 240],
    ['0:31', 'Flip and glaze', 'Turn the heat to low. Spoon the miso butter over the top and baste.', 120],
    ['0:44', 'Rest', 'Off the heat, so the glaze sets and the middle finishes cooking.', 180],
    ['0:48', 'Serve', 'Over rice, with scallions and sesame seeds.', 0],
  ] as [string, string, string, number][],
  lines: lines([
    ['0:02', 'Miso butter salmon, one pan, about twenty-five minutes.'],
    ['0:06', 'Mix the glaze: miso, soft butter, mirin and soy sauce, stirred until smooth.'],
    ['0:12', 'Pat the fillets dry and salt the skin side.'],
    ['0:18', 'Dry skin, hot pan, and then leave it alone. Skin down for four minutes.'],
    ['0:31', 'Flip, turn the heat to low and spoon the miso butter over the top for two minutes.'],
    ['0:44', 'Off the heat. Let it rest three minutes so the glaze sets.'],
    ['0:48', 'Serve it over rice with scallions and sesame seeds.'],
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
  // A reel is told apart by its address, as the design's own examples are.
  if (link.platform === 'instagram') return video(/pushday/i.test(link.url) ? FAKE_PUSH_DAY : /salmon/i.test(link.url) ? FAKE_SALMON : FAKE_TOKYO);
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

/** The pair for one link: the two reels the stand-in knows by address go where the design files them. */
export function fakeLinkAreas(url: string, platform: string): [{ name: string; emoji: string }, { name: string; emoji: string }] | undefined {
  if (platform === 'instagram' && /pushday/i.test(url)) return [{ name: 'Sports', emoji: '🏀' }, { name: 'Fun', emoji: '🎈' }];
  if (platform === 'instagram' && /salmon/i.test(url)) return [{ name: 'Fun', emoji: '🎈' }, { name: 'Travel', emoji: '✈️' }];
  return FAKE_LINK_AREAS[platform];
}
