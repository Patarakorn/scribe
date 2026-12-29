import { useCallback, useRef, useState } from 'react';

import { haptic } from '@/lib/haptics';

/** A pull shorter than this would flash the spinner; it is shown at least this long. */
const SHOWN_AT_LEAST_MS = 700;

/**
 * Pull to refresh for a screen: `refreshing` while the reload runs, and the pull that starts it.
 * A second pull while one is running starts nothing.
 */
export function useRefresh(reload: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false);
  const running = useRef(false);
  const onRefresh = useCallback(() => {
    if (running.current) return;
    running.current = true;
    setRefreshing(true);
    haptic('tick');
    const started = Date.now();
    void reload()
      .catch(() => undefined)
      .then(() => new Promise((resolve) => setTimeout(resolve, Math.max(0, SHOWN_AT_LEAST_MS - (Date.now() - started)))))
      .then(() => {
        running.current = false;
        setRefreshing(false);
      });
  }, [reload]);
  return { refreshing, onRefresh };
}
