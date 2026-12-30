import { describe, expect, it } from 'vitest';

import { endsLikeJpeg, jpegSize, smallJpeg, startsLikeJpeg } from '../src/jpeg';

const bytes = (base64: string) => Uint8Array.from(Buffer.from(base64, 'base64'));
/** A real JPEG, 16 by 24 pixels, as an encoder writes one (JFIF header, two tables, one frame). */
export const TINY_JPEG =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAYABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCSiiivBPbCiiigD//Z';

describe('what a JPEG says about itself', () => {
  it('gives the size a real JPEG declares', () => {
    expect(jpegSize(bytes(TINY_JPEG))).toEqual({ width: 16, height: 24 });
    expect(startsLikeJpeg(bytes(TINY_JPEG))).toBe(true);
  });

  it('reads past bytes added after the picture, and past fill bytes before a marker', () => {
    const padded = new Uint8Array([...bytes(TINY_JPEG), ...new Uint8Array(500)]);
    expect(jpegSize(padded)).toEqual({ width: 16, height: 24 });
    const real = bytes(TINY_JPEG);
    const filled = new Uint8Array([real[0], real[1], 0xff, 0xff, ...real.slice(2)]);
    expect(jpegSize(filled)).toEqual({ width: 16, height: 24 });
  });

  it('is nothing for what is not a JPEG', () => {
    for (const text of ['', 'abc', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', '%PDF-1.7 not a picture', 'A'.repeat(4000)]) {
      const data = new TextEncoder().encode(text);
      expect(jpegSize(data), text.slice(0, 12)).toBeNull();
      expect(startsLikeJpeg(data), text.slice(0, 12)).toBe(false);
    }
    // A PNG and a HEIC, by how they begin.
    expect(jpegSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]))).toBeNull();
    expect(jpegSize(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]))).toBeNull();
  });

  it('is nothing for bytes that only begin like a JPEG', () => {
    const real = bytes(TINY_JPEG);
    // The three first bytes and then text: it starts like one, and declares no picture.
    const fake = new Uint8Array([0xff, 0xd8, 0xff, ...new TextEncoder().encode('e0 and then whatever anyone likes')]);
    expect(startsLikeJpeg(fake)).toBe(true);
    expect(jpegSize(fake)).toBeNull();
    // Cut off before its frame header.
    expect(jpegSize(real.slice(0, 100))).toBeNull();
    expect(jpegSize(real.slice(0, 3))).toBeNull();
    // Straight to its end, or to its data, with no frame header.
    expect(jpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
    expect(jpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 8, 1, 2, 3, 4, 5, 6]))).toBeNull();
    // A segment that says it is shorter than its own length field.
    expect(jpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1, 0, 0]))).toBeNull();
  });

  it('is nothing for a frame that declares no size', () => {
    const real = bytes(TINY_JPEG);
    const frame = real.findIndex((byte, index) => byte === 0xff && real[index + 1] === 0xc0);
    expect(frame).toBeGreaterThan(0);
    const flat = real.slice();
    flat[frame + 5] = 0;
    flat[frame + 6] = 0;
    expect(jpegSize(flat)).toBeNull();
  });

  it('knows a JPEG that ends where a JPEG ends', () => {
    const real = bytes(TINY_JPEG);
    expect(endsLikeJpeg(real)).toBe(true);
    expect(endsLikeJpeg(real.slice(0, real.length - 1))).toBe(false);
    expect(endsLikeJpeg(new Uint8Array([...real, ...new TextEncoder().encode('<script>')]))).toBe(false);
    expect(endsLikeJpeg(new Uint8Array([0xff]))).toBe(false);
  });

  it('takes as a small JPEG only a whole one whose sides are within the bound', () => {
    const real = bytes(TINY_JPEG);
    expect(smallJpeg(real, 24)).toBe(true);
    // 24 pixels tall: one too many for a bound of 23.
    expect(smallJpeg(real, 23)).toBe(false);
    expect(smallJpeg(real.slice(0, 600), 512)).toBe(false);
    expect(smallJpeg(new Uint8Array([...real, 0x41]), 512)).toBe(false);
    expect(smallJpeg(new TextEncoder().encode('EVILTHUMB'.repeat(40)), 512)).toBe(false);
    expect(smallJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), 512)).toBe(false);
  });
});
