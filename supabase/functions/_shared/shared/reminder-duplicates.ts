// GENERATED from packages/shared/src/reminder-duplicates.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// Whether a suggested reminder repeats one the person already has (M18). The model is told what
// they have and asked not to suggest it again; this is the check on the server that it did not.
// Case, punctuation and accents do not count, nor small words ("the", "a", "remind me to"). Thai,
// Chinese and Japanese are written without spaces between words, so they are compared by pairs of
// letters instead. Pure, so it is tested without a model.

/** How many of the person's reminders a prompt is shown, most recent first. */
export const MAX_KNOWN_REMINDERS = 30;

const STOP = new Set([
  'a', 'an', 'the', 'to', 'for', 'of', 'at', 'on', 'in', 'and', 'or', 'with', 'my', 'your', 'our', 'me', 'i', 'it', 'is', 'be',
  'this', 'that', 'some', 'up', 'about', 'by', 'from', 'before', 'after',
  'remind', 'reminder', 'please', 'dont', 'forget', 'go', 'do',
  'every', 'each', 'day', 'daily', 'week', 'weekly', 'month', 'monthly', 'except', 'recurring', 'again',
  'today', 'tonight', 'tomorrow', 'next', 'am', 'pm',
]);

/** One word for the same act, so "reserve a table" and "book a table" meet. */
const SAME: Record<string, string> = {
  reserve: 'book', reservation: 'book', purchase: 'buy', order: 'buy', pick: 'buy', get: 'buy', phone: 'call', ring: 'call', text: 'message',
  workout: 'gym', exercise: 'gym', train: 'gym', training: 'gym', groceries: 'grocery', mum: 'mom', mother: 'mom',
};

/** Scripts written without spaces between words: Thai, Lao, Myanmar, Khmer, Japanese, Chinese. */
const UNSPACED = /[\u0E00-\u0EFF\u1000-\u109F\u1780-\u17FF\u3040-\u30FF\u3400-\u9FFF]/;

/** Lower case, no accents or punctuation, one space between words. Thai vowel and tone marks are kept. */
export function reminderKey(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’‘`]/g, '')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim();
}

function words(key: string): Set<string> {
  const out = new Set<string>();
  for (let word of key.split(' ')) {
    word = SAME[word] ?? word;
    if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) word = word.slice(0, -1);
    word = SAME[word] ?? word;
    if (word.length > 1 && !STOP.has(word)) out.add(word);
  }
  return out;
}

function bigrams(key: string): Map<string, number> {
  const letters = [...key.replace(/ /g, '')];
  const out = new Map<string, number>();
  for (let index = 0; index < letters.length - 1; index += 1) {
    const pair = letters[index] + letters[index + 1];
    out.set(pair, (out.get(pair) ?? 0) + 1);
  }
  return out;
}

/** How alike two strings are by their pairs of letters, from 0 to 1 (the Dice coefficient). */
function pairsAlike(a: string, b: string): number {
  const one = bigrams(a);
  const two = bigrams(b);
  let total = 0;
  let shared = 0;
  for (const count of one.values()) total += count;
  for (const [pair, count] of two) {
    total += count;
    shared += Math.min(count, one.get(pair) ?? 0);
  }
  return total === 0 ? 0 : (2 * shared) / total;
}

function sameReminder(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  if (UNSPACED.test(a) || UNSPACED.test(b)) return pairsAlike(a, b) >= 0.7;
  if (pairsAlike(a, b) >= 0.9) return true;
  const one = words(a);
  const two = words(b);
  if (one.size === 0 || two.size === 0) return false;
  let shared = 0;
  for (const word of one) if (two.has(word)) shared += 1;
  const union = one.size + two.size - shared;
  const jaccard = shared / union;
  const smaller = Math.min(one.size, two.size);
  // Most of the words in common; or one says all of the other and a little more.
  if (jaccard >= 0.6) return true;
  if (smaller === 1) return jaccard >= 0.5;
  return shared / smaller >= 0.8 && jaccard >= 0.4;
}

/** True when `title` says the same as, or nearly the same as, one of `existing`. */
export function isDuplicateReminder(title: string, existing: readonly string[]): boolean {
  const key = reminderKey(title);
  return existing.some((other) => sameReminder(key, reminderKey(other)));
}
