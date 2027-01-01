import { describe, expect, it } from 'vitest';

import { AREA_CONFIDENT, confidentAreaIds, isLowConfidence, normalizeTriage, TriageResult, TRIAGE_JSON_SCHEMA } from '../src/triage';

const fun = { id: '11111111-1111-4111-8111-111111111111', name: 'Fun', emoji: '🎈' };
const school = { id: '22222222-2222-4222-8222-222222222222', name: 'School', emoji: '🎓' };
const recipes = { id: '33333333-3333-4333-8333-333333333333', name: 'Recipes', emoji: '🍳' };
const areas = [fun, school, recipes];

const raw = (over: Record<string, unknown> = {}) => ({
  kind: 'screenshot',
  areas: [{ key: 'a1', confidence: 0.82 }],
  new_area: null,
  reminder: { title: 'Buy groceries', due_date: '2026-12-26', due_time: '10:00' },
  ...over,
});

describe('normalizeTriage', () => {
  it('maps the model’s Area keys back to ids', () => {
    const result = normalizeTriage(raw(), areas)!;
    expect(result.areas).toEqual([{ area_id: fun.id, confidence: 0.82 }]);
    expect(result.kind).toBe('screenshot');
    expect(result.reminder).toEqual({ title: 'Buy groceries', due_date: '2026-12-26', due_time: '10:00', repeat: null });
    expect(TriageResult.safeParse(result).success).toBe(true);
  });

  it('drops keys it never offered, repeats, and keeps the three best in order', () => {
    const result = normalizeTriage(
      raw({
        areas: [
          { key: 'a2', confidence: 0.4 },
          { key: 'a9', confidence: 0.99 },
          { key: 'a1', confidence: 0.7 },
          { key: 'a1', confidence: 0.1 },
          { key: 'a3', confidence: 1.7 },
        ],
      }),
      areas,
    )!;
    expect(result.areas).toEqual([
      { area_id: recipes.id, confidence: 1 },
      { area_id: fun.id, confidence: 0.7 },
      { area_id: school.id, confidence: 0.4 },
    ]);
  });

  it('keeps a proposed Area only when nothing fits', () => {
    const unsure = normalizeTriage(raw({ areas: [{ key: 'a1', confidence: 0.3 }], new_area: { name: ' Hosting ', emoji: '🍲' } }), areas)!;
    expect(unsure.new_area).toEqual({ name: 'Hosting', emoji: '🍲' });
    expect(isLowConfidence(unsure)).toBe(true);

    const sure = normalizeTriage(raw({ new_area: { name: 'Hosting', emoji: '🍲' } }), areas)!;
    expect(sure.new_area).toBeNull();
    expect(isLowConfidence(sure)).toBe(false);
  });

  it('turns a proposal that nearly repeats an existing Area into a match on that Area', () => {
    const result = normalizeTriage(raw({ areas: [], new_area: { name: 'recipe', emoji: '🍲' } }), areas)!;
    expect(result.new_area).toBeNull();
    expect(result.areas).toEqual([{ area_id: recipes.id, confidence: AREA_CONFIDENT }]);
  });

  it('keeps a reminder’s title when its date or time is not usable', () => {
    const result = normalizeTriage(raw({ reminder: { title: ' Call the ryokan ', due_date: 'Saturday', due_time: '9am' } }), areas)!;
    expect(result.reminder).toEqual({ title: 'Call the ryokan', due_date: null, due_time: null, repeat: null });
    expect(normalizeTriage(raw({ reminder: { title: '  ', due_date: null, due_time: null } }), areas)!.reminder).toBeNull();
    expect(normalizeTriage(raw({ reminder: { title: 'x', due_date: '2026-02-31', due_time: '25:00' } }), areas)!.reminder).toEqual({
      title: 'x',
      due_date: null,
      due_time: null,
      repeat: null,
    });
  });

  it('returns null for anything that is not the expected shape', () => {
    expect(normalizeTriage(null, areas)).toBeNull();
    expect(normalizeTriage('nope', areas)).toBeNull();
    expect(normalizeTriage({ areas: 'x' }, areas)).toBeNull();
  });
});

describe('confidence', () => {
  it('files a save in at most two Areas, only the confident ones', () => {
    const result = normalizeTriage(
      raw({
        areas: [
          { key: 'a1', confidence: 0.9 },
          { key: 'a2', confidence: 0.8 },
          { key: 'a3', confidence: 0.7 },
        ],
      }),
      areas,
    )!;
    expect(confidentAreaIds(result)).toEqual([fun.id, school.id]);
    expect(confidentAreaIds(normalizeTriage(raw({ areas: [{ key: 'a1', confidence: AREA_CONFIDENT - 0.01 }] }), areas)!)).toEqual([]);
  });
});

describe('TRIAGE_JSON_SCHEMA', () => {
  it('meets strict structured-output rules: every key required, no extra keys', () => {
    const visit = (node: any) => {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'object' || (Array.isArray(node.type) && node.type.includes('object'))) {
        expect(node.additionalProperties).toBe(false);
        expect([...node.required].sort()).toEqual(Object.keys(node.properties).sort());
      }
      Object.values(node).forEach(visit);
    };
    visit(TRIAGE_JSON_SCHEMA);
    expect(TRIAGE_JSON_SCHEMA.type).toBe('object');
  });
});
