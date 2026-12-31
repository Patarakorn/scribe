// M17: one rule for the language Scribe writes in, given to every prompt that writes words the
// person reads. "Same as the source" by default, or the language chosen in Profile.
import { describe, expect, it } from 'vitest';

import { areaSummaryPrompt } from '../src/area-summary';
import { isLanguage, LANGUAGES, languageLabel, languageRule } from '../src/language';
import {
  chapterPrompt,
  chatSystemPrompt,
  conversationTitlePrompt,
  deckNotesPrompt,
  factPrompt,
  relatePrompt,
  suggestionChipsPrompt,
  triagePrompt,
  understandPrompt,
} from '../src/prompts';
import { refilePrompt } from '../src/refile';

describe('the languages offered', () => {
  it('are the source’s own first, then seven to choose from', () => {
    expect(LANGUAGES.map((language) => language.code)).toEqual(['auto', 'en', 'th', 'zh', 'ja', 'ko', 'es', 'fr']);
    expect(languageLabel('auto')).toBe('Same as the source');
    expect(languageLabel('th')).toBe('Thai');
    expect(languageLabel('nope')).toBe('Same as the source');
    expect(isLanguage('ja')).toBe(true);
    expect(isLanguage('de')).toBe(false);
    expect(isLanguage(undefined)).toBe(false);
  });
});

describe('languageRule', () => {
  it('by default follows the source, or for Ask the question', () => {
    expect(languageRule(undefined)).toContain('the language most of the source is in');
    expect(languageRule('auto')).toBe(languageRule(undefined));
    expect(languageRule('auto', 'question')).toContain('the language of the person’s question');
  });

  it('with a language chosen, names it, whatever the source is in, and keeps names and quotes as they are', () => {
    const rule = languageRule('th');
    expect(rule).toContain('in Thai');
    expect(rule).toContain('whatever language');
    expect(rule).toContain('names');
    expect(languageRule('th', 'question')).toContain('in Thai');
  });

  it('reads anything it does not know as the default', () => {
    expect(languageRule('xx')).toBe(languageRule('auto'));
  });
});

const AREAS = [{ id: 'a1', name: 'Fun', emoji: '🎈' }];
const SAVE = { title: 'Hot pot night', type: 'note', captured_at: '2026-12-29T15:00:00.000Z', dek: null, opening: null } as never;

/** Every prompt that writes words the person reads, built with Thai chosen. */
const BUILT: Record<string, string> = {
  triage: triagePrompt({ type: 'note', text: 'Buy milk', fileName: null, image: null, areas: AREAS, goals: [], corrections: [], today: '2026-12-31', weekday: 'Thursday', language: 'th' }).instructions,
  understand: understandPrompt({ type: 'note', rawText: 'Buy milk', contextNote: null, areas: AREAS, goals: [], today: '2026-12-31', weekday: 'Thursday', hasTurns: false, language: 'th' }).instructions,
  chapters: chapterPrompt({ text: '[0:00] hello', title: null, part: 1, parts: 1, max: 3, language: 'th' }).instructions,
  deck: deckNotesPrompt({ title: 'Deck', pageCount: 1, pages: [{ n: 1, text: 'Slide', image: null }], language: 'th' }).instructions,
  chat: chatSystemPrompt({ now: new Date('2026-12-31T12:00:00Z'), timeZone: 'UTC', place: null, areas: AREAS, goals: [], facts: [], chips: [], webSearch: false, hasPhoto: false, language: 'th' }),
  conversationTitle: conversationTitlePrompt('What is in Fun?', 'Two saves.', 'th').instructions,
  chips: suggestionChipsPrompt([{ title: 'Hot pot night', type: 'note', area: 'Fun' }], 'th').instructions,
  relate: relatePrompt({ save: SAVE, candidates: [SAVE], timeZone: 'UTC', language: 'th' }).instructions,
  fact: factPrompt({ kind: 'answer', note: 'wrong day', context: 'When?', known: [], language: 'th' }).instructions,
  areaSummary: areaSummaryPrompt({ area: { name: 'Fun', emoji: '🎈' }, summary: null, save: { title: 'Hot pot', dek: null }, language: 'th' }).instructions,
  refile: refilePrompt({ saves: [{ id: 'i1', type: 'note', title: 'Hot pot', dek: null } as never], areas: AREAS, deletedName: 'Old', language: 'th' }).instructions,
};

describe('every prompt that writes for the person', () => {
  it.each(Object.entries(BUILT))('%s is told the language chosen', (_name, instructions) => {
    // Ask and the name of a conversation follow the question; everything else follows the save.
    expect(instructions).toContain(languageRule('th', ['chat', 'conversationTitle'].includes(_name) ? 'question' : 'source'));
  });

  it('is told to follow the source when nothing was chosen', () => {
    const plain = triagePrompt({ type: 'note', text: 'Buy milk', fileName: null, image: null, areas: AREAS, goals: [], corrections: [], today: '2026-12-31', weekday: 'Thursday' }).instructions;
    expect(plain).toContain(languageRule('auto'));
    const ask = chatSystemPrompt({ now: new Date('2026-12-31T12:00:00Z'), timeZone: 'UTC', place: null, areas: AREAS, goals: [], facts: [], chips: [], webSearch: false, hasPhoto: false });
    expect(ask).toContain(languageRule('auto', 'question'));
  });

  it('the English examples for Area names and reminders are only examples', () => {
    expect(BUILT.triage).not.toMatch(/Title Case(?! when)/);
    expect(BUILT.triage).toContain('examples');
  });
});
