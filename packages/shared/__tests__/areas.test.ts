import { describe, expect, it } from 'vitest';

import { areaNameKey, findSimilarArea, isNearDuplicateAreaName, isSingleEmoji } from '../src/areas';

describe('Area names', () => {
  it('normalises case, spacing, punctuation, accents and emoji', () => {
    expect(areaNameKey('  Hosting! 🍲 ')).toBe('hosting');
    expect(areaNameKey('Café  Notes')).toBe('cafe note');
    expect(areaNameKey('side-projects')).toBe('side project');
  });

  it('treats plural, case and accent variants as the same name', () => {
    expect(isNearDuplicateAreaName('Recipes', 'recipe')).toBe(true);
    expect(isNearDuplicateAreaName('Café', 'Cafe')).toBe(true);
    expect(isNearDuplicateAreaName('Side projects', 'side-project')).toBe(true);
    expect(isNearDuplicateAreaName('School', 'Schools')).toBe(true);
    expect(isNearDuplicateAreaName('Hobbies', 'Hobby')).toBe(true);
  });

  it('treats a one-letter slip in a longer name as the same name', () => {
    expect(isNearDuplicateAreaName('Hostng', 'Hosting')).toBe(true);
    expect(isNearDuplicateAreaName('Travle', 'Travel')).toBe(true);
  });

  it('keeps different names apart', () => {
    expect(isNearDuplicateAreaName('Fun', 'Fund')).toBe(false);
    expect(isNearDuplicateAreaName('Travel', 'Career')).toBe(false);
    expect(isNearDuplicateAreaName('Hosting', 'Housing')).toBe(false);
    expect(isNearDuplicateAreaName('Work', 'Workouts')).toBe(false);
  });

  it('an empty name never matches', () => {
    expect(isNearDuplicateAreaName('🍲', '🎈')).toBe(false);
  });

  it('finds the existing Area a new name would duplicate', () => {
    const areas = [
      { id: 'a', name: 'Fun' },
      { id: 'b', name: 'Recipes' },
    ];
    expect(findSimilarArea('recipe', areas)?.id).toBe('b');
    expect(findSimilarArea('Hosting', areas)).toBeUndefined();
  });
});

describe('Area emoji', () => {
  it('accepts any one emoji, however it is built', () => {
    expect(isSingleEmoji('\u{1F4C1}')).toBe(true); // folder
    expect(isSingleEmoji('\u2B50')).toBe(true); // star, one unit
    expect(isSingleEmoji('\u2764\uFE0F')).toBe(true); // heart with its emoji selector
    expect(isSingleEmoji('\u{1F44D}\u{1F3FD}')).toBe(true); // thumbs up with a skin tone
    expect(isSingleEmoji('\u{1F1F9}\u{1F1ED}')).toBe(true); // flag of Thailand
    expect(isSingleEmoji('\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}')).toBe(true); // family, joined
    expect(isSingleEmoji('1\uFE0F\u20E3')).toBe(true); // keycap one
    expect(isSingleEmoji('\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}')).toBe(true); // flag of England
    expect(isSingleEmoji('\u{1F9D1}\u{1F3FB}\u200D\u2764\uFE0F\u200D\u{1F48B}\u200D\u{1F9D1}\u{1F3FD}')).toBe(true); // kiss, two skin tones
  });

  it('refuses text, nothing, and more than one emoji', () => {
    expect(isSingleEmoji('')).toBe(false);
    expect(isSingleEmoji(' ')).toBe(false);
    expect(isSingleEmoji('a')).toBe(false);
    expect(isSingleEmoji('7')).toBe(false);
    expect(isSingleEmoji('\u3042')).toBe(false); // hiragana a
    expect(isSingleEmoji('\u{1F600}\u{1F600}')).toBe(false);
    expect(isSingleEmoji('\u{1F600}a')).toBe(false);
    expect(isSingleEmoji('\u{1F1F9}')).toBe(false); // half a flag
  });
});
