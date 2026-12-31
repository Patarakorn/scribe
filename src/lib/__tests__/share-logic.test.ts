import { describe, expect, it } from 'vitest';

import {
  APP_GROUP,
  buildShareConfig,
  captureTokenFrom,
  configFits,
  addUnrevoked,
  entryFromShare,
  leftBehind,
  parseShareConfig,
  parseSharedLink,
  parseUnrevoked,
  shareAreas,
  type ShareConfig,
} from '@/lib/share-logic';

const USER = '11111111-1111-4111-8111-111111111111';
const DEVICE = '22222222-2222-4222-8222-222222222222';
const TRAVEL = '33333333-3333-4333-8333-333333333333';
const FUN = '44444444-4444-4444-8444-444444444444';
const SAVE = '55555555-5555-4555-8555-555555555555';
const TOKEN = 'A'.repeat(43);

const area = (id: string, name: string, sort: number, created_at = '2026-12-01T00:00:00Z') => ({ id, name, emoji: '✈️', sort, created_at });
const config = (over: Partial<ShareConfig> = {}): ShareConfig => ({
  ...buildShareConfig({ url: 'https://x.supabase.co', key: 'sb_publishable_abc', region: 'us-east-2', token: TOKEN, userId: USER, deviceId: DEVICE, areas: [{ id: TRAVEL, name: 'Travel', emoji: '✈️' }] }),
  ...over,
});

describe('the capture token', () => {
  it('is made from 32 random bytes, in letters the server accepts', () => {
    const token = captureTokenFrom(Uint8Array.from({ length: 32 }, (_, index) => (index * 37 + 251) % 256));
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('differs when the bytes differ', () => {
    expect(captureTokenFrom(new Uint8Array(32).fill(1))).not.toBe(captureTokenFrom(new Uint8Array(32).fill(2)));
  });

  it('refuses fewer than 32 bytes', () => {
    expect(() => captureTokenFrom(new Uint8Array(16))).toThrow();
  });
});

describe('the Areas the share card can offer', () => {
  it('are in the order of the Areas screen, with only what the card draws', () => {
    const areas = shareAreas([area(FUN, 'Fun', 2), area(TRAVEL, 'Travel', 1)]);
    expect(areas).toEqual([
      { id: TRAVEL, name: 'Travel', emoji: '✈️' },
      { id: FUN, name: 'Fun', emoji: '✈️' },
    ]);
  });

  it('stop at forty', () => {
    const many = Array.from({ length: 60 }, (_, index) => area(`${String(index).padStart(8, '0')}-0000-4000-8000-000000000000`, `Area ${index}`, index));
    expect(shareAreas(many)).toHaveLength(40);
  });
});

describe('what Scribe leaves for the share card', () => {
  it('names the group both sides read', () => {
    expect(APP_GROUP).toBe('group.com.percemato.scribe');
  });

  it('holds the address, the public key, the token and the Areas', () => {
    expect(config()).toEqual({ v: 1, url: 'https://x.supabase.co', key: 'sb_publishable_abc', region: 'us-east-2', token: TOKEN, user_id: USER, device_id: DEVICE, areas: [{ id: TRAVEL, name: 'Travel', emoji: '✈️' }] });
  });

  it('reads back what it wrote', () => {
    expect(parseShareConfig(JSON.stringify(config()))).toEqual(config());
  });

  it.each([
    ['nothing', null],
    ['not JSON', '{'],
    ['another version', JSON.stringify({ ...config(), v: 2 })],
    ['a token the server would refuse', JSON.stringify(config({ token: 'short' }))],
    ['no address', JSON.stringify(config({ url: '' }))],
    ['an address that is not a web address', JSON.stringify(config({ url: 'file:///etc' }))],
    ['a person that is not an id', JSON.stringify(config({ user_id: 'me' }))],
  ])('reads %s as no config', (_name, text) => {
    expect(parseShareConfig(text)).toBeNull();
  });

  it('drops Areas it cannot read and keeps the rest', () => {
    const stored = JSON.stringify({ ...config(), areas: [{ id: TRAVEL, name: 'Travel', emoji: '✈️' }, { id: 'x', name: 'Bad' }, 'nonsense'] });
    expect(parseShareConfig(stored)?.areas).toEqual([{ id: TRAVEL, name: 'Travel', emoji: '✈️' }]);
  });

  it('fits only the same person on the same project', () => {
    const now = { url: 'https://x.supabase.co', key: 'sb_publishable_abc', userId: USER };
    expect(configFits(config(), now)).toBe(true);
    expect(configFits(config(), { ...now, userId: DEVICE })).toBe(false);
    expect(configFits(config(), { ...now, url: 'http://127.0.0.1:54321' })).toBe(false);
    expect(configFits(config(), { ...now, key: 'sb_publishable_other' })).toBe(false);
    expect(configFits(null, now)).toBe(false);
  });
});

describe('a link the share card could not send', () => {
  const stored = (over: Record<string, unknown> = {}) =>
    JSON.stringify({ v: 1, id: SAVE, user_id: USER, url: 'https://www.instagram.com/reel/C8onigiri/', captured_at: '2026-12-28T09:00:00.000Z', timezone: 'Asia/Tokyo', area_ids: [TRAVEL], note: 'for March', ...over });

  it('is read from its file', () => {
    expect(parseSharedLink(stored())).toEqual({ id: SAVE, userId: USER, url: 'https://www.instagram.com/reel/C8onigiri/', capturedAt: '2026-12-28T09:00:00.000Z', timezone: 'Asia/Tokyo', areaIds: [TRAVEL], note: 'for March' });
  });

  it('may have no Areas and no note', () => {
    expect(parseSharedLink(stored({ area_ids: [], note: null }))).toMatchObject({ areaIds: [], note: null });
    expect(parseSharedLink(stored({ area_ids: undefined, note: '   ' }))).toMatchObject({ areaIds: [], note: null });
  });

  it.each([
    ['not JSON', 'nope'],
    ['no id', stored({ id: 'x' })],
    ['no person', stored({ user_id: undefined })],
    ['an address that is not a link', stored({ url: 'javascript:alert(1)' })],
    ['a time that is not a time', stored({ captured_at: 'yesterday' })],
  ])('is nothing when it has %s', (_name, text) => {
    expect(parseSharedLink(text)).toBeNull();
  });

  it('keeps at most five Areas and only ids', () => {
    const ids = [TRAVEL, FUN, SAVE, DEVICE, 'x', USER, 'a0000009-0000-4000-8000-000000000000'];
    expect(parseSharedLink(stored({ area_ids: ids }))?.areaIds).toEqual([TRAVEL, FUN, SAVE, DEVICE, USER]);
  });

  // M17: the card's Cancel, and a new Area named on it, when the card could not tell Scribe itself.
  it('says when Cancel was pressed, and is otherwise what it was', () => {
    expect(parseSharedLink(stored({ cancelled: true }))?.cancelled).toBe(true);
    expect(parseSharedLink(stored({ cancelled: 'yes' }))?.cancelled).toBeUndefined();
    expect(parseSharedLink(stored())).not.toHaveProperty('cancelled');
  });

  it('carries a new Area named on the card, held to what an Area’s name may be', () => {
    expect(parseSharedLink(stored({ new_area_name: '  Tokyo trip ', new_area_emoji: '🗼' }))).toMatchObject({ newArea: { name: 'Tokyo trip', emoji: '🗼' } });
    expect(parseSharedLink(stored({ new_area_name: 'Dinners' }))?.newArea).toEqual({ name: 'Dinners', emoji: '📁' });
    expect(parseSharedLink(stored({ new_area_name: 'Dinners', new_area_emoji: 'not one' }))?.newArea).toEqual({ name: 'Dinners', emoji: '📁' });
    expect(parseSharedLink(stored({ new_area_name: '   ' }))).not.toHaveProperty('newArea');
    expect(parseSharedLink(stored({ new_area_name: 'x'.repeat(61) }))?.newArea?.name).toHaveLength(60);
  });

  it('becomes a capture in Scribe’s own outbox, typed by its address', () => {
    const shared = parseSharedLink(stored())!;
    expect(entryFromShare(shared, true)).toMatchObject({ id: SAVE, type: 'reel', url: 'https://www.instagram.com/reel/C8onigiri/', capturedAt: '2026-12-28T09:00:00.000Z', timezone: 'Asia/Tokyo', areaIds: [TRAVEL], note: 'for March', created: false, waiting: false });
  });

  it('leaves the Areas to Scribe when none were picked', () => {
    const entry = entryFromShare(parseSharedLink(stored({ area_ids: [], note: null }))!, false)!;
    expect(entry.areaIds).toBeUndefined();
    expect(entry.note).toBeUndefined();
    expect(entry.waiting).toBe(true);
  });

  it('is a promise the day’s limit cannot break', () => {
    expect(entryFromShare(parseSharedLink(stored({}))!, true)?.promised).toBe(true);
  });

  it('keeps a kept note to the length of a context note', () => {
    expect(parseSharedLink(stored({ note: 'x'.repeat(5000) }))?.note).toHaveLength(4000);
  });
});

describe('tokens the server may still know', () => {
  const OTHER_DEVICE = '66666666-6666-4666-8666-666666666666';
  const OTHER_USER = '77777777-7777-4777-8777-777777777777';

  it('remembers who and which row, and never the token', () => {
    const list = addUnrevoked([], { user_id: USER, device_id: DEVICE });
    expect(list).toEqual([{ user_id: USER, device_id: DEVICE }]);
    expect(JSON.stringify(addUnrevoked(list, { user_id: USER, device_id: DEVICE, token: TOKEN } as never))).not.toContain(TOKEN);
  });

  it('keeps each row once, and no more than twenty', () => {
    let list = addUnrevoked([], { user_id: USER, device_id: DEVICE });
    list = addUnrevoked(list, { user_id: USER, device_id: DEVICE });
    expect(list).toHaveLength(1);
    for (let index = 0; index < 30; index += 1) list = addUnrevoked(list, { user_id: USER, device_id: `${String(index).padStart(8, '0')}-0000-4000-8000-000000000000` });
    expect(list).toHaveLength(20);
    // The oldest go first.
    expect(list.some((entry) => entry.device_id === DEVICE)).toBe(false);
  });

  it('reads back only what is whole', () => {
    expect(parseUnrevoked(JSON.stringify([{ user_id: USER, device_id: DEVICE }, { user_id: 'x', device_id: DEVICE }, { user_id: USER }, 'nope']))).toEqual([{ user_id: USER, device_id: DEVICE }]);
    expect(parseUnrevoked('not json')).toEqual([]);
    expect(parseUnrevoked(null)).toEqual([]);
    expect(parseUnrevoked(JSON.stringify({ user_id: USER, device_id: DEVICE }))).toEqual([]);
  });

  it('hands this person their own left-behind rows, and never the one in use', () => {
    const list = [
      { user_id: USER, device_id: DEVICE },
      { user_id: USER, device_id: OTHER_DEVICE },
      { user_id: OTHER_USER, device_id: SAVE },
    ];
    expect(leftBehind(list, USER, null)).toEqual([DEVICE, OTHER_DEVICE]);
    expect(leftBehind(list, USER, DEVICE)).toEqual([OTHER_DEVICE]);
    expect(leftBehind(list, OTHER_USER, null)).toEqual([SAVE]);
    expect(leftBehind([], USER, null)).toEqual([]);
  });
});
