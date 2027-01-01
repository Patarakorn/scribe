// M18: the Back Tap guide inside the app (Profile › Back Tap shortcut).
import { describe, expect, it } from 'vitest';

import { BACK_TAP, BACK_TAP_LINKS } from '@/lib/back-tap-guide';
import { parseCaptureLink } from '@/lib/quick-capture-logic';

describe('the Back Tap guide', () => {
  it('the links open a voice note and a reminder, listening', () => {
    expect(BACK_TAP_LINKS.map((link) => link.url)).toEqual(['scribe://capture?mode=voice', 'scribe://capture?mode=reminder']);
    expect(BACK_TAP_LINKS.map((link) => parseCaptureLink(link.url)?.mode)).toEqual(['voice', 'reminder']);
  });

  it('each link has a label, its own copy button and the toast the app shows for a copied link', () => {
    expect(BACK_TAP_LINKS.map((link) => [link.label, link.testID])).toEqual([
      ['Voice note', 'back-tap-copy-voice'],
      ['Reminder', 'back-tap-copy-reminder'],
    ]);
    expect(BACK_TAP.copied).toBe('Link copied');
    expect(BACK_TAP.copy).toBe('Copy link');
  });

  it('the row in Profile and the screen title', () => {
    expect(BACK_TAP.row).toBe('Back Tap shortcut');
    expect(BACK_TAP.title).toBe('Back Tap shortcut');
  });

  it('four steps, in order: the Shortcut, the link, its name, then Back Tap', () => {
    expect(BACK_TAP.steps).toHaveLength(4);
    expect(BACK_TAP.steps[0]).toMatch(/Shortcuts.*\+.*Add Action.*Open URLs/);
    expect(BACK_TAP.steps[1]).toMatch(/Paste the link/);
    expect(BACK_TAP.steps[2]).toMatch(/“Voice note”/);
    expect(BACK_TAP.steps[3]).toMatch(/Settings › Accessibility › Touch › Back Tap › Double Tap.*“Voice note”/);
  });

  it('says where the same Shortcut goes on an iPhone with an Action Button', () => {
    expect(BACK_TAP.actionButton).toMatch(/Action Button.*Settings › Action Button › Shortcut/);
  });

  it('is written in sentence case: no label in capitals', () => {
    for (const text of [BACK_TAP.row, BACK_TAP.title, BACK_TAP.intro, BACK_TAP.copy, BACK_TAP.copied, ...BACK_TAP_LINKS.map((link) => link.label)]) {
      expect(text).not.toMatch(/^[A-Z\s]{4,}$/);
    }
  });
});
