// GENERATED from packages/shared/src/areas.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// Area names. Scribe never creates an Area whose name duplicates or nearly duplicates an
// existing one (PRD 6.13), so both the capture function and the pipeline ask here first.

const singular = (word: string) => {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
};

/** The comparison form of a name: no case, accents, punctuation, emoji or plural endings. */
export function areaNameKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map(singular)
    .join(' ');
}

/** Edit distance where swapping two neighbouring letters counts as one slip. Stops caring past 2. */
function slips(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const rows: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length];
}

/** Short names differ by one letter all the time (Fun, Fund), so a slip only counts in longer ones. */
const SLIP_MIN_LENGTH = 5;

export function isNearDuplicateAreaName(a: string, b: string): boolean {
  const x = areaNameKey(a);
  const y = areaNameKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  return Math.min(x.length, y.length) >= SLIP_MIN_LENGTH && slips(x, y) <= 1;
}

export function findSimilarArea<T extends { name: string }>(name: string, areas: readonly T[]): T | undefined {
  return areas.find((area) => isNearDuplicateAreaName(area.name, name));
}

// Words that say how something was saved, not what it is about. An Area Scribe proposes is never
// named after them (M13): on the first day of real use it made "App Screenshots", "Voice Notes"
// and "Recordings", and each was deleted. Compared in the form `areaNameKey` gives (no plurals).
//
// Only a name that is a medium and nothing more is refused. "Family Photos", "Field Recordings",
// "Carbon Capture", "Golf Links" and "Fishing Reels" end in the same words and are subjects: the
// word before says what the saves are about. So a medium word counts only when every other word
// in the name is one that adds no subject ("app", "phone", "voice", "screen", "my", "saved").
const MEDIUM_WORDS = new Set([
  'screenshot', 'photo', 'picture', 'image', 'pic', 'recording', 'pdf', 'upload', 'scan', 'capture', 'clip', 'memo', 'link', 'reel', 'attachment',
  'video', 'document', 'doc', 'file', 'audio', 'transcript', 'bookmark', 'import',
]);
const MEDIUM_QUALIFIERS = new Set(['app', 'phone', 'iphone', 'voice', 'screen', 'my', 'saved', 'quick', 'audio', 'typed', 'ai', 'web', 'camera', 'random', 'misc', 'other', 'new', 'all', 'the']);
// "Notes" and "Chats" are a medium alone, and with a word that only says how they were made
// ("Voice Notes"). With "app" before them they are what the saves are about: "App Notes" is the
// Area Perce wanted where Scribe made "App Screenshots".
const LOOSE_MEDIUM_WORDS = new Set(['note', 'chat', 'conversation', 'article', 'save', 'media']);
const LOOSE_QUALIFIERS = new Set(['voice', 'audio', 'typed', 'my', 'quick', 'ai', 'saved', 'phone', 'iphone', 'screen', 'random', 'misc', 'other', 'new', 'all', 'the']);
const MEDIUM_NAMES = new Set(['voice', 'camera roll', 'web page', 'webpage', 'misc']);

const onlyMedium = (words: readonly string[], medium: ReadonlySet<string>, qualifiers: ReadonlySet<string>) =>
  words.some((word) => medium.has(word)) && words.every((word) => medium.has(word) || qualifiers.has(word));

/**
 * True for a name that says the medium ("App Screenshots", "Voice Notes", "Recordings") where an
 * Area's name should say what its saves are about ("App Notes", "Family Photos"). Only ever asked
 * of a name Scribe proposes that the person does not already use: a person may call their own
 * Area anything (see `normalizeNewArea`).
 */
export function isMediumAreaName(name: string): boolean {
  const key = areaNameKey(name);
  if (!key) return false;
  if (MEDIUM_NAMES.has(key)) return true;
  const words = key.split(' ');
  return onlyMedium(words, MEDIUM_WORDS, MEDIUM_QUALIFIERS) || onlyMedium(words, LOOSE_MEDIUM_WORDS, LOOSE_QUALIFIERS);
}

/** The emoji choices of the New Area sheet, in the order the design shows them. */
export const AREA_EMOJI = ['📁', '🍳', '🍲', '📚', '🎧', '🌿', '💡', '🎬', '🧳', '🏡', '💰', '🎨', '🧪', '⭐'] as const;
export const AREA_NAME_MAX = 60;

// One emoji as it is typed: a flag, a keycap, or a picture with its selector, skin tone and tag
// letters, joined to more pictures by zero-width joiners. Written with plain ranges, because not
// every JavaScript engine the app and the functions run on knows the Unicode emoji properties.
const PICTURE = String.raw`[\u00A9\u00AE\u203C\u2049\u2122\u2139\u2194-\u21AA\u231A-\u23FF\u24C2\u25AA-\u27BF\u2934\u2935\u2B05-\u2B55\u3030\u303D\u3297\u3299\u{1F000}-\u{1F1E5}\u{1F200}-\u{1FAFF}]`;
const PART = String.raw`${PICTURE}[\uFE0F\u{1F3FB}-\u{1F3FF}]*(?:[\u{E0020}-\u{E007E}]+\u{E007F})?`;
const ONE_EMOJI = new RegExp(String.raw`^(?:[\u{1F1E6}-\u{1F1FF}]{2}|[0-9#*]\uFE0F?\u20E3|${PART}(?:\u200D${PART})*)$`, 'u');
/** The longest joined emoji is 15 UTF-16 units; the triage schema allows 16. */
export const AREA_EMOJI_MAX = 16;

/** Whether the text is exactly one emoji, so an Area's emoji can come from the whole keyboard and still be one picture. */
export function isSingleEmoji(text: string): boolean {
  return text.length <= AREA_EMOJI_MAX && ONE_EMOJI.test(text);
}
