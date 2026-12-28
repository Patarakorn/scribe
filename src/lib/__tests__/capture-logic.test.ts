import { CaptureRequest } from '@scribe/shared/capture';
import { describe, expect, it } from 'vitest';

import {
  CLIPBOARD_ROW,
  SOURCES,
  WARM_EVERY_MS,
  buildCreate,
  canSaveLink,
  canSaveText,
  captureName,
  draftFromLink,
  draftFromText,
  pickedType,
  rawName,
  shouldCloseSheet,
  shouldWarm,
  typeIcon,
} from '@/lib/capture-logic';

const TZ = 'America/New_York';
const AT = '2026-12-24T15:00:00.000Z';
const ID = '6f1c1f0a-3a55-4e1e-9d5e-0d2d1f6f7a11';

describe('the eight capture tiles', () => {
  it('are drawn in the board’s order, with its labels and hints', () => {
    expect(SOURCES.map((source) => [source.label, source.hint])).toEqual([
      ['Camera', ''],
      ['Photos', 'Screenshots'],
      ['Files', 'PDFs, slides'],
      ['Paste link', 'YouTube, web'],
      ['Note', 'Type it in'],
      ['Voice note', ''],
      ['Record', 'Lecture, meeting'],
      ['AI chat', 'Link, transcript'],
    ]);
  });

  it('everything works but the two recorders, which wait for M6', () => {
    expect(SOURCES.filter((source) => source.available).map((source) => source.key)).toEqual(['camera', 'photos', 'files', 'link', 'note', 'chat']);
  });
});

describe('typed captures', () => {
  it('Save is off until something is typed', () => {
    expect(canSaveText('')).toBe(false);
    expect(canSaveText('  \n ')).toBe(false);
    expect(canSaveText('milk')).toBe(true);
  });

  it('a note keeps its text word for word', () => {
    expect(draftFromText('note', '  Buy milk\n\nand eggs ')).toEqual({ type: 'note', text: 'Buy milk\n\nand eggs' });
    expect(draftFromText('chat', 'User: hi\nAssistant: hello')).toEqual({ type: 'chat', text: 'User: hi\nAssistant: hello' });
  });
});

describe('what a picked picture is', () => {
  it('a PNG is a screenshot, anything else is a photo', () => {
    expect(pickedType({ mimeType: 'image/png' })).toBe('screenshot');
    expect(pickedType({ fileName: 'IMG_2291.PNG' })).toBe('screenshot');
    expect(pickedType({ mimeType: 'image/jpeg', fileName: 'IMG_0001.JPG' })).toBe('photo');
    expect(pickedType({ mimeType: 'image/heic' })).toBe('photo');
    expect(pickedType({})).toBe('photo');
  });
});

describe('dragging the sheet', () => {
  it('closes past 110 pt, or on a quick flick down', () => {
    expect(shouldCloseSheet(111, 0)).toBe(true);
    expect(shouldCloseSheet(109, 0)).toBe(false);
    expect(shouldCloseSheet(30, 900)).toBe(true);
    expect(shouldCloseSheet(4, 900)).toBe(false);
    expect(shouldCloseSheet(0, -900)).toBe(false);
  });
});

describe('names', () => {
  it('a file keeps the name it came with; a camera photo gets one', () => {
    expect(captureName('screenshot', 'IMG_2291.PNG', AT, TZ)).toBe('IMG_2291.PNG');
    expect(captureName('photo', null, AT, TZ)).toBe('Photo Dec 24.jpg');
    expect(captureName('document', '  ', AT, TZ)).toBe('Document Dec 24.pdf');
  });

  it('the raw name on waiting and failed rows', () => {
    expect(rawName({ type: 'screenshot', original_name: 'IMG_2291.PNG', source_url: null, captured_at: AT }, TZ)).toBe('IMG_2291.PNG');
    expect(rawName({ type: 'note', original_name: null, source_url: null, captured_at: AT }, TZ)).toBe('Typed note, Dec 24');
    expect(rawName({ type: 'chat', original_name: null, source_url: 'https://chat.example/s/1', captured_at: AT }, TZ)).toBe('AI chat link, Dec 24');
    expect(rawName({ type: 'chat', original_name: null, source_url: null, captured_at: AT }, TZ)).toBe('AI chat transcript, Dec 24');
    expect(rawName({ type: 'photo', original_name: null, source_url: null, captured_at: AT }, TZ)).toBe('Photo, Dec 24');
  });

  it('the icon shown when a save has no picture', () => {
    expect(typeIcon('screenshot')).toBe('photo');
    expect(typeIcon('photo')).toBe('photo');
    expect(typeIcon('document')).toBe('file');
    expect(typeIcon('chat')).toBe('chat');
    expect(typeIcon('note')).toBe('note');
  });
});

describe('the request sent to capture', () => {
  it('a note', () => {
    const request = buildCreate({ id: ID, type: 'note', capturedAt: AT, timezone: TZ, text: 'Buy milk' }, null);
    expect(request).toEqual({ action: 'create', id: ID, captured_at: AT, timezone: TZ, type: 'note', text: 'Buy milk' });
    expect(CaptureRequest.safeParse(request).success).toBe(true);
  });

  it('a picture, with its small triage image, its batch and any Areas already picked', () => {
    const request = buildCreate(
      {
        id: ID,
        type: 'screenshot',
        capturedAt: AT,
        timezone: TZ,
        file: { uri: 'file:///o.jpg', name: 'IMG_1.PNG', mime: 'image/jpeg', bytes: 1234, width: 900, height: 1948 },
        batchId: '0b0d5b0e-7d5c-4a43-9c1a-51a4a8f6b001',
        areaIds: ['0b0d5b0e-7d5c-4a43-9c1a-51a4a8f6b002'],
      },
      'QUJD',
    );
    expect(request).toEqual({
      action: 'create',
      id: ID,
      captured_at: AT,
      timezone: TZ,
      type: 'screenshot',
      original: { name: 'IMG_1.PNG', mime: 'image/jpeg', bytes: 1234, width: 900, height: 1948 },
      triage_image: 'QUJD',
      batch_id: '0b0d5b0e-7d5c-4a43-9c1a-51a4a8f6b001',
      area_ids: ['0b0d5b0e-7d5c-4a43-9c1a-51a4a8f6b002'],
    });
    expect(CaptureRequest.safeParse(request).success).toBe(true);
  });

  it('never sends where the file sits on the phone', () => {
    const request = buildCreate(
      { id: ID, type: 'document', capturedAt: AT, timezone: TZ, file: { uri: 'file:///private/doc.pdf', name: 'a.pdf', mime: 'application/pdf', bytes: 10 } },
      null,
    );
    expect(JSON.stringify(request)).not.toContain('file://');
    expect(CaptureRequest.safeParse(request).success).toBe(true);
  });
});

describe('warming the capture function when the sheet opens', () => {
  it('warms the first time', () => {
    expect(shouldWarm(null, 1_000)).toBe(true);
  });

  it('does not warm again while the last warm-up is still fresh', () => {
    expect(shouldWarm(1_000, 1_000 + WARM_EVERY_MS - 1)).toBe(false);
  });

  it('warms again once the function may have gone idle', () => {
    expect(shouldWarm(1_000, 1_000 + WARM_EVERY_MS)).toBe(true);
  });
});

describe('pasting a link', () => {
  it('Save waits for something that is a link', () => {
    expect(canSaveLink('')).toBe(false);
    expect(canSaveLink('   ')).toBe(false);
    expect(canSaveLink('https://')).toBe(false);
    expect(canSaveLink('remember the milk')).toBe(false);
    expect(canSaveLink('youtube.com/watch?v=ev4lsABC123')).toBe(true);
    expect(canSaveLink(' https://learninglab.example/spaced-repetition ')).toBe(true);
  });

  it('the address decides what the save is, and who shared it is dropped from it', () => {
    expect(draftFromLink(' https://www.youtube.com/watch?v=ev4lsABC123&utm_source=share ')).toEqual({ type: 'video', url: 'https://www.youtube.com/watch?v=ev4lsABC123' });
    expect(draftFromLink('https://www.instagram.com/reel/C8onigiri/?igsh=abc')).toEqual({ type: 'reel', url: 'https://www.instagram.com/reel/C8onigiri/' });
    expect(draftFromLink('https://www.tiktok.com/@mobility.min/video/7391000000000000000')?.type).toBe('video');
    expect(draftFromLink('learninglab.example/spaced-repetition')).toEqual({ type: 'article', url: 'https://learninglab.example/spaced-repetition' });
    expect(draftFromLink('https://chatgpt.com/share/6761-abcd')?.type).toBe('chat');
  });

  it('finds the link in what another app put on the clipboard', () => {
    expect(draftFromLink('Six counters worth the wait https://www.instagram.com/reel/C8onigiri/ via Instagram')).toEqual({ type: 'reel', url: 'https://www.instagram.com/reel/C8onigiri/' });
    expect(draftFromLink('no link in here')).toBeNull();
    expect(draftFromLink('file:///etc/hosts')).toBeNull();
  });

  it('is sent as a link, which the server accepts', () => {
    const request = buildCreate({ id: ID, type: 'video', capturedAt: AT, timezone: TZ, url: 'https://www.youtube.com/watch?v=ev4lsABC123' }, null);
    expect(request).toMatchObject({ action: 'create', type: 'video', url: 'https://www.youtube.com/watch?v=ev4lsABC123' });
    expect(request.text).toBeUndefined();
    expect(CaptureRequest.safeParse(request).success).toBe(true);
  });

  it('the clipboard row says what it does without showing the address', () => {
    expect(CLIPBOARD_ROW).toEqual({ title: 'Paste link', caption: 'Link on your clipboard' });
  });

  it('a link that has no title yet is called by its address', () => {
    const row = { original_name: null, captured_at: AT };
    expect(rawName({ ...row, type: 'video', source_url: 'https://www.youtube.com/watch?v=ev4lsABC123' }, TZ)).toBe('youtube.com/watch?v=ev4lsABC123');
    expect(rawName({ ...row, type: 'article', source_url: 'https://learninglab.example/a/very/long/path/that/keeps/going/and/going' }, TZ)).toBe('learninglab.example/a/very/long/path/that/k…');
    expect(rawName({ ...row, type: 'reel', source_url: null }, TZ)).toBe('Reel, Dec 24');
    expect(rawName({ ...row, type: 'chat', source_url: 'https://chatgpt.com/share/6761-abcd' }, TZ)).toBe('AI chat link, Dec 24');
    expect(typeIcon('video')).toBe('video');
  });
});
