import { describe, expect, it } from 'vitest';

import { comingWeekday, localDate } from '../src/dates';
import { sourceLine, typeLabel } from '../src/items';

describe('labels', () => {
  it('names each type as rows show it', () => {
    expect(typeLabel('screenshot')).toBe('Screenshot');
    expect(typeLabel('chat')).toBe('Chat');
    expect(typeLabel('document')).toBe('Document');
  });

  it('writes the source line from the type and the day it was saved', () => {
    const at = '2026-12-24T15:00:00.000Z';
    expect(sourceLine('screenshot', at, 'America/New_York')).toBe('From a screenshot, saved Dec 24');
    expect(sourceLine('note', at, 'America/New_York')).toBe('From a note you typed, saved Dec 24');
    expect(sourceLine('chat', at, 'America/New_York')).toBe('From an AI chat, saved Dec 24');
    expect(sourceLine('document', at, 'America/New_York')).toBe('From a PDF in Files, saved Dec 24');
    expect(sourceLine('photo', at, 'America/New_York')).toBe('From a photo, saved Dec 24');
    // 03:00 UTC on the 25th is still the 24th in New York.
    expect(sourceLine('photo', '2026-12-25T03:00:00.000Z', 'America/New_York')).toBe('From a photo, saved Dec 24');
  });
});

describe('dates', () => {
  it('gives the calendar date in the person’s time zone', () => {
    expect(localDate(new Date('2026-12-25T03:00:00.000Z'), 'America/New_York')).toBe('2026-12-24');
    expect(localDate(new Date('2026-12-25T03:00:00.000Z'), 'Asia/Tokyo')).toBe('2026-12-25');
    expect(localDate(new Date('2026-12-25T03:00:00.000Z'), 'Not/AZone')).toBe('2026-12-25');
  });

  it('finds the coming Saturday, never today', () => {
    expect(comingWeekday('2026-12-24', 6)).toBe('2026-12-26'); // Thursday -> Saturday
    expect(comingWeekday('2026-12-26', 6)).toBe('2027-01-02'); // Saturday -> next Saturday
    expect(comingWeekday('2026-12-27', 6)).toBe('2027-01-02');
  });
});
