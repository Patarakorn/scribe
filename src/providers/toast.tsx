import { createContext, use, useEffect, useReducer, type ReactNode } from 'react';
import { AccessibilityInfo } from 'react-native';

import { toastReducer, type Toast, type ToastInput } from '@/lib/toast-logic';

type ToastApi = {
  current: Toast | null;
  show: (toast: ToastInput) => void;
  dismiss: (id?: number) => void;
};

const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(toastReducer, { current: null, seq: 0 });
  const current = state.current;

  useEffect(() => {
    if (!current) return;
    AccessibilityInfo.announceForAccessibility(current.sub ? `${current.text}. ${current.sub}` : current.text);
    const timer = setTimeout(() => dispatch({ type: 'dismiss', id: current.id }), current.durationMs);
    return () => clearTimeout(timer);
  }, [current]);

  return (
    <ToastContext
      value={{
        current,
        show: (toast) => dispatch({ type: 'show', toast }),
        dismiss: (id) => dispatch({ type: 'dismiss', id }),
      }}>
      {children}
    </ToastContext>
  );
}

export function useToast(): ToastApi {
  const api = use(ToastContext);
  if (!api) throw new Error('useToast must be used inside ToastProvider');
  return api;
}
