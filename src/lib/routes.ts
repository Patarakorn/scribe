import { router, usePathname } from 'expo-router';

// A save opens inside the tab it was reached from: the Areas stack, or the Ask stack when it
// was opened from an answer, so Back returns to where the person was.

const inAsk = (pathname: string) => pathname === '/' || pathname.startsWith('/item/');

/** Opens a save on top of the current screen. */
export function useOpenSave(): (itemId: string) => void {
  const pathname = usePathname();
  return (itemId) =>
    inAsk(pathname) ? router.push({ pathname: '/item/[id]', params: { id: itemId } }) : router.push({ pathname: '/areas/item/[id]', params: { id: itemId } });
}

/** Goes to the Ask screen from wherever "Ask about…" was pressed. */
export function useGoToAsk(): () => void {
  const pathname = usePathname();
  // From a save opened inside Ask, the thread is underneath; from another tab, the tab changes.
  return () => (pathname.startsWith('/item/') ? router.dismissTo('/') : router.navigate('/'));
}
