// M15: what the share card leaves for Scribe when it is given a picture and cannot send it itself.
import { CaptureRequest, MAX_THUMB_CHARS } from '@scribe/shared/capture';
import { describe, expect, it } from 'vitest';

import type { CaptureFile } from '@/lib/capture-logic';
import { entryFromSharedImage, parseShared, parseSharedImage, parseSharedLink, SHARE_INBOX_FOLDER, SHARE_OUTBOX_FOLDER } from '@/lib/share-logic';

const USER = '11111111-1111-4111-8111-111111111111';
const SAVE = '55555555-5555-4555-8555-555555555555';
const BATCH = '66666666-6666-4666-8666-666666666666';
const TRAVEL = '33333333-3333-4333-8333-333333333333';

const kept = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ v: 1, kind: 'image', id: SAVE, user_id: USER, file: `${SAVE}.jpg`, name: 'IMG_0412.jpg', type: 'photo', captured_at: '2026-12-30T09:00:00+09:00', timezone: 'Asia/Tokyo', area_ids: [TRAVEL], note: ' for March ', ...over });

describe('a picture the share card kept', () => {
  it('is read back with its Areas, its note and where its file is', () => {
    expect(parseSharedImage(kept())).toEqual({ id: SAVE, userId: USER, file: `${SAVE}.jpg`, name: 'IMG_0412.jpg', type: 'photo', capturedAt: '2026-12-30T00:00:00.000Z', timezone: 'Asia/Tokyo', areaIds: [TRAVEL], note: 'for March', batchId: null });
  });

  it('keeps the batch it was shared in, so several pictures stay together in Files', () => {
    expect(parseSharedImage(kept({ batch_id: BATCH }))?.batchId).toBe(BATCH);
    expect(parseSharedImage(kept({ batch_id: 'nope' }))?.batchId).toBeNull();
  });

  it('is a photo unless the card said it is a screenshot', () => {
    expect(parseSharedImage(kept({ type: 'screenshot' }))?.type).toBe('screenshot');
    expect(parseSharedImage(kept({ type: 'document' }))?.type).toBe('photo');
    expect(parseSharedImage(kept({ type: undefined }))?.type).toBe('photo');
  });

  it('has a name even when the app it came from gave none', () => {
    expect(parseSharedImage(kept({ name: '' }))?.name).toBe(`${SAVE}.jpg`);
    expect(parseSharedImage(kept({ name: '../../x/Beach day.jpg' }))?.name).toBe('Beach day.jpg');
  });

  it('names the JPEG beside it and nothing else', () => {
    for (const file of [`../${SAVE}.jpg`, `${BATCH}.jpg`, `${SAVE}.png`, `${SAVE}.json`, `/x/${SAVE}.jpg`, '', undefined]) {
      expect(parseSharedImage(kept({ file })), String(file)).toBeNull();
    }
  });

  it('is refused when it is damaged, a link, or from another version', () => {
    for (const text of ['', 'not json', kept({ v: 2 }), kept({ kind: 'link' }), kept({ kind: undefined }), kept({ id: 'x' }), kept({ user_id: 'x' }), kept({ captured_at: 'then' })]) {
      expect(parseSharedImage(text), text.slice(0, 40)).toBeNull();
    }
  });

  it('keeps at most five Areas (three before M17) and a note no longer than a context note', () => {
    const areas = Array.from({ length: 6 }, (_, index) => `${String(index).padStart(8, '0')}-0000-4000-8000-000000000000`);
    expect(parseSharedImage(kept({ area_ids: [...areas, 'nope'] }))?.areaIds).toHaveLength(5);
    expect(parseSharedImage(kept({ note: 'x'.repeat(5000) }))?.note).toHaveLength(4000);
    expect(parseSharedImage(kept({ note: '  ' }))?.note).toBeNull();
  });

  it('says when the card’s Cancel was pressed, and carries a new Area named on it (M17)', () => {
    expect(parseSharedImage(kept({ cancelled: true }))?.cancelled).toBe(true);
    expect(parseSharedImage(kept())).not.toHaveProperty('cancelled');
    expect(parseSharedImage(kept({ new_area_name: 'Beach' }))?.newArea).toEqual({ name: 'Beach', emoji: '📁' });
  });
});

describe('what the share card kept, link or picture', () => {
  const link = JSON.stringify({ v: 1, id: SAVE, user_id: USER, url: 'https://www.instagram.com/reel/C8onigiri/', captured_at: '2026-12-28T09:00:00Z', timezone: 'Asia/Tokyo', area_ids: [], note: null });

  it('is told apart by its kind; a file with none is a link, as before M15', () => {
    expect(parseShared(link)).toEqual({ kind: 'link', link: parseSharedLink(link) });
    expect(parseShared(kept())).toEqual({ kind: 'image', image: parseSharedImage(kept()) });
  });

  it('is nothing when it is neither', () => {
    expect(parseShared('{}')).toBeNull();
    expect(parseShared(kept({ file: 'x' }))).toBeNull();
    expect(parseShared(null)).toBeNull();
  });

  it('lives in the outbox; pictures handed over to be written about live in the inbox', () => {
    expect(SHARE_OUTBOX_FOLDER).toBe('outbox');
    expect(SHARE_INBOX_FOLDER).toBe('inbox');
  });
});

describe('a kept picture in Scribe’s own outbox', () => {
  const file: CaptureFile = { uri: 'file:///captures/x/original.jpg', name: 'IMG_0412.jpg', mime: 'image/jpeg', bytes: 123_456, width: 1536, height: 2048, thumbUri: 'file:///thumbs/x.jpg', triageUri: 'file:///captures/x/triage.jpg' };

  it('is sent like a photo picked in the app, with the Areas and the note chosen on the card', () => {
    const entry = entryFromSharedImage(parseSharedImage(kept({ batch_id: BATCH }))!, file, true);
    expect(entry).toMatchObject({ id: SAVE, type: 'photo', capturedAt: '2026-12-30T00:00:00.000Z', timezone: 'Asia/Tokyo', file, areaIds: [TRAVEL], note: 'for March', batchId: BATCH, created: false, uploaded: false, confirmed: false, waiting: false });
  });

  it('leaves the Areas to Scribe when none were picked, and has no note when none was typed', () => {
    const entry = entryFromSharedImage(parseSharedImage(kept({ area_ids: [], note: null }))!, file, false);
    expect(entry.areaIds).toBeUndefined();
    expect(entry.note).toBeUndefined();
    expect(entry.batchId).toBeUndefined();
    expect(entry.waiting).toBe(true);
  });

  it('is a promise the day’s limit cannot break: the card said “Saved on this iPhone”', () => {
    expect(entryFromSharedImage(parseSharedImage(kept())!, file, true).promised).toBe(true);
  });
});

describe('the create request the share card sends for a picture', () => {
  const base = {
    action: 'create',
    id: SAVE,
    captured_at: '2026-12-30T00:00:00.000Z',
    timezone: 'Asia/Tokyo',
    type: 'photo',
    original: { name: 'IMG_0412.jpg', mime: 'image/jpeg', bytes: 123_456, width: 1536, height: 2048 },
  };

  it('may carry the thumbnail, since the card has no session to upload it with', () => {
    expect(CaptureRequest.safeParse({ ...base, thumb: 'QUJDRA==' }).success).toBe(true);
    expect(CaptureRequest.safeParse(base).success).toBe(true);
  });

  it('carries a thumbnail only with a picture, only as base64, and only a small one', () => {
    expect(CaptureRequest.safeParse({ ...base, thumb: 'not base64!' }).success).toBe(false);
    expect(CaptureRequest.safeParse({ ...base, thumb: 'A'.repeat(MAX_THUMB_CHARS + 4) }).success).toBe(false);
    expect(CaptureRequest.safeParse({ ...base, thumb: 'A'.repeat(MAX_THUMB_CHARS) }).success).toBe(true);
    expect(CaptureRequest.safeParse({ action: 'create', id: SAVE, captured_at: base.captured_at, timezone: 'UTC', type: 'note', text: 'hello', thumb: 'QUJDRA==' }).success).toBe(false);
    expect(CaptureRequest.safeParse({ ...base, type: 'document', original: { name: 'a.pdf', mime: 'application/pdf', bytes: 10 }, thumb: 'QUJDRA==' }).success).toBe(false);
    expect(CaptureRequest.safeParse({ action: 'create', id: SAVE, captured_at: base.captured_at, timezone: 'UTC', type: 'article', url: 'https://example.com/a', thumb: 'QUJDRA==' }).success).toBe(false);
  });
});
