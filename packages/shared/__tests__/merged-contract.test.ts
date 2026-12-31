// The capture contract after M11, M12 and M13 were merged: one union, each action named once.
import { describe, expect, it } from 'vitest';
import { CaptureRequest } from '../src/capture';

type Option = { shape: Record<string, unknown> & { action: { value: string } } };
const options = (CaptureRequest as unknown as { options: Option[] }).options;
const actions = options.map((option) => option.shape.action.value);

describe('the capture contract of the merged milestones', () => {
  it('names every action once', () => {
    expect(new Set(actions).size).toBe(actions.length);
    for (const action of ['rewrite', 'edit', 'rewrite_original', 'combine', 'apart', 'moved', 'relation', 'share_settle']) expect(actions).toContain(action);
  });

  it('uses no field name for two kinds of thing', () => {
    // A field that several actions carry is the same kind of value in each (an id is a uuid, a note is words).
    const kinds = new Map<string, Set<string>>();
    for (const option of options) {
      for (const [field, schema] of Object.entries(option.shape)) {
        if (field === 'action') continue;
        const def = (schema as { def?: { type?: string; innerType?: { def?: { type?: string } } } }).def;
        const kind = def?.type === 'optional' || def?.type === 'nullable' ? (def.innerType?.def?.type ?? 'unknown') : (def?.type ?? 'unknown');
        kinds.set(field, (kinds.get(field) ?? new Set()).add(kind));
      }
    }
    const mixed = [...kinds].filter(([, seen]) => seen.size > 1).map(([field, seen]) => `${field}: ${[...seen].join(' and ')}`);
    expect(mixed).toEqual([]);
  });

  it('keeps apart the two things called "was"', () => {
    // M12: the words an edit was typed over. M13: the Areas a moved save was in. Different names, different actions.
    const edit = CaptureRequest.safeParse({ action: 'edit', id: '00000000-0000-4000-8000-000000000001', edits: { dek: { text: 'New', was: 'Old' } } });
    const moved = CaptureRequest.safeParse({ action: 'moved', id: '00000000-0000-4000-8000-000000000001', was_area_ids: [] });
    expect(edit.success && moved.success).toBe(true);
    expect(CaptureRequest.safeParse({ action: 'moved', id: '00000000-0000-4000-8000-000000000001', was: 'Old' }).success).toBe(false);
    expect(CaptureRequest.safeParse({ action: 'edit', id: '00000000-0000-4000-8000-000000000001', edits: { dek: { text: 'New' } } }).success).toBe(false);
  });
});

// M14 and M15 met after both were built: M14's fields to add things to a save, M15's for the share card's picture.
describe('the capture contract with M14 and M15', () => {
  const ID = '00000000-0000-4000-8000-000000000001';
  const SAVE = '00000000-0000-4000-8000-000000000002';
  const fields = (action: string) => Object.keys(options.find((option) => option.shape.action.value === action)?.shape ?? {});
  const picture = { action: 'create', id: ID, captured_at: '2026-12-30T10:00:00.000Z', timezone: 'UTC', type: 'photo', original: { name: 'a.jpg', mime: 'image/jpeg', bytes: 1000, width: 10, height: 10 } };

  it('gives each new field to the action it belongs to, and to no other', () => {
    expect(fields('create')).toEqual(expect.arrayContaining(['joins', 'thumb']));
    expect(fields('record_start')).toContain('joins');
    expect(fields('combine')).toEqual(expect.arrayContaining(['into', 'at_seconds']));
    expect(fields('relation')).toContain('other_ids');
    const where = (field: string) => options.filter((option) => field in option.shape).map((option) => option.shape.action.value).sort();
    expect(where('joins')).toEqual(['create', 'record_start']);
    expect(where('thumb')).toEqual(['create']);
    expect(where('at_seconds')).toEqual(['combine']);
    expect(where('other_ids')).toEqual(['relation']);
  });

  it('keeps what the server answers out of what it is asked', () => {
    // M14's `added_ids` and `released_ids` and M15's `upload_path` are answers. `uploaded` is an
    // answer field and an action, and means the same in both: the file is in storage.
    for (const answer of ['added_ids', 'released_ids', 'upload_path']) expect(options.filter((option) => answer in option.shape)).toEqual([]);
    expect(actions).toContain('uploaded');
    expect(fields('uploaded')).toEqual(['action', 'id']);
  });

  it('means one thing by `joins` wherever it is sent: the save this one is added to, never itself', () => {
    expect(CaptureRequest.safeParse({ ...picture, joins: SAVE }).success).toBe(true);
    expect(CaptureRequest.safeParse({ ...picture, joins: ID }).success).toBe(false);
    const start = { action: 'record_start', id: ID, captured_at: '2026-12-30T10:00:00.000Z', timezone: 'UTC', title: 'Voice note' };
    expect(CaptureRequest.safeParse({ ...start, joins: SAVE }).success).toBe(true);
    expect(CaptureRequest.safeParse({ ...start, joins: ID }).success).toBe(false);
    expect(CaptureRequest.safeParse({ ...start, joins: 'a save' }).success).toBe(false);
  });

  it('takes a thumbnail only with a JPEG picture, whatever else is sent with it', () => {
    const thumb = 'QUJDRA==';
    expect(CaptureRequest.safeParse({ ...picture, thumb }).success).toBe(true);
    expect(CaptureRequest.safeParse({ ...picture, type: 'document', original: { name: 'a.pdf', mime: 'application/pdf', bytes: 1000 }, thumb }).success).toBe(false);
    expect(CaptureRequest.safeParse({ action: 'create', id: ID, captured_at: '2026-12-30T10:00:00.000Z', timezone: 'UTC', type: 'note', text: 'Hi', thumb }).success).toBe(false);
    // The contract lets a picture with a thumbnail name a save to join; the server refuses it to a
    // capture token (the only caller that sends a thumbnail), in supabase/functions/tests/capture/m14-m15.test.ts.
    expect(CaptureRequest.safeParse({ ...picture, thumb, joins: SAVE }).success).toBe(true);
  });
});
