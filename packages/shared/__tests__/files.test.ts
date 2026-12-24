import { describe, expect, it } from 'vitest';

import { AREA_FILTERS, areaFilterLabel, areaFilterOf, FILE_KINDS, fileKind, fileKindLabel, fileMeta, filesCount, rowMetaLine, storedName } from '../src/files';
import { ITEM_TYPES } from '../src/items';

const at = '2026-12-18T17:00:00.000Z';
const tz = 'America/New_York';

describe('Files kinds (PRD 6.11)', () => {
  it('lists the six kinds in the order the screen shows them', () => {
    expect(FILE_KINDS.map(fileKindLabel)).toEqual(['Images', 'Links', 'Documents', 'Recordings', 'AI chats', 'Notes']);
  });

  it('puts every type of save under one kind', () => {
    expect(Object.fromEntries(ITEM_TYPES.map((type) => [type, fileKind(type)]))).toEqual({
      reel: 'links',
      video: 'links',
      article: 'links',
      screenshot: 'images',
      photo: 'images',
      document: 'documents',
      chat: 'chats',
      recording: 'recordings',
      note: 'notes',
    });
  });
});

describe('Area filter chips (PRD 6.4)', () => {
  it('lists the chips in order, All first', () => {
    expect(AREA_FILTERS.map(areaFilterLabel)).toEqual(['All', 'Videos', 'Screenshots', 'Documents', 'Chats', 'Recordings']);
  });

  it('puts every type of save under one chip', () => {
    expect(Object.fromEntries(ITEM_TYPES.map((type) => [type, areaFilterOf(type)]))).toEqual({
      reel: 'videos',
      video: 'videos',
      screenshot: 'screenshots',
      photo: 'screenshots',
      document: 'documents',
      note: 'documents',
      article: 'documents',
      chat: 'chats',
      recording: 'recordings',
    });
  });
});

describe('storedName', () => {
  const base = { original_name: null, source_url: null, captured_at: at };
  it('keeps the name the file came with', () => {
    expect(storedName({ ...base, type: 'screenshot', original_name: ' IMG_2231.PNG ' }, tz)).toBe('IMG_2231.PNG');
    expect(storedName({ ...base, type: 'document', original_name: 'Lease.pdf' }, tz)).toBe('Lease.pdf');
  });

  it('names what has no file after what it is and the day it was saved', () => {
    expect(storedName({ ...base, type: 'note' }, tz)).toBe('Typed note, Dec 18');
    expect(storedName({ ...base, type: 'chat' }, tz)).toBe('AI chat transcript, Dec 18');
    expect(storedName({ ...base, type: 'chat', source_url: 'https://chat.example/share/1' }, tz)).toBe('AI chat link, Dec 18');
    expect(storedName({ ...base, type: 'recording' }, tz)).toBe('Recording Dec 18');
    expect(storedName({ ...base, type: 'photo' }, tz)).toBe('Photo, Dec 18');
    // With no file name, a save that has been read goes by its title, as the design's Files does.
    expect(storedName({ ...base, type: 'reel', title: ' Tsukemen, explained ' }, tz)).toBe('Tsukemen, explained');
    expect(storedName({ ...base, type: 'recording', title: 'Lecture 14' }, tz)).toBe('Recording Dec 18');
  });

  it('dates in the person’s own time zone', () => {
    expect(storedName({ ...base, type: 'note', captured_at: '2026-12-19T02:30:00.000Z' }, tz)).toBe('Typed note, Dec 18');
  });
});

describe('row captions', () => {
  it('writes a row in an Area as type and day', () => {
    expect(rowMetaLine({ type: 'screenshot', captured_at: at }, tz)).toBe('Screenshot · Dec 18');
    expect(rowMetaLine({ type: 'chat', captured_at: at }, tz)).toBe('Chat · Dec 18');
  });

  it('writes a row in Files with the Areas it is in', () => {
    expect(fileMeta({ type: 'screenshot', captured_at: at }, ['Fun'], tz)).toBe('Screenshot · Dec 18 · in Fun');
    expect(fileMeta({ type: 'reel', captured_at: at }, ['Travel', 'Fun'], tz)).toBe('Reel · Dec 18 · in Travel, Fun');
    expect(fileMeta({ type: 'note', captured_at: at }, [], tz)).toBe('Note · Dec 18');
  });

  it('counts files in words', () => {
    expect(filesCount(0)).toBe('0 files');
    expect(filesCount(1)).toBe('1 file');
    expect(filesCount(35)).toBe('35 files');
  });
});
