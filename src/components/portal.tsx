import { Fragment, useEffect, useId, useSyncExternalStore, type ReactNode } from 'react';

// Menus, previews and the full-screen viewer belong to a screen but must cover the tab bar, which
// is drawn above every screen. A screen renders them inside <Portal>; the host, which sits over
// the tab bar, draws them. They keep the screen's props because the screen still renders them.

let entries: readonly (readonly [string, ReactNode])[] = [];
const listeners = new Set<() => void>();

function put(id: string, node: ReactNode | undefined) {
  const rest = entries.filter(([key]) => key !== id);
  entries = node === undefined ? rest : [...rest, [id, node]];
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function Portal({ children }: { children: ReactNode }) {
  const id = useId();
  useEffect(() => put(id, children), [id, children]);
  useEffect(() => () => put(id, undefined), [id]);
  return null;
}

export function PortalHost() {
  const shown = useSyncExternalStore(subscribe, () => entries);
  return shown.map(([id, node]) => <Fragment key={id}>{node}</Fragment>);
}
