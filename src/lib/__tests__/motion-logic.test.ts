/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { completeTiming, presenceTiming, stackAnimation, timed } from '@/lib/motion-logic';
import { motion } from '@/lib/tokens';

// PRD section 9: curves are ease-out or a spring with a small overshoot, never ease-in, and
// Reduce Motion removes animation.

describe('Reduce Motion', () => {
  it('leaves a duration as it is when off, and makes it nothing when on', () => {
    expect(timed(motion.rise.duration, false)).toBe(260);
    expect(timed(motion.rise.duration, true)).toBe(0);
  });

  it('opens and closes sheets, the drawer and their backdrop at once', () => {
    expect(presenceTiming(motion.sheet, false)).toMatchObject({ in: 270, out: 180 });
    expect(presenceTiming(motion.sheet, true)).toEqual({ in: 0, out: 0 });
    expect(presenceTiming({ in: motion.drawer.duration, out: motion.drawer.duration }, true)).toEqual({ in: 0, out: 0 });
  });

  it('still holds a completed reminder for a moment, then removes it without a slide', () => {
    expect(completeTiming(false)).toEqual({ hold: 320, leave: 280 });
    expect(completeTiming(true)).toEqual({ hold: 320, leave: 0 });
  });

  it('brings the next screen in with no animation at all', () => {
    expect(stackAnimation(false, 'default')).toBe('default');
    expect(stackAnimation(false, 'fade')).toBe('fade');
    expect(stackAnimation(true, 'default')).toBe('none');
    expect(stackAnimation(true, 'fade')).toBe('none');
  });
});

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
/** The two files that may hold a number or a curve: the tokens, and the helpers built on them. */
const ALLOWED = new Set(['src/lib/tokens.ts', 'src/lib/motion.ts']);

function sources(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') sources(path, found);
    } else if (/\.(ts|tsx)$/.test(entry.name)) found.push(path);
  }
  return found;
}

/** Every line of code in the app that matches, as `file:line`. Comments are left out. */
function lines(pattern: RegExp): string[] {
  const hits: string[] = [];
  for (const path of sources(join(ROOT, 'src'))) {
    const name = path.slice(ROOT.length);
    if (ALLOWED.has(name)) continue;
    readFileSync(path, 'utf8')
      .split('\n')
      .forEach((line, index) => {
        const code = line.trim();
        if (code.startsWith('//') || code.startsWith('*') || code.startsWith('/*')) return;
        if (pattern.test(code)) hits.push(`${name}:${index + 1}`);
      });
  }
  return hits;
}

describe('the app’s code', () => {
  it('writes no duration of its own: they come from the tokens', () => {
    expect(lines(/\bduration:\s*[1-9]|\.duration\(\s*[1-9]|transitionDuration:\s*[1-9]|dampingRatio:\s*[0-9]/)).toEqual([]);
  });

  it('builds no appearing, leaving or reordering animation of its own, so none falls back to ease-in-out', () => {
    expect(lines(/\b(Fade(In|Out)\w*|LinearTransition|Slide(In|Out)\w*|Zoom(In|Out)\w*|SequencedTransition|Keyframe)\b/)).toEqual([]);
  });

  it('draws no curve of its own', () => {
    expect(lines(/\bEasing\.|\bcubicBezier\(/)).toEqual([]);
  });

  it('never times a change without saying how', () => {
    expect(lines(/withTiming\([^,()]+\)/)).toEqual([]);
  });

  it('the share card does not ease in, and stands still under Reduce Motion', () => {
    const card = readFileSync(join(ROOT, 'targets/share/ShareCard.swift'), 'utf8');
    expect(card).not.toMatch(/\.easeIn\(|\.easeInOut\(|\.easeInOut\b/);
    expect(card).toContain('accessibilityReduceMotion');
  });
});
