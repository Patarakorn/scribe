import { describe, expect, it } from 'vitest';

import { COVER_ALTERNATES, COVER_DAILY_LIMIT, COVER_LIMIT_MESSAGE, COVER_PICK_JSON_SCHEMA, COVER_STYLES, coverNote, coverPath, coverPrompt, coverStyleInfo, normalizeCoverPick } from '../src/covers';

describe('cover styles (PRD 6.4, 10.5)', () => {
  it('describes the three styles in the words of the New Area sheet', () => {
    expect(COVER_STYLES.map(coverStyleInfo)).toEqual([
      { key: 'painting', label: 'Painting', desc: 'Soft brushwork and rich colour, like an oil painting in a museum' },
      { key: 'print', label: 'Print', desc: 'Flat shapes and clean lines, like a vintage poster' },
      { key: 'sketch', label: 'Sketch', desc: 'Ink and pencil on old paper, like a page from a notebook' },
    ]);
  });

  it('writes a prompt per style that names the subject and rules out faces, logos and text', () => {
    const prompts = COVER_STYLES.map((style) => coverPrompt(style, 'A steaming hot pot on a low table'));
    expect(new Set(prompts).size).toBe(3);
    for (const prompt of prompts) {
      expect(prompt).toContain('A steaming hot pot on a low table');
      expect(prompt.toLowerCase()).toContain('no text');
      expect(prompt.toLowerCase()).toContain('no logos');
      expect(prompt.toLowerCase()).toContain('no faces');
      expect(prompt.toLowerCase()).toContain('muted');
    }
    expect(coverPrompt('painting', 'x').toLowerCase()).toContain('oil painting');
    expect(coverPrompt('print', 'x').toLowerCase()).toContain('poster');
    expect(coverPrompt('sketch', 'x').toLowerCase()).toContain('ink');
  });

  it('caps generations at ten a day and paints four on request', () => {
    expect(COVER_DAILY_LIMIT).toBe(10);
    expect(COVER_ALTERNATES).toBe(4);
    expect(COVER_LIMIT_MESSAGE).toContain('10');
  });

  it('stores a cover under its owner and its Area', () => {
    expect(coverPath('user-1', 'area-1', 'abc')).toBe('user-1/area-1/abc.jpg');
  });
});

describe('normalizeCoverPick', () => {
  it('keeps a usable subject, a known style and a focus', () => {
    expect(normalizeCoverPick({ subject: '  A paper lantern over a night market ', style: 'print', focus: 'center top' }, null)).toEqual({
      subject: 'A paper lantern over a night market',
      style: 'print',
      focus: 'center top',
    });
  });

  it('keeps the style the person chose, whatever the model says', () => {
    expect(normalizeCoverPick({ subject: 'A desk lamp', style: 'print', focus: 'left' }, 'sketch')?.style).toBe('sketch');
  });

  it('falls back to Painting and the centre, and refuses an empty subject', () => {
    expect(normalizeCoverPick({ subject: 'A desk lamp', style: 'crayon', focus: 'over there' }, null)).toEqual({ subject: 'A desk lamp', style: 'painting', focus: 'center' });
    expect(normalizeCoverPick({ subject: '  ' }, null)).toBeNull();
    expect(normalizeCoverPick('nope', null)).toBeNull();
  });

  it('asks the model for exactly those three answers', () => {
    expect(COVER_PICK_JSON_SCHEMA.required).toEqual(['subject', 'style', 'focus']);
    expect(COVER_PICK_JSON_SCHEMA.additionalProperties).toBe(false);
  });
});

describe('coverNote', () => {
  it('says what a plain cover is waiting for', () => {
    expect(coverNote({ count: 0, status: 'none', hasCover: false })).toBe('Cover comes with the first save');
    expect(coverNote({ count: 3, status: 'painting', hasCover: false })).toBe('Painting the cover');
    expect(coverNote({ count: 0, status: 'painting', hasCover: false })).toBe('Painting the cover');
  });

  it('says nothing over a picture, or when painting did not work', () => {
    expect(coverNote({ count: 3, status: 'ready', hasCover: true })).toBe('');
    expect(coverNote({ count: 3, status: 'painting', hasCover: true })).toBe('');
    expect(coverNote({ count: 3, status: 'failed', hasCover: false })).toBe('');
    expect(coverNote({ count: 3, status: 'none', hasCover: false })).toBe('');
  });
});
