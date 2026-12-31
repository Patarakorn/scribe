import { describe, expect, it } from 'vitest';

import { CaptureRequest, MAX_CONTEXT_NOTE_CHARS, MAX_ORIGINAL_BYTES, MAX_TEXT_CHARS, MAX_TRIAGE_IMAGE_CHARS, storagePaths } from '../src/capture';

const id = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const base = { action: 'create', id, captured_at: '2026-12-24T10:00:00.000Z', timezone: 'America/New_York' } as const;
const image = { name: 'Screenshot Dec 24.jpg', mime: 'image/jpeg', bytes: 400_000, width: 900, height: 1948 };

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

describe('links', () => {
  const link = { ...base, type: 'video', url: 'https://www.youtube.com/watch?v=ev4lsABC123' };

  it('accepts a link as a reel, a video, an article or a chat', () => {
    expect(CaptureRequest.safeParse(link).success).toBe(true);
    expect(CaptureRequest.safeParse({ ...base, type: 'reel', url: 'https://www.instagram.com/reel/C8onigiri/' }).success).toBe(true);
    expect(CaptureRequest.safeParse({ ...base, type: 'article', url: 'https://learninglab.example/spaced-repetition' }).success).toBe(true);
    expect(CaptureRequest.safeParse({ ...base, type: 'chat', url: 'https://chatgpt.com/share/6761-abcd' }).success).toBe(true);
    expect(CaptureRequest.safeParse({ ...link, text: 'For the agents project', area_ids: [id] }).success).toBe(true);
  });

  it('refuses a link save without a web link', () => {
    expect(CaptureRequest.safeParse({ ...base, type: 'video' }).success).toBe(false);
    expect(CaptureRequest.safeParse({ ...base, type: 'reel', text: 'https://www.instagram.com/reel/C8onigiri/' }).success).toBe(false);
    expect(CaptureRequest.safeParse({ ...link, url: 'javascript:alert(1)' }).success).toBe(false);
    expect(CaptureRequest.safeParse({ ...link, url: 'ftp://example.com/a' }).success).toBe(false);
    expect(CaptureRequest.safeParse({ ...link, url: `https://example.com/${'a'.repeat(2100)}` }).success).toBe(false);
    expect(CaptureRequest.safeParse({ ...base, type: 'note', text: 'A note', url: 'https://example.com/' }).success).toBe(false);
  });

  it('keeps the words sent with a link to the length of a context note', () => {
    expect(CaptureRequest.safeParse({ ...link, text: 'x'.repeat(MAX_CONTEXT_NOTE_CHARS) }).success).toBe(true);
    expect(CaptureRequest.safeParse({ ...link, text: 'x'.repeat(MAX_CONTEXT_NOTE_CHARS + 1) }).success).toBe(false);
    // A pasted conversation is not a note about a link, and may be long.
    expect(CaptureRequest.safeParse({ ...base, type: 'chat', text: 'x'.repeat(MAX_CONTEXT_NOTE_CHARS + 1) }).success).toBe(true);
  });

  it('accepts the share card settling its save: Areas and a note', () => {
    expect(CaptureRequest.safeParse({ action: 'share_settle', id, area_ids: [id], note: 'For the Tokyo trip' }).success).toBe(true);
    expect(CaptureRequest.safeParse({ action: 'share_settle', id, area_ids: [], note: null }).success).toBe(true);
    // Five since M17, when More… lets the card choose beyond its suggestions; three before.
    expect(CaptureRequest.safeParse({ action: 'share_settle', id, area_ids: [id, id, id, id, id], note: null }).success).toBe(true);
    expect(CaptureRequest.safeParse({ action: 'share_settle', id, area_ids: [id, id, id, id, id, id], note: null }).success).toBe(false);
    // A new Area named on the card (M17): a name an Area may have, and one emoji.
    expect(CaptureRequest.safeParse({ action: 'share_settle', id, area_ids: [], note: null, new_area_name: 'Tokyo trip', new_area_emoji: '🗼' }).success).toBe(true);
    expect(CaptureRequest.safeParse({ action: 'share_settle', id, area_ids: [], note: null, new_area_name: '   ' }).success).toBe(false);
    expect(CaptureRequest.safeParse({ action: 'share_settle', id, area_ids: [], note: null, new_area_name: 'x'.repeat(61) }).success).toBe(false);
    expect(CaptureRequest.safeParse({ action: 'share_settle', id, area_ids: [], note: null, new_area_name: 'Trip', new_area_emoji: 'two words' }).success).toBe(false);
    expect(CaptureRequest.safeParse({ action: 'share_cancel', id }).success).toBe(true);
    expect(CaptureRequest.safeParse({ action: 'share_cancel', id: 'nope' }).success).toBe(false);
    expect(CaptureRequest.safeParse({ action: 'share_settle', id, area_ids: ['nope'], note: null }).success).toBe(false);
    expect(CaptureRequest.safeParse({ action: 'share_settle', id, area_ids: [], note: 'x'.repeat(MAX_CONTEXT_NOTE_CHARS + 1) }).success).toBe(false);
  });
});
