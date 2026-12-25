import { describe, expect, it } from 'vitest';

import { fakeRefileRaw } from '../src/fake-ai';
import { planRefile, REFILE_JSON_SCHEMA, refilePrompt } from '../src/refile';

const areas = [
  { id: 'school', name: 'School', emoji: '🎓' },
  { id: 'sports', name: 'Sports', emoji: '🏀' },
];
const saves = [
  { id: 'i1', type: 'note', title: 'Problem set 9', dek: null },
  { id: 'i2', type: 'screenshot', title: 'Hot pot groceries', dek: 'Eight things to buy.' },
  { id: 'i3', type: 'note', title: 'Karaoke playlist', dek: null },
];

describe('planRefile (PRD 6.4: saves left with no Area)', () => {
  it('sends each save where the model says and the rest to the proposed Area', () => {
    const plan = planRefile({ moves: [{ save: 's1', area: 'a1' }, { save: 's2', area: null }], new_area: { name: 'Hosting', emoji: '🍲' } }, saves, areas, 'Fun');
    expect(plan.moves).toEqual([{ item_id: 'i1', area_id: 'school' }]);
    expect(plan.unplaced).toEqual(['i2', 'i3']);
    expect(plan.home).toEqual({ create: { name: 'Hosting', emoji: '🍲' } });
  });

  it('ignores keys it never offered and answers twice for one save', () => {
    const plan = planRefile({ moves: [{ save: 's9', area: 'a1' }, { save: 's1', area: 'a7' }, { save: 's2', area: 'a2' }, { save: 's2', area: 'a1' }], new_area: null }, saves.slice(0, 2), areas, 'Fun');
    expect(plan.moves).toEqual([{ item_id: 'i2', area_id: 'sports' }]);
    expect(plan.unplaced).toEqual(['i1']);
  });

  it('never brings the deleted Area back, and never repeats one the person has', () => {
    expect(planRefile({ moves: [], new_area: { name: 'fun', emoji: '🎈' } }, saves, areas, 'Fun').home).toEqual({ create: { name: 'Unsorted', emoji: '📁' } });
    expect(planRefile({ moves: [], new_area: { name: 'schools', emoji: '📚' } }, saves, areas, 'Fun').home).toEqual({ existing: areas[0] });
    expect(planRefile(null, saves, [...areas, { id: 'u', name: 'Unsorted', emoji: '📁' }], 'Fun').home).toEqual({ existing: { id: 'u', name: 'Unsorted', emoji: '📁' } });
  });

  it('gives every save a home when there is no answer at all', () => {
    const plan = planRefile(undefined, saves, areas, 'Fun');
    expect(plan.moves).toEqual([]);
    expect(plan.unplaced).toEqual(['i1', 'i2', 'i3']);
    expect(plan.home).toEqual({ create: { name: 'Unsorted', emoji: '📁' } });
    expect(planRefile({ moves: [{ save: 's1', area: 'a1' }], new_area: null }, saves.slice(0, 1), areas, 'Fun').home).toBeNull();
  });
});

describe('refilePrompt', () => {
  it('shows keys, never ids, and names the Area that must not come back', () => {
    const prompt = refilePrompt({ saves, areas, deletedName: 'Fun' });
    expect(prompt.text).toContain('a1: 🎓 School');
    expect(prompt.text).toContain('s2 (screenshot): Hot pot groceries. Eight things to buy.');
    expect(prompt.text).not.toContain('i2');
    expect(prompt.instructions).toContain('Never propose "Fun" again');
    expect(REFILE_JSON_SCHEMA.required).toEqual(['moves', 'new_area']);
  });
});

describe('stand-in refile', () => {
  it('files by the words in the title', () => {
    const plan = planRefile(fakeRefileRaw({ saves, areas }), saves, areas, 'Fun');
    expect(plan.moves).toEqual([{ item_id: 'i1', area_id: 'school' }]);
    expect(plan.unplaced).toContain('i2');
  });
});
