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
