import { describe, expect, it } from 'vitest';

import { CaptureRequest, MAX_ORIGINAL_BYTES, MAX_TEXT_CHARS, MAX_TRIAGE_IMAGE_CHARS, storagePaths } from '../src/capture';

const id = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const base = { action: 'create', id, captured_at: '2026-12-24T10:00:00.000Z', timezone: 'America/New_York' } as const;
const image = { name: 'Screenshot Dec 24.jpg', mime: 'image/jpeg', bytes: 400_000, width: 1170, height: 2532 };

describe('CaptureRequest', () => {
  it('accepts a note with text', () => {
    expect(CaptureRequest.safeParse({ ...base, type: 'note', text: 'Hot pot Saturday' }).success).toBe(true);
  });

  it('refuses a note or chat without text', () => {
    expect(CaptureRequest.safeParse({ ...base, type: 'note' }).success).toBe(false);
    expect(CaptureRequest.safeParse({ ...base, type: 'chat', text: '   ' }).success).toBe(false);
  });

  it('accepts a screenshot with its file details and a small triage image', () => {
    const parsed = CaptureRequest.safeParse({ ...base, type: 'screenshot', original: image, triage_image: 'AAAA', batch_id: id });
    expect(parsed.success).toBe(true);
  });

  it('refuses an image without file details, with the wrong format, or over 25 MB', () => {
    expect(CaptureRequest.safeParse({ ...base, type: 'photo' }).success).toBe(false);
    expect(CaptureRequest.safeParse({ ...base, type: 'photo', original: { ...image, mime: 'image/gif' } }).success).toBe(false);
    expect(CaptureRequest.safeParse({ ...base, type: 'photo', original: { ...image, bytes: MAX_ORIGINAL_BYTES + 1 } }).success).toBe(false);
  });

  it('accepts a PDF as a document, and only a PDF', () => {
    const pdf = { name: 'Lecture 14 slides.pdf', mime: 'application/pdf', bytes: 2_000_000 };
    expect(CaptureRequest.safeParse({ ...base, type: 'document', original: pdf }).success).toBe(true);
    expect(CaptureRequest.safeParse({ ...base, type: 'document', original: image }).success).toBe(false);
  });

  it('refuses oversized text and triage images, and unknown types', () => {
    expect(CaptureRequest.safeParse({ ...base, type: 'note', text: 'x'.repeat(MAX_TEXT_CHARS + 1) }).success).toBe(false);
    expect(
      CaptureRequest.safeParse({ ...base, type: 'photo', original: image, triage_image: 'A'.repeat(MAX_TRIAGE_IMAGE_CHARS + 1) }).success,
    ).toBe(false);
    expect(CaptureRequest.safeParse({ ...base, type: 'recording', text: 'x' }).success).toBe(false);
  });

  it('accepts uploaded and retry with just the id', () => {
    expect(CaptureRequest.safeParse({ action: 'uploaded', id }).success).toBe(true);
    expect(CaptureRequest.safeParse({ action: 'retry', id }).success).toBe(true);
    expect(CaptureRequest.safeParse({ action: 'retry', id: 'nope' }).success).toBe(false);
    expect(CaptureRequest.safeParse({ action: 'delete', id }).success).toBe(false);
  });
});

describe('storagePaths', () => {
  it('puts every file under the owner’s folder, then the save', () => {
    expect(storagePaths('user-1', id, 'image/jpeg')).toEqual({
      original: `user-1/${id}/original.jpg`,
      thumb: `user-1/${id}/thumb.jpg`,
    });
    expect(storagePaths('user-1', id, 'application/pdf')).toEqual({ original: `user-1/${id}/original.pdf`, thumb: null });
  });
});
