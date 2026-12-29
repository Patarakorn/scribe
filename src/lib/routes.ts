import { router, useNavigation, usePathname, type Href } from 'expo-router';

// A save opens inside the tab it was reached from: the Areas stack, the Ask stack when it was
// opened from an answer, the Reminders stack when it was opened from a reminder's source, or the
// Profile stack when it was opened from Files or a goal, so Back returns to where the person was.

const ASK_TAB = '(ask)';

const inAsk = (pathname: string) => pathname === '/' || pathname.startsWith('/item/');

/**
 * Opens a save on top of the current screen, on one of its views when the way in names one, and
 * playing from a moment (in seconds) when it names that too.
 */
export function useOpenSave(): (itemId: string, view?: string, at?: number) => void {
  const saveHref = useSaveHref();
  return (itemId, view, at) => router.push(saveHref(itemId, view, at));
}

/** Where a save is, from the screen the person is on. For a link, which opens it by itself (ZoomLink). */
export function useSaveHref(): (itemId: string, view?: string, at?: number) => Href {
  const pathname = usePathname();
  return (itemId, view, at) => {
    const params = { id: itemId, ...(view ? { view } : {}), ...(at === undefined ? {} : { at: String(Math.max(0, Math.round(at))) }) };
    return { pathname: savePath(pathname), params };
  };
}

/** The route a save has in the tab the person is in. */
export function savePath(pathname: string) {
  if (inAsk(pathname)) return '/item/[id]' as const;
  if (pathname.startsWith('/reminders')) return '/reminders/item/[id]' as const;
  if (pathname.startsWith('/profile')) return '/profile/item/[id]' as const;
  return '/areas/item/[id]' as const;
}

/**
 * Puts another save where the open one is, so Back still leads to where the person came from.
 * A combined guide takes the place of the save it was made on, and Undo puts that save back.
 */
export function useReplaceSave(): (itemId: string) => void {
  const pathname = usePathname();
  return (itemId) => router.replace({ pathname: savePath(pathname), params: { id: itemId } });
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
