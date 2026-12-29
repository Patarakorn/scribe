/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { renderTokens } from '../../../scripts/build-tokens.mjs';
import { glass, layout, motion, palettes, typography } from '../tokens';

describe('colour tokens (PRD section 9, design .app rules)', () => {
  it('builds the surface ramp from L 0.155, C 0.006, H 65 in 0.034 steps', () => {
    const p = palettes.standard;
    expect(p.bg).toBe('#0e0c0a');
    expect(p.s1).toBe('#161311');
    expect(p.s2).toBe('#1d1b18');
    expect(p.s3).toBe('#252320');
    expect(p.line).toBe('#322f2d');
  });

  it('has the warm text ramp, accent, ink and red', () => {
    const p = palettes.standard;
    expect(p.t1).toBe('#f2f0ec');
    expect(p.t2).toBe('#c4c0bb');
    expect(p.t3).toBe('#a19e99');
    expect(p.accent).toBe('#9da8f5');
    expect(p.ink).toBe('#111428');
    expect(p.red).toBe('#fc928a');
  });

  it('mixes soft as 20% accent into s1 in OKLCH', () => {
    expect(palettes.standard.soft).toBe('#3b2a25');
  });

  it('gives each reminder tile its tint and a 13% wash over s1', () => {
    const t = palettes.standard.tiles;
    expect(t.today.tint).toBe('#64bced');
    expect(t.scheduled.tint).toBe('#f4928a');
    expect(t.all.tint).toBe('#c59fe1');
    expect(t.flagged.tint).toBe('#ebb25f');
    expect(t.completed.tint).toBe('#7bcc98');
    expect(t.today.wash).toBe('#29241a');
  });

  it('steps wider and lifts secondary text under increased contrast', () => {
    const p = palettes.increased;
    expect(p.bg).toBe(palettes.standard.bg);
    expect(p.s1).toBe('#181613');
    expect(p.s3).toBe('#2e2b29');
    expect(p.line).toBe('#403d3a');
    expect(p.t1).toBe(palettes.standard.t1);
    expect(p.t2).toBe('#e0ddda');
    expect(p.t3).toBe('#c6c4c0');
    expect(p.accent).toBe('#9da8f5');
  });

  it('exposes the same keys in both palettes', () => {
    expect(Object.keys(palettes.increased).sort()).toEqual(Object.keys(palettes.standard).sort());
  });
});

describe('glass tokens', () => {
  it('uses the design gradient, blur and highlight', () => {
    expect(glass.regular.gradient).toEqual(['#58545180', '#2e2b2785']);
    expect(glass.dark.gradient).toEqual(['#33302ce6', '#1c1916f0']);
    expect(glass.blur).toBe(22);
    expect(glass.highlight).toBe('rgba(255,255,255,0.24)');
    expect(glass.border).toBe('rgba(255,255,255,0.1)');
  });

  it('outlines glass at 1.5pt white 62% under increased contrast', () => {
    expect(glass.contrastOutline).toEqual({ width: 1.5, color: 'rgba(255,255,255,0.62)' });
  });
});

describe('layout tokens', () => {
  it('places the tab bar and capture button where the system draws them', () => {
    expect(layout.tabBar).toEqual({ height: 62, side: 21, bottom: 21 });
    expect(layout.capture).toEqual({ size: 62 });
  });

  it('keeps the board gap of 12 pt between the tab bar and what floats above it', () => {
    const barTop = layout.tabBar.bottom + layout.tabBar.height;
    expect(layout.composer.bottom - barTop).toBe(12);
    expect(layout.toast.lift - barTop).toBe(12);
  });

  it('matches component sizes', () => {
    expect(layout.circleButton).toBe(44);
    expect(layout.minTouch).toBe(44);
    expect(layout.chip).toMatchObject({ height: 36, radius: 18 });
    expect(layout.card.radius).toBe(22);
    expect(layout.primaryButton.height).toBe(50);
    expect(layout.field).toMatchObject({ height: 50, radius: 16 });
    expect(layout.composer).toMatchObject({ minHeight: 56, radius: 28, side: 12 });
    expect(layout.toast).toMatchObject({ side: 16, radius: 24, minHeight: 48 });
  });
});

describe('motion tokens', () => {
  it('matches the timing table', () => {
    expect(motion.press).toMatchObject({ scale: 0.955, duration: 160 });
    expect(motion.flash).toEqual({ opacity: 0.18, in: 40, out: 300 });
    expect(motion.tab.duration).toBe(80);
    expect(motion.rise).toMatchObject({ distance: 10, duration: 260 });
    expect(motion.keyboard.duration).toBe(240);
    expect(motion.shimmer.duration).toBe(1500);
  });

  it('has every other row of the table (PRD section 9)', () => {
    expect(motion.sheet).toMatchObject({ in: 270, out: 180 });
    expect(motion.grow).toMatchObject({ in: 280, out: 200 });
    expect(motion.drawer.duration).toBe(240);
    expect(motion.complete).toEqual({ hold: 320, leave: 280 });
    expect(motion.shareTimer.duration).toBe(2000);
  });

  it('gives press and the capture sheet a slight overshoot, and nothing else', () => {
    expect(motion.press.bezier[3]).toBeGreaterThan(1);
    expect(motion.sheet.bezier[3]).toBeGreaterThan(1);
    expect(motion.ease.out[3]).toBe(1);
    expect(motion.grow.bezier).toEqual([0.2, 0.85, 0.25, 1]);
  });

  it('never eases in: every curve starts faster than it ends', () => {
    const curves: number[][] = [];
    const walk = (value: unknown) => {
      if (Array.isArray(value)) {
        if (value.length === 4 && value.every((part) => typeof part === 'number')) curves.push(value as number[]);
        return;
      }
      if (value && typeof value === 'object') Object.values(value).forEach(walk);
    };
    walk(motion);
    expect(curves.length).toBeGreaterThanOrEqual(5);
    for (const [x1, y1] of curves) expect(y1).toBeGreaterThan(x1);
  });

  it('settles a released gesture with a spring that barely overshoots', () => {
    expect(motion.spring.settle).toEqual({ duration: 300, dampingRatio: 1 });
    expect(motion.spring.snap.dampingRatio).toBeGreaterThanOrEqual(0.8);
    expect(motion.spring.snap.dampingRatio).toBeLessThan(1);
  });
});

describe('type tokens', () => {
  it('matches the interface scale', () => {
    expect(typography.largeTitle).toMatchObject({ fontSize: 34, fontWeight: '700' });
    expect(typography.section).toMatchObject({ fontSize: 20, fontWeight: '700' });
    expect(typography.caption.fontSize).toBe(13);
    // Labels are sentence case (Perce, after M3): no capitals forced by the style, no extra letter spacing.
    expect(typography.label).toEqual({ fontSize: 13, fontWeight: '600' });
  });
});

describe('generated file', () => {
  it('is up to date with scripts/build-tokens.mjs', () => {
    const onDisk = readFileSync(fileURLToPath(new URL('../tokens.ts', import.meta.url)), 'utf8');
    expect(onDisk).toBe(renderTokens());
  });
});
