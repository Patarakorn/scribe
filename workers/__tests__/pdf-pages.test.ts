// The PDF reader on a real file: the pages are counted, measured, read and drawn (PRD 7.4).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';

import { testPdfReader } from './helpers/pdf';

const fixture = (path: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`../../fixtures/${path}`, import.meta.url))));

describe('the PDF reader', () => {
  it('counts the pages and measures them in points', async () => {
    const doc = await testPdfReader.open(fixture('m7/pm-interview-guide.pdf'));
    try {
      expect(doc.pageCount).toBe(2);
      expect(doc.size(1)).toEqual({ width: 612, height: 792 });
    } finally {
      doc.close();
    }
  });

  it('reads the words of a page', async () => {
    const doc = await testPdfReader.open(fixture('m7/pm-interview-guide.pdf'));
    try {
      expect(doc.text(1)).toContain('PM Interview Guide');
    } finally {
      doc.close();
    }
  });

  it('draws a page as a JPEG whose longer side is the size asked for', async () => {
    const doc = await testPdfReader.open(fixture('m7/pm-interview-guide.pdf'));
    try {
      const page = await doc.render(1, 1600);
      expect(Math.max(page.width, page.height)).toBe(1600);
      expect([...page.bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
      const decoded = jpeg.decode(page.bytes, { useTArray: true });
      expect([decoded.width, decoded.height]).toEqual([page.width, page.height]);
      // Not a blank sheet: the page has dark ink on it somewhere.
      let dark = 0;
      for (let at = 0; at < decoded.data.length; at += 4) if (decoded.data[at] < 80) dark += 1;
      expect(dark).toBeGreaterThan(500);

      const thumb = await doc.render(1, 240);
      expect(Math.max(thumb.width, thumb.height)).toBe(240);
      expect(thumb.bytes.length).toBeLessThan(page.bytes.length);
    } finally {
      doc.close();
    }
  });

  it('refuses a page that is not there', async () => {
    const doc = await testPdfReader.open(fixture('m7/pm-interview-guide.pdf'));
    try {
      expect(() => doc.size(3)).toThrow(RangeError);
      await expect(doc.render(0, 240)).rejects.toThrow(RangeError);
    } finally {
      doc.close();
    }
  });

  it('refuses bytes that are not a PDF', async () => {
    await expect(testPdfReader.open(new TextEncoder().encode('not a pdf'))).rejects.toThrow();
  });
});
