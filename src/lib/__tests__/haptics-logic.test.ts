/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { hapticFor, HAPTIC_EVENTS } from '@/lib/haptics-logic';

// PRD section 9: light on ticks and chip toggles, medium on save, reminder created and
// reminder completed.

describe('which haptic an event gives', () => {
  it('is light for a tick and a chip', () => {
    expect(hapticFor('tick')).toBe('light');
    expect(hapticFor('toggle')).toBe('light');
  });

  it('is medium for a save, a reminder created and a reminder completed', () => {
    expect(hapticFor('saved')).toBe('medium');
    expect(hapticFor('reminderCreated')).toBe('medium');
    expect(hapticFor('reminderCompleted')).toBe('medium');
  });

  it('keeps the system’s own feedback for what the table does not name', () => {
    expect(hapticFor('picked')).toBe('selection');
    expect(hapticFor('refused')).toBe('warning');
    expect(hapticFor('timerEnded')).toBe('warning');
    expect(hapticFor('finished')).toBe('success');
    expect(hapticFor('held')).toBe('light');
    expect(hapticFor('settled')).toBe('light');
    expect(hapticFor('removed')).toBe('medium');
  });

  it('names every event once', () => {
    expect([...HAPTIC_EVENTS].sort()).toEqual(['finished', 'held', 'picked', 'refused', 'reminderCompleted', 'reminderCreated', 'removed', 'saved', 'settled', 'tick', 'timerEnded', 'toggle']);
  });
});

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

function sources(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') sources(path, found);
    } else if (/\.(ts|tsx)$/.test(entry.name)) found.push(path);
  }
  return found;
}

describe('one place for haptics', () => {
  it('only the helper talks to expo-haptics', () => {
    const direct = sources(join(ROOT, 'src'))
      .filter((path) => /from 'expo-haptics'/.test(readFileSync(path, 'utf8')))
      .map((path) => path.slice(ROOT.length));
    expect(direct).toEqual(['src/lib/haptics.ts']);
  });

  it('the share card gives a light tick for an Area and a medium one for the save', () => {
    const model = readFileSync(join(ROOT, 'targets/share/ShareModel.swift'), 'utf8');
    expect(model).not.toContain('UISelectionFeedbackGenerator');
    expect(model).toContain('UIImpactFeedbackGenerator(style: .light)');
    expect(model).toContain('UIImpactFeedbackGenerator(style: .medium)');
  });
});
