import { describe, expect, it } from 'vitest';

import {
  areasStillToFile,
  classifyFailure,
  isComplete,
  isHeld,
  markStep,
  newEntry,
  parseOutbox,
  reconnectMessage,
  retryDelay,
  serializeOutbox,
  stepsFor,
  waitingCount,
  type OutboxEntry,
} from '@/lib/outbox-logic';

const TZ = 'America/New_York';
const AT = '2026-12-24T15:00:00.000Z';
const FILE = { uri: 'file:///o.jpg', name: 'IMG_1.PNG', mime: 'image/jpeg' as const, bytes: 1234, width: 900, height: 1948, thumbUri: 'file:///t.jpg', triageUri: 'file:///s.jpg' };

const note = (over: Partial<OutboxEntry> = {}): OutboxEntry => ({ ...newEntry({ id: 'n1', type: 'note', capturedAt: AT, timezone: TZ, text: 'Buy milk' }, true), ...over });
const shot = (over: Partial<OutboxEntry> = {}): OutboxEntry => ({ ...newEntry({ id: 's1', type: 'screenshot', capturedAt: AT, timezone: TZ, file: FILE }, true), ...over });

describe('a new capture in the outbox', () => {
  it('starts with nothing sent', () => {
    expect(note()).toMatchObject({ id: 'n1', created: false, uploaded: false, confirmed: false, attempts: 0, waiting: false });
  });

  it('waits when the phone is offline', () => {
    expect(newEntry({ id: 'n1', type: 'note', capturedAt: AT, timezone: TZ, text: 'x' }, false).waiting).toBe(true);
  });
});

describe('what to send next', () => {
  it('a note only needs to be created', () => {
    expect(stepsFor(note())).toEqual(['create']);
    expect(stepsFor(note({ created: true }))).toEqual([]);
    expect(isComplete(note({ created: true }))).toBe(true);
  });

  it('a picture is created and uploaded side by side, then confirmed', () => {
    expect(stepsFor(shot())).toEqual(['create', 'upload']);
    expect(stepsFor(shot({ created: true }))).toEqual(['upload']);
    expect(stepsFor(shot({ uploaded: true }))).toEqual(['create']);
    expect(stepsFor(shot({ created: true, uploaded: true }))).toEqual(['confirm']);
    expect(stepsFor(shot({ created: true, uploaded: true, confirmed: true }))).toEqual([]);
    expect(isComplete(shot({ created: true, uploaded: true }))).toBe(false);
    expect(isComplete(shot({ created: true, uploaded: true, confirmed: true }))).toBe(true);
  });
});

describe('recording what happened', () => {
  it('a step that worked is remembered, and the entry stops waiting', () => {
    const next = markStep(shot({ waiting: true, attempts: 2 }), 'create', 'ok');
    expect(next).toMatchObject({ created: true, waiting: false, attempts: 0 });
    expect(markStep(next!, 'upload', 'ok')).toMatchObject({ created: true, uploaded: true });
    expect(markStep(shot({ created: true, uploaded: true }), 'confirm', 'ok')).toMatchObject({ confirmed: true });
  });

  it('no connection: the capture is kept and waits', () => {
    expect(markStep(note(), 'create', 'offline')).toMatchObject({ created: false, waiting: true, attempts: 0 });
  });

  it('a server hiccup: kept, and tried again later', () => {
    expect(markStep(note({ attempts: 1 }), 'create', 'retry')).toMatchObject({ created: false, waiting: false, attempts: 2 });
  });

  it('refused for good: the capture is dropped', () => {
    expect(markStep(note(), 'create', 'reject')).toBeNull();
  });
});

describe('telling failures apart', () => {
  it('no answer at all means offline', () => {
    expect(classifyFailure(null)).toBe('offline');
  });

  it('the server being busy or the session being refreshed is worth another try', () => {
    for (const status of [401, 408, 425, 429, 500, 502, 503, 504]) expect(classifyFailure(status)).toBe('retry');
  });

  it('a request the server will never accept is not sent again', () => {
    for (const status of [400, 403, 404, 409, 413, 422]) expect(classifyFailure(status)).toBe('reject');
  });
});

describe('waiting between tries', () => {
  it('doubles from two seconds and stops growing at a minute', () => {
    expect(retryDelay(1)).toBe(2000);
    expect(retryDelay(2)).toBe(4000);
    expect(retryDelay(3)).toBe(8000);
    expect(retryDelay(10)).toBe(60_000);
  });
});

describe('coming back online', () => {
  it('counts what is waiting', () => {
    expect(waitingCount([note({ waiting: true }), shot(), shot({ id: 's2', waiting: true })])).toBe(2);
  });

  it('says so in the board’s words', () => {
    expect(reconnectMessage(0)).toBeNull();
    expect(reconnectMessage(1)).toBe('Back online. Sending 1 save');
    expect(reconnectMessage(3)).toBe('Back online. Sending 3 saves');
  });
});

describe('keeping the outbox across restarts', () => {
  it('reads back what it wrote', () => {
    const entries = [note({ waiting: true }), shot({ created: true, batchId: 'b1', areaIds: ['a1'] })];
    expect(parseOutbox(serializeOutbox(entries))).toEqual(entries);
  });

  it('an empty or damaged store is an empty outbox, not a crash', () => {
    expect(parseOutbox(null)).toEqual([]);
    expect(parseOutbox('')).toEqual([]);
    expect(parseOutbox('{not json')).toEqual([]);
    expect(parseOutbox('{"a":1}')).toEqual([]);
  });

  it('drops entries it cannot understand and keeps the rest', () => {
    const stored = JSON.stringify([note(), { id: 5 }, null, { ...shot(), type: 'reel' }]);
    expect(parseOutbox(stored).map((entry) => entry.id)).toEqual(['n1']);
  });
});

describe('a link in the outbox', () => {
  const link = (over: Partial<OutboxEntry> = {}): OutboxEntry => ({ ...newEntry({ id: 'l1', type: 'video', capturedAt: AT, timezone: TZ, url: 'https://www.youtube.com/watch?v=ev4lsABC123' }, true), ...over });

  it('is one request: there is no file to upload or confirm', () => {
    expect(stepsFor(link())).toEqual(['create']);
    expect(isComplete(link({ created: true }))).toBe(true);
  });

  it('waits offline and survives a restart like any other capture', () => {
    const waiting = link({ waiting: true, note: 'For the harness talk' });
    expect(parseOutbox(serializeOutbox([waiting]))).toEqual([waiting]);
  });

  it('is dropped when it has lost its address', () => {
    const { url: _url, ...broken } = link();
    expect(parseOutbox(JSON.stringify([broken, { ...link(), id: 'l2', url: 7 }, link({ id: 'l3' })])).map((entry) => entry.id)).toEqual(['l3']);
  });
});

describe('a capture the server already had', () => {
  const A = '33333333-3333-4333-8333-333333333333';
  const B = '44444444-4444-4444-8444-444444444444';
  const link = (over: Partial<OutboxEntry> = {}): OutboxEntry => ({ ...newEntry({ id: 'l1', type: 'article', capturedAt: AT, timezone: TZ, url: 'https://learninglab.example/spaced-repetition' }, true), ...over });

  it('is filed again when the Areas chosen on the card are not the ones it was filed under', () => {
    // The share card saved the link under A, the person added B, then pulled the card away.
    expect(areasStillToFile(link({ areaIds: [A, B] }), { area_ids: [A], duplicate: true })).toEqual([A, B]);
    expect(areasStillToFile(link({ areaIds: [B] }), { area_ids: [], duplicate: true })).toEqual([B]);
  });

  it('is left alone when nothing was chosen, or the choice is what is stored', () => {
    expect(areasStillToFile(link(), { area_ids: [A], duplicate: true })).toBeNull();
    expect(areasStillToFile(link({ areaIds: [] }), { area_ids: [A], duplicate: true })).toBeNull();
    expect(areasStillToFile(link({ areaIds: [B, A] }), { area_ids: [A, B], duplicate: true })).toBeNull();
  });

  it('a capture made just now is already filed where it was chosen', () => {
    expect(areasStillToFile(link({ areaIds: [A, B] }), { area_ids: [A] })).toBeNull();
  });
});

describe('the day’s limit (PRD 14)', () => {
  const MIDNIGHT = Date.parse('2026-12-30T05:00:00.000Z');
  const fresh = newEntry({ id: 'a', type: 'note', capturedAt: '2026-12-29T20:00:00.000Z', timezone: 'America/New_York', text: 'Hot pot Saturday' }, true);
  const offline = newEntry({ id: 'b', type: 'note', capturedAt: '2026-12-29T20:00:00.000Z', timezone: 'America/New_York', text: 'Made on the train' }, false);

  it('a limit is its own answer, not “try again”', () => {
    expect(classifyFailure(429, 'limit')).toBe('limit');
    expect(classifyFailure(429)).toBe('retry');
    expect(classifyFailure(429, 'busy')).toBe('retry');
    expect(classifyFailure(400, 'limit')).toBe('reject');
  });

  it('a capture made just now and refused is dropped, so nothing retries', () => {
    expect(markStep(fresh, 'create', 'limit', MIDNIGHT)).toBeNull();
  });

  it('a capture that was promised “Saved on this iPhone” is never dropped by a limit', () => {
    expect(offline.promised).toBe(true);
    const held = markStep(offline, 'create', 'limit', MIDNIGHT);
    expect(held).toMatchObject({ id: 'b', created: false, waiting: true, heldUntil: MIDNIGHT, attempts: 0 });
  });

  it('the promise holds through a failed try in between', () => {
    const lost = markStep(fresh, 'create', 'offline')!;
    expect(lost.promised).toBe(true);
    const retried = markStep(lost, 'create', 'retry')!;
    expect(retried.waiting).toBe(false);
    expect(markStep(retried, 'create', 'limit', MIDNIGHT)).toMatchObject({ waiting: true, heldUntil: MIDNIGHT });
  });

  it('a held capture waits for midnight, then goes again', () => {
    const held = markStep(offline, 'create', 'limit', MIDNIGHT)!;
    expect(isHeld(held, MIDNIGHT - 1)).toBe(true);
    expect(isHeld(held, MIDNIGHT)).toBe(false);
    expect(isHeld(fresh, MIDNIGHT - 1)).toBe(false);
    expect(stepsFor(held)).toEqual(['create']);
    expect(markStep(held, 'create', 'ok')).toMatchObject({ created: true, waiting: false });
    expect(markStep(held, 'create', 'ok')!.heldUntil).toBeUndefined();
  });

  it('a held capture survives the app being closed', () => {
    const held = markStep(offline, 'create', 'limit', MIDNIGHT)!;
    expect(parseOutbox(serializeOutbox([held]))).toEqual([held]);
  });
});
