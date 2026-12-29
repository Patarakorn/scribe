// Facts and goals (PRD 11): what Scribe may offer to remember, and what it must never offer.
import { describe, expect, it } from 'vitest';

import { addedAreas, DEFAULT_FACT_EMOJI, DEFAULT_GOAL_EMOJI, factOfferText, isSensitive, normalizeEmoji, normalizeFactOffer, normalizeGoalKey, normalizeGoalMatch, repeatsCorrection } from '../src/memory';

describe('isSensitive', () => {
  it('catches health, money and the other things Scribe never infers', () => {
    for (const text of [
      'Has diabetes and avoids sugar',
      'Is on antidepressants',
      'Earns $85,000 a year',
      'Has credit card debt',
      'Is pregnant',
      'Goes to therapy on Tuesdays',
      'Votes Democrat',
      'Is Catholic',
      'Is gay',
      'Has a visa interview for immigration',
    ]) {
      expect(isSensitive(text), text).toBe(true);
    }
  });

  it('lets ordinary preferences through', () => {
    for (const text of ['Wants places grouped by neighborhood', 'Hosting lists go under Fun', 'Interviewing for product roles', 'Lifts in the evening, push/pull/legs', 'Planning a trip to Japan in January']) {
      expect(isSensitive(text), text).toBe(false);
    }
  });
});

describe('normalizeFactOffer', () => {
  const known = ['Wants places grouped by neighborhood'];

  it('keeps one short fact and its emoji', () => {
    expect(normalizeFactOffer({ fact: ' Hosting lists go under Fun. ', emoji: '🍲' }, known)).toEqual({ text: 'Hosting lists go under Fun', emoji: '🍲' });
  });

  it('gives the plain emoji when the model gave none', () => {
    expect(normalizeFactOffer({ fact: 'Prefers lists for recipes', emoji: '' }, known)?.emoji).toBe(DEFAULT_FACT_EMOJI);
  });

  it('offers nothing sensitive, nothing already known, nothing too long and nothing empty', () => {
    expect(normalizeFactOffer({ fact: 'Has diabetes', emoji: '💉' }, known)).toBeNull();
    expect(normalizeFactOffer({ fact: 'wants places grouped by neighborhood!', emoji: '📍' }, known)).toBeNull();
    expect(normalizeFactOffer({ fact: 'x'.repeat(161), emoji: '📍' }, known)).toBeNull();
    expect(normalizeFactOffer({ fact: null, emoji: null }, known)).toBeNull();
    expect(normalizeFactOffer('Wants lists', known)).toBeNull();
  });

  it('reads as a question on the toast', () => {
    expect(factOfferText({ text: 'Hosting lists go under Fun', emoji: '🍲' })).toBe('Remember this? 🍲 Hosting lists go under Fun');
  });
});

describe('normalizeEmoji', () => {
  it('keeps one emoji and falls back when the answer is not one', () => {
    expect(normalizeEmoji({ emoji: '🗾' }, DEFAULT_FACT_EMOJI)).toBe('🗾');
    expect(normalizeEmoji({ emoji: ' 🍜 ' }, DEFAULT_GOAL_EMOJI)).toBe('🍜');
    expect(normalizeEmoji({ emoji: 'travel' }, DEFAULT_GOAL_EMOJI)).toBe(DEFAULT_GOAL_EMOJI);
    expect(normalizeEmoji({ emoji: '' }, DEFAULT_FACT_EMOJI)).toBe(DEFAULT_FACT_EMOJI);
    expect(normalizeEmoji(null, DEFAULT_FACT_EMOJI)).toBe(DEFAULT_FACT_EMOJI);
  });
});

describe('matching a goal', () => {
  const saves = [{ id: 'i1' }, { id: 'i2' }, { id: 'i3' }];
  const reminders = [{ id: 'r1' }, { id: 'r2' }];

  it('maps the keys the model was shown back to saves and reminders', () => {
    expect(normalizeGoalMatch({ saves: ['s1', 's3', 's3', 's8'], reminders: ['r2', 'x'] }, saves, reminders)).toEqual({ item_ids: ['i1', 'i3'], reminder_ids: ['r2'] });
  });

  it('matches nothing when the answer is not usable', () => {
    expect(normalizeGoalMatch(null, saves, reminders)).toEqual({ item_ids: [], reminder_ids: [] });
    expect(normalizeGoalMatch({ saves: 's1' }, saves, reminders)).toEqual({ item_ids: [], reminder_ids: [] });
  });

  it('reads one goal key for a reminder', () => {
    const goals = [{ id: 'g-a' }, { id: 'g-b' }];
    expect(normalizeGoalKey({ goal: 'g2' }, goals)).toBe('g-b');
    expect(normalizeGoalKey({ goal: 'g9' }, goals)).toBeNull();
    expect(normalizeGoalKey({ goal: null }, goals)).toBeNull();
    expect(normalizeGoalKey('g1', goals)).toBeNull();
  });
});

describe('repeatsCorrection', () => {
  const moved = (to: string[]) => ({ kind: 'area', before: { areas: ['Fun'] }, after: { areas: to } });
  const shown = (view: string) => ({ kind: 'view', before: { view: 'article' }, after: { view } });

  it('is true once the same move has been made twice', () => {
    expect(repeatsCorrection({ kind: 'area', after: ['Hosting'] }, [moved(['Hosting'])])).toBe(false);
    expect(repeatsCorrection({ kind: 'area', after: ['Hosting'] }, [moved(['Hosting']), moved(['Travel']), moved(['Hosting'])])).toBe(true);
  });

  it('counts only the Area a save was added to, not one it was in already', () => {
    const added = { kind: 'area' as const, before: { areas: ['Building'] }, after: { areas: ['Building', 'School'] } };
    expect(addedAreas(added.before, added.after)).toEqual(['School']);
    expect(addedAreas({ areas: [] }, { areas: ['Fun'] })).toEqual(['Fun']);
    expect(addedAreas({ areas: ['Fun', 'Travel'] }, { areas: ['fun'] })).toEqual([]);
    // Two saves that were in Building all along, each added to a different Area: Building is not a pattern.
    const elsewhere = { kind: 'area' as const, before: { areas: ['Building'] }, after: { areas: ['Building', 'Career'] } };
    expect(repeatsCorrection(added, [added, elsewhere])).toBe(false);
    expect(repeatsCorrection(added, [added, added])).toBe(true);
    // Taking a save out of an Area says nothing about where saves go.
    const removed = { kind: 'area' as const, before: { areas: ['Fun', 'Travel'] }, after: { areas: ['Fun'] } };
    expect(repeatsCorrection(removed, [removed, removed])).toBe(false);
  });

  it('is true once the same view has been chosen twice', () => {
    expect(repeatsCorrection({ kind: 'view', after: 'list' }, [shown('list'), shown('map')])).toBe(false);
    expect(repeatsCorrection({ kind: 'view', after: 'list' }, [shown('list'), shown('list')])).toBe(true);
  });

  it('never holds an answer back: the person said what was off', () => {
    expect(repeatsCorrection({ kind: 'answer', after: null }, [])).toBe(true);
  });
});
