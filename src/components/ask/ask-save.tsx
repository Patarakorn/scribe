import { useNavigation } from 'expo-router';
import { useEffect, useRef } from 'react';

import { SaveScreen } from '@/components/save/save-screen';
import { useAsk } from '@/providers/ask';

/**
 * A save opened from an answer, on top of the conversation. When "Ask about…" is pressed
 * somewhere else, in another tab or on this page, the save steps aside so that Ask shows the
 * conversation and its field, not this page.
 */
export function AskSave() {
  const navigation = useNavigation();
  const focus = useAsk().state.focus;
  const seen = useRef(focus);

  useEffect(() => {
    if (focus === seen.current) return;
    seen.current = focus;
    const state = navigation.getState();
    if (state?.type === 'stack' && state.index > 0) navigation.dispatch({ type: 'POP_TO_TOP', target: state.key });
  }, [focus, navigation]);

  return <SaveScreen />;
}
