import { describe, expect, it } from 'vitest';

import { toastDuration, toastReducer, type ToastState } from '../toast-logic';

const empty: ToastState = { current: null, seq: 0 };

describe('toastReducer', () => {
  it('shows a toast with text, an optional second line and actions', () => {
    const next = toastReducer(empty, {
      type: 'show',
      toast: { text: 'Deleted', sub: '8 saves moved to other Areas', actions: [{ label: 'Undo', onPress: () => {} }] },
    });
    expect(next.current?.text).toBe('Deleted');
    expect(next.current?.sub).toBe('8 saves moved to other Areas');
    expect(next.current?.actions).toHaveLength(1);
    expect(next.current?.id).toBe(1);
  });

  it('replaces the current toast instead of queueing', () => {
    const a = toastReducer(empty, { type: 'show', toast: { text: 'Copied' } });
    const b = toastReducer(a, { type: 'show', toast: { text: 'Completed' } });
    expect(b.current?.text).toBe('Completed');
    expect(b.current?.id).toBe(2);
  });

  it('keeps at most two actions', () => {
    const noop = () => {};
    const next = toastReducer(empty, {
      type: 'show',
      toast: {
        text: 'Added',
        actions: [
          { label: 'Undo', onPress: noop },
          { label: 'View', onPress: noop },
          { label: 'Move', onPress: noop },
        ],
      },
    });
    expect(next.current?.actions.map((a) => a.label)).toEqual(['Undo', 'View']);
  });

  it('only dismisses the toast it was asked to dismiss', () => {
    const a = toastReducer(empty, { type: 'show', toast: { text: 'Copied' } });
    const b = toastReducer(a, { type: 'show', toast: { text: 'Completed' } });
    expect(toastReducer(b, { type: 'dismiss', id: 1 }).current?.text).toBe('Completed');
    expect(toastReducer(b, { type: 'dismiss', id: 2 }).current).toBeNull();
    expect(toastReducer(b, { type: 'dismiss' }).current).toBeNull();
  });
});

describe('toastDuration', () => {
  it('defaults to the design timing and honours an override', () => {
    expect(toastDuration({ text: 'Copied' })).toBe(4200);
    expect(toastDuration({ text: 'Limit', durationMs: 5200 })).toBe(5200);
  });
});
