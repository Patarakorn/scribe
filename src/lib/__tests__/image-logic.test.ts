import { describe, expect, it } from 'vitest';

import { MAX_EDGE, THUMB_EDGE, TRIAGE_EDGE, conversionPlan, fitWithin } from '@/lib/image-logic';

describe('fitting a picture inside a square', () => {
  it('the sizes the PRD asks for', () => {
    expect(MAX_EDGE).toBe(2048);
    expect(THUMB_EDGE).toBe(256);
    expect(TRIAGE_EDGE).toBeLessThanOrEqual(768);
  });

  it('scales the long edge down and keeps the shape', () => {
    expect(fitWithin(4032, 3024, 2048)).toEqual({ width: 2048, height: 1536 });
    expect(fitWithin(3024, 4032, 2048)).toEqual({ width: 1536, height: 2048 });
    expect(fitWithin(900, 1948, 256)).toEqual({ width: 118, height: 256 });
  });

  it('never makes a picture bigger', () => {
    expect(fitWithin(900, 1948, 2048)).toBeNull();
    expect(fitWithin(2048, 2048, 2048)).toBeNull();
    expect(fitWithin(100, 80, 256)).toBeNull();
  });

  it('a very thin picture keeps at least one pixel', () => {
    expect(fitWithin(10_000, 10, 256)).toEqual({ width: 256, height: 1 });
  });

  it('nonsense sizes are left alone', () => {
    expect(fitWithin(0, 0, 256)).toBeNull();
    expect(fitWithin(Number.NaN, 10, 256)).toBeNull();
  });
});

describe('the three pictures made from one capture', () => {
  it('a phone photo: a 2048 original, a 256 thumbnail and a small picture for triage', () => {
    expect(conversionPlan(4032, 3024)).toEqual({
      original: { width: 2048, height: 1536 },
      thumb: { width: 256, height: 192 },
      triage: { width: TRIAGE_EDGE, height: Math.round((TRIAGE_EDGE * 3024) / 4032) },
    });
  });

  it('a screenshot that already fits keeps its own size as the original', () => {
    const plan = conversionPlan(900, 1948);
    expect(plan.original).toBeNull();
    expect(plan.thumb).toEqual({ width: 118, height: 256 });
    expect(plan.triage!.height).toBe(TRIAGE_EDGE);
  });
});
