import { describe, expect, it } from 'vitest';

import { areaNameKey, findSimilarArea, isNearDuplicateAreaName } from '../src/areas';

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
