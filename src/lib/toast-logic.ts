// State machine behind the toast bar (PRD 6.1). One toast at a time; a new one replaces the old.

export type ToastAction = { label: string; onPress: () => void };

export type ToastInput = {
  text: string;
  /** Optional second line, e.g. "8 saves moved to other Areas". */
  sub?: string;
  /** Up to two actions (Undo, View, Move). */
  actions?: ToastAction[];
  durationMs?: number;
  /** The second line is what the toast is about (a fact Scribe offers to remember): it may take two lines and reads as text, not as a caption. */
  subReads?: boolean;
};

export type Toast = { id: number; text: string; sub?: string; subReads?: boolean; actions: ToastAction[]; durationMs: number };

export type ToastState = { current: Toast | null; seq: number };

export type ToastEvent = { type: 'show'; toast: ToastInput } | { type: 'dismiss'; id?: number };

/** The design's prototype uses 4.2 s; PRD 6.1 says "about 5 seconds". */
export const DEFAULT_TOAST_MS = 4200;
export const MAX_TOAST_ACTIONS = 2;

export function toastDuration(toast: ToastInput): number {
  return toast.durationMs ?? DEFAULT_TOAST_MS;
}

export function toastReducer(state: ToastState, event: ToastEvent): ToastState {
  if (event.type === 'show') {
    const id = state.seq + 1;
    return {
      seq: id,
      current: {
        id,
        text: event.toast.text,
        sub: event.toast.sub,
        ...(event.toast.subReads ? { subReads: true } : {}),
        actions: (event.toast.actions ?? []).slice(0, MAX_TOAST_ACTIONS),
        durationMs: toastDuration(event.toast),
      },
    };
  }
  if (event.id !== undefined && state.current?.id !== event.id) return state;
  return { ...state, current: null };
}
