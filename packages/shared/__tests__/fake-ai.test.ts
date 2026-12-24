import { describe, expect, it } from 'vitest';

import { fakeExtract, fakeTriageRaw, fakeUnderstandRaw } from '../src/fake-ai';
import { isLowConfidence, normalizeTriage } from '../src/triage';
import { normalizeUnderstand } from '../src/understand';

const id = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const areas = [
  { id: id(1), name: 'School', emoji: '🎓' },
  { id: id(2), name: 'Sports', emoji: '🏀' },
  { id: id(3), name: 'Fun', emoji: '🎈' },
  { id: id(4), name: 'Travel', emoji: '✈️' },
  { id: id(5), name: 'Career', emoji: '💼' },
  { id: id(6), name: 'Building', emoji: '🛠️' },
];
const today = '2026-12-24';

// The stand-in model used by local runs and screen tests. Its answers are fixed, so flows can assert on them.
describe('stand-in triage', () => {
  it('files the grocery screenshot in Fun and suggests a Saturday reminder', () => {
    const result = normalizeTriage(fakeTriageRaw({ type: 'screenshot', width: 1170, height: 2532, areas, today }), areas)!;
    expect(result.areas[0]).toEqual({ area_id: id(3), confidence: 0.86 });
    expect(result.reminder).toEqual({ title: 'Buy groceries', due_date: '2026-12-26', due_time: '10:00' });
    expect(result.kind).toBe('screenshot');
  });

  it('files the six batch screenshots four in Fun and two in School', () => {
    const heights = [1600, 1700, 1800, 1900, 2000, 2100];
    const picked = heights.map((height) => normalizeTriage(fakeTriageRaw({ type: 'screenshot', width: 1000, height, areas, today }), areas)!.areas[0].area_id);
    expect(picked).toEqual([id(3), id(3), id(3), id(3), id(1), id(1)]);
  });

  it('files a note by its words, like the prototype', () => {
    const building = normalizeTriage(fakeTriageRaw({ type: 'note', text: 'Ship the agent permissions feature', areas, today }), areas)!;
    expect(building.areas[0].area_id).toBe(id(6));
    expect(isLowConfidence(building)).toBe(false);
  });

  it('proposes Hosting for the hot pot note, with a Saturday reminder', () => {
    const text = 'Hot pot Saturday: two broths, one mild and one spicy. Borrow a second induction burner.';
    const result = normalizeTriage(fakeTriageRaw({ type: 'note', text, areas, today }), areas)!;
    expect(isLowConfidence(result)).toBe(true);
    expect(result.new_area).toEqual({ name: 'Hosting', emoji: '🍲' });
    expect(result.reminder).toEqual({ title: 'Hot pot Saturday', due_date: '2026-12-26', due_time: null });
  });

  it('proposes an Area for someone who has none yet', () => {
    const result = normalizeTriage(fakeTriageRaw({ type: 'note', text: 'Lecture notes for the exam', areas: [], today }), [])!;
    expect(result.new_area).toEqual({ name: 'School', emoji: '🎓' });
  });
});

describe('stand-in pipeline', () => {
  it('reads the grocery screenshot as a checkable list', () => {
    const text = fakeExtract({ type: 'screenshot', width: 1170, height: 2532, text: null, attempt: 1 }).text;
    expect(text).toContain('Napa cabbage');
    const result = normalizeUnderstand(fakeUnderstandRaw({ type: 'screenshot', width: 1170, height: 2532, rawText: text, areas, today }), {
      type: 'screenshot',
      areas,
      goals: [],
      turns: [],
    })!;
    expect(result.view).toBe('list');
    expect(result.title).toBe('Hot pot night groceries');
    expect(result.actionables.length).toBe(8);
  });

  it('fails once on the marked fixtures, then reads them', () => {
    expect(() => fakeExtract({ type: 'screenshot', width: 1000, height: 2100, text: null, attempt: 1 })).toThrow();
    expect(fakeExtract({ type: 'screenshot', width: 1000, height: 2100, text: null, attempt: 2 }).text).toContain('Office hours');
    expect(() => fakeExtract({ type: 'note', text: 'An unreadable scan', width: null, height: null, attempt: 1 })).toThrow();
    expect(fakeExtract({ type: 'note', text: 'An unreadable scan', width: null, height: null, attempt: 2 }).text).toBe('An unreadable scan');
  });

  it('titles a note with its first sentence and keeps its words', () => {
    const text = 'Hot pot Saturday: two broths, one mild and one spicy. Borrow a second induction burner.';
    const result = normalizeUnderstand(fakeUnderstandRaw({ type: 'note', width: null, height: null, rawText: text, areas, today }), {
      type: 'note',
      areas,
      goals: [],
      turns: [],
    })!;
    expect(result.title).toBe('Hot pot Saturday');
  });

  it('turns a pasted chat into a thread', () => {
    const rawText = 'You said:\nHow should I scope agent permissions?\n\nChatGPT said:\nStart with read-only tools.';
    const turns = [
      { role: 'user' as const, text: 'How should I scope agent permissions?' },
      { role: 'assistant' as const, text: 'Start with read-only tools.' },
    ];
    const result = normalizeUnderstand(fakeUnderstandRaw({ type: 'chat', width: null, height: null, rawText, areas, today }), {
      type: 'chat',
      areas,
      goals: [],
      turns,
    })!;
    expect(result.view).toBe('thread');
    expect(result.area_ids).toEqual([id(6)]);
  });
});
