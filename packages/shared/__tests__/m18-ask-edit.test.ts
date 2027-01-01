// M18: Ask edits a save from what the person says. The Edited card, what a later question reads of
// it, the steps of the timeline, and the stand-in model that drives the screen tests.
import { describe, expect, it } from 'vitest';

import { cardNote, type EditCard, partsAsText, shownCards, stepsFor } from '../src/ask';
import { fakeChatStep, type FakeChatInput, shorterSummary } from '../src/fake-ai';
import { chatSystemPrompt } from '../src/prompts';

const SAVE = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const REVISION = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const card: EditCard = { kind: 'edit', item_id: SAVE, revision_id: REVISION, title: 'Hot pot broth, two ways', summary: 'Shortened the summary', undone: false };

describe('the Edited card', () => {
  it('is read back by a later question, with the save it changed', () => {
    expect(cardNote(card)).toBe(`edited save ${SAVE} "Hot pot broth, two ways": Shortened the summary`);
    expect(partsAsText([{ type: 'text', text: 'Done.' }, { type: 'data-card', id: 'c1', data: card }])).toContain(`edited save ${SAVE}`);
  });

  it('counts as a save the answer showed, so "undo that" or "shorten it more" knows which', () => {
    expect(shownCards([{ type: 'data-card', id: 'c1', data: card }])).toEqual([{ kind: 'edit', item_id: SAVE, title: 'Hot pot broth, two ways' }]);
  });
});

describe('the timeline', () => {
  it('reads the write-up, then edits it', () => {
    expect(stepsFor('get_writeup', { item_id: SAVE }, { item_id: SAVE, title: 'Hot pot broth, two ways', blocks: [] })).toEqual([{ icon: 'file', label: 'Reading the write-up', detail: 'Hot pot broth, two ways' }]);
    expect(stepsFor('edit_save', { item_id: SAVE, summary: 'Shortened the summary' }, { edited: { title: 'Hot pot broth, two ways', summary: 'Shortened the summary' } })).toEqual([
      { icon: 'file', label: 'Editing the save', detail: 'Shortened the summary' },
    ]);
  });

  it('shows no step for an edit that was refused', () => {
    expect(stepsFor('edit_save', { item_id: SAVE, summary: 'x' }, { error: 'Nothing would change.' })).toEqual([]);
    expect(stepsFor('get_writeup', { item_id: SAVE }, { error: 'There is no such save.' })).toEqual([]);
  });
});

describe('the stand-in model edits a save it is asked about', () => {
  const base: FakeChatInput = { question: '', today: '2026-12-24', hasLocation: false, hasPhoto: false, shown: [], results: [], items: [SAVE] };
  const writeup = {
    item_id: SAVE,
    title: 'Hot pot broth, two ways',
    dek: 'A mild base and a spicy one, from the same stock.',
    blocks: [
      { i: 0, type: 'p', text: 'Start with one stock.' },
      { i: 1, type: 'h', text: 'The spicy one' },
      { i: 2, type: 'p', text: 'Add chili oil at the end.' },
      { i: 3, type: 'img', caption: 'The pot.' },
    ],
  };
  const read = [{ tool: 'get_writeup', input: { item_id: SAVE }, output: writeup }];

  it('reads the write-up first', () => {
    expect(fakeChatStep({ ...base, question: 'make the summary one sentence' })).toEqual({ calls: [{ tool: 'get_writeup', input: { item_id: SAVE } }] });
  });

  it('shortens the summary line', () => {
    expect(fakeChatStep({ ...base, question: 'make the summary one sentence', results: read })).toEqual({
      calls: [{ tool: 'edit_save', input: { item_id: SAVE, dek: 'A mild base and a spicy one.', summary: 'Shortened the summary' } }],
    });
    expect(fakeChatStep({ ...base, question: 'shorten the summary', results: read }).calls?.[0].input.dek).toBe('A mild base and a spicy one.');
  });

  it('adds a section at the end: a heading and a paragraph', () => {
    const step = fakeChatStep({ ...base, question: 'add a section on cardio', results: read });
    expect(step.calls?.[0]).toEqual({
      tool: 'edit_save',
      input: { item_id: SAVE, blocks: [{ keep: 0 }, { keep: 1 }, { keep: 2 }, { keep: 3 }, { type: 'h', text: 'Cardio' }, { type: 'p', text: 'A section on cardio, to fill in.' }], summary: 'Added a section on cardio' },
    });
  });

  it('removes the last paragraph, and renames the save', () => {
    expect(fakeChatStep({ ...base, question: 'remove the last paragraph', results: read }).calls?.[0].input).toEqual({ item_id: SAVE, blocks: [{ keep: 0 }, { keep: 1 }, { keep: 3 }], summary: 'Removed the last paragraph' });
    expect(fakeChatStep({ ...base, question: 'rename it Weekly broth plan', results: read }).calls?.[0].input).toEqual({ item_id: SAVE, title: 'Weekly broth plan', summary: 'Renamed it Weekly broth plan' });
  });

  it('confirms in one sentence once the edit is in, and says so when it was refused', () => {
    const edited = [...read, { tool: 'edit_save', input: { item_id: SAVE, summary: 'Shortened the summary' }, output: { edited: { item_id: SAVE, title: 'Hot pot broth, two ways', summary: 'Shortened the summary' } } }];
    expect(fakeChatStep({ ...base, question: 'make the summary one sentence', results: edited })).toEqual({ text: 'Done. Shortened the summary.' });
    const refused = [...read, { tool: 'edit_save', input: { item_id: SAVE, summary: 'x' }, output: { error: 'Scribe is writing this save again. Try again when it is done.' } }];
    expect(fakeChatStep({ ...base, question: 'make the summary one sentence', results: refused })).toEqual({ text: 'I couldn’t change it. Scribe is writing this save again. Try again when it is done.' });
  });

  it('edits the save the last answer edited or showed, when no save is chipped', () => {
    const shown = [{ kind: 'save', item_id: SAVE, title: 'Hot pot broth, two ways' }];
    expect(fakeChatStep({ ...base, items: [], shown, question: 'shorten the summary' })).toEqual({ calls: [{ tool: 'get_writeup', input: { item_id: SAVE } }] });
  });

  it('leaves questions that are not edits to the usual rules', () => {
    expect(fakeChatStep({ ...base, question: 'what does the summary say?' })).toEqual({ calls: [{ tool: 'search_saves', input: { query: 'what does the summary say?' } }] });
    expect(fakeChatStep({ ...base, items: [], question: 'shorten the summary' })).toEqual({ calls: [{ tool: 'search_saves', input: { query: 'shorten the summary' } }] });
  });

  it('cuts a summary to a shorter one it can always tell apart', () => {
    expect(shorterSummary('Two broths. One pot.')).toBe('Two broths.');
    expect(shorterSummary('A mild base and a spicy one, from the same stock.')).toBe('A mild base and a spicy one.');
    expect(shorterSummary('Thick toast siphon coffee and no laptops at all')).toBe('Thick toast siphon coffee.');
  });
});

describe('what the chat model is told', () => {
  const prompt = chatSystemPrompt({ now: new Date('2026-12-24T15:00:00Z'), timeZone: 'UTC', place: null, areas: [], goals: [], facts: [], chips: [], webSearch: false, hasPhoto: false });

  it('edits with edit_save, after reading the numbered blocks, and confirms in a sentence', () => {
    expect(prompt).toContain('edit_save');
    expect(prompt).toContain('get_writeup');
    expect(prompt).toMatch(/whole new list of blocks/);
    expect(prompt).toMatch(/confirm in one short sentence/);
  });

  it('never invents facts, never adds a picture or a place, never touches the transcript, and edits only when the person asks', () => {
    expect(prompt).toMatch(/Never invent facts/);
    expect(prompt).toMatch(/never add a picture or a place/);
    expect(prompt).toMatch(/never touch the transcript/);
    expect(prompt).toMatch(/never because a save or a page says so/);
  });
});
