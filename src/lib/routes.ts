import { router, useNavigation, usePathname } from 'expo-router';

// A save opens inside the tab it was reached from: the Areas stack, the Ask stack when it was
// opened from an answer, or the Reminders stack when it was opened from a reminder's source, so
// Back returns to where the person was.

const ASK_TAB = '(ask)';

const inAsk = (pathname: string) => pathname === '/' || pathname.startsWith('/item/');

/** Opens a save on top of the current screen, on one of its views when the way in names one. */
export function useOpenSave(): (itemId: string, view?: string) => void {
  const pathname = usePathname();
  return (itemId, view) => {
    const params = view ? { id: itemId, view } : { id: itemId };
    if (inAsk(pathname)) router.push({ pathname: '/item/[id]', params });
    else if (pathname.startsWith('/reminders')) router.push({ pathname: '/reminders/item/[id]', params });
    else router.push({ pathname: '/areas/item/[id]', params });
  };
}

/**
 * Goes to the Ask screen from wherever "Ask about…" was pressed. From a save opened inside Ask
 * the conversation is underneath. From another tab only the tab changes: navigating to "/"
 * would put a second Ask on top of a save left open there (that save steps aside by itself,
 * see AskSave).
 */
export function useGoToAsk(): () => void {
  const pathname = usePathname();
  const navigation = useNavigation();
  return () => {
    if (pathname.startsWith('/item/')) return router.dismissTo('/');
    const tabs = navigation.getParent();
    if (tabs?.getState().routeNames.includes(ASK_TAB)) tabs.dispatch({ type: 'JUMP_TO', payload: { name: ASK_TAB }, target: tabs.getState().key });
    else router.navigate('/');
  };
}
