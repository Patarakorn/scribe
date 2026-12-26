import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Text, TextInput, View, type LayoutChangeEvent } from 'react-native';
import Animated from 'react-native-reanimated';

import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Portal } from '@/components/portal';
import { Press } from '@/components/press';
import { PermissionSheet } from '@/components/save/permission-sheet';
import { composerAction, placeholderFor } from '@/lib/ask-logic';
import { dictationAccess, requestDictation, startDictation } from '@/lib/dictation';
import { dismissKeyboard } from '@/lib/keyboard';
import { layout } from '@/lib/tokens';
import { useAsk } from '@/providers/ask';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const BARS = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9];
const LINE = 22;
const FIELD_PAD = 11;
/** Six lines of the question, then the field scrolls. */
const FIELD_MAX = LINE * 6 + FIELD_PAD * 2;
const PULSE = { '50%': { transform: [{ scaleY: 0.25 }] } };

/** Seven bars that rise and fall while Scribe listens. Still with Reduce Motion. */
function Wave() {
  const { colors, reduceMotion } = useTheme();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: 'row', alignItems: 'center', gap: 2.5, height: 18 }}>
      {BARS.map((delay, index) => (
        <Animated.View
          key={delay}
          style={[
            { width: 2.5, height: 18, borderRadius: 1.25, backgroundColor: colors.accent },
            reduceMotion
              ? { transform: [{ scaleY: index % 2 ? 0.5 : 0.9 }] }
              : { animationName: PULSE, animationDuration: '900ms', animationDelay: `${Math.round(delay * 1000)}ms`, animationIterationCount: 'infinite', animationTimingFunction: 'ease-in-out' },
          ]}
        />
      ))}
    </View>
  );
}

type ComposerProps = {
  /** Sends what is in the field. The screen decides whether to ask for the location first. */
  onSend: (text: string) => void;
  onAddContext: () => void;
  onHeight: (height: number) => void;
};

/**
 * The field at the bottom of Ask: the context chips above it, then Add context, the question,
 * dictation and the round button that sends, or stops the answer that is arriving.
 */
export function Composer({ onSend, onAddContext, onHeight }: ComposerProps) {
  const { colors } = useTheme();
  const toast = useToast();
  const { store, state, busy } = useAsk();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [listening, setListening] = useState(false);
  const [askingMic, setAskingMic] = useState(false);
  // Dictation is offered only where the phone can recognise speech by itself.
  const [canDictate, setCanDictate] = useState(false);
  const stopListening = useRef<(() => void) | null>(null);

  useEffect(() => {
    let live = true;
    void dictationAccess().then((access) => {
      if (live) setCanDictate(access !== 'unavailable');
    });
    return () => {
      live = false;
      stopListening.current?.();
    };
  }, []);

  // The X, and "Ask about…", hand the field the focus. Asked from a save's page, the field can
  // only take the keyboard once Ask is on screen again, so it is asked a second time after the
  // page has slid away.
  const focus = state.focus;
  const onScreen = useIsFocused();
  const focused = useRef(0);
  useEffect(() => {
    if (!onScreen || focus === focused.current) return;
    focused.current = focus;
    input.current?.focus();
    const again = setTimeout(() => input.current?.focus(), 450);
    return () => clearTimeout(again);
  }, [focus, onScreen]);

  const action = composerAction({ text: state.draft, busy });
  const hasChips = state.chips.length > 0;

  const endDictation = () => {
    stopListening.current?.();
    stopListening.current = null;
  };

  const listen = () => {
    const before = store.getState().draft.trim();
    dismissKeyboard();
    setListening(true);
    stopListening.current = startDictation({
      onText: (heard) => store.setDraft([before, heard].filter(Boolean).join(' ')),
      onEnd: () => {
        stopListening.current = null;
        setListening(false);
      },
    });
  };

  const onMic = async () => {
    if (listening) return endDictation();
    const access = await dictationAccess();
    if (access === 'granted') return listen();
    if (access === 'ask') return setAskingMic(true);
    toast.show({ text: 'Dictation is off for Scribe.', sub: 'Turn on Microphone and Speech Recognition in Settings.' });
  };

  // The Return key hands over the field's own text: it can be a keystroke ahead of the draft.
  // While an answer is being written only the round button stops it.
  const onRound = (typed?: string) => {
    if (busy) return typed === undefined ? store.stop() : undefined;
    const text = typed ?? store.getState().draft;
    if (composerAction({ text, busy: false }) !== 'send') return;
    endDictation();
    onSend(text);
  };

  return (
    <View onLayout={(event: LayoutChangeEvent) => onHeight(event.nativeEvent.layout.height)} style={{ gap: 8 }}>
      {hasChips ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {state.chips.map((chip, index) => (
            <View key={`${chip.kind}:${chip.label}`} testID={`chip-${index}`}>
              <Press
                haptic
                onPress={() => store.removeChip(index)}
                hitSlop={{ top: 4, bottom: 4 }}
                accessibilityRole="button"
                accessibilityLabel={chip.label}
                accessibilityHint="Removes this context"
                testID={`chip-remove-${index}`}
                style={{ height: layout.chip.height, paddingLeft: layout.chip.paddingX, paddingRight: 10, borderRadius: layout.chip.radius, backgroundColor: colors.soft, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text numberOfLines={1} style={{ maxWidth: 236, fontSize: 14, fontWeight: '500', color: colors.accent }}>
                  {chip.label}
                </Text>
                <Icon name="x" size={14} strokeWidth={2.2} color={colors.accent} />
              </Press>
            </View>
          ))}
        </View>
      ) : null}
      {/* The buttons stay on the last line while a long question wraps above them. */}
      <Glass radius={layout.composer.radius} style={{ minHeight: layout.composer.minHeight, flexDirection: 'row', alignItems: 'flex-end', paddingVertical: 6, paddingLeft: 2, paddingRight: 8 }}>
        <Press
          onPress={onAddContext}
          flashRadius={16}
          accessibilityRole="button"
          accessibilityLabel="Add context to this question"
          testID="add-context"
          style={{ width: layout.minTouch, height: layout.minTouch, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: colors.control, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="plus" small color={hasChips ? colors.accent : colors.t2} />
          </View>
        </Press>
        <View style={{ flex: 1, minHeight: layout.minTouch, justifyContent: 'center' }}>
          <TextInput
            ref={input}
            value={state.draft}
            onChangeText={store.setDraft}
            onSubmitEditing={(event) => onRound(event.nativeEvent.text)}
            editable={!listening}
            autoFocus
            maxLength={4000}
            placeholder={listening ? '' : placeholderFor(state.chips)}
            placeholderTextColor={colors.t3}
            selectionColor={colors.accent}
            keyboardAppearance="dark"
            accessibilityLabel="Ask Scribe"
            testID="composer-input"
            returnKeyType="send"
            submitBehavior="submit"
            // A long question wraps, up to six lines, then scrolls. Return still sends.
            multiline
            scrollEnabled
            // While Scribe listens the words keep arriving at the end, so the end stays in view.
            selection={listening ? { start: state.draft.length, end: state.draft.length } : undefined}
            style={{ minHeight: layout.minTouch, maxHeight: FIELD_MAX, fontSize: 17, lineHeight: LINE, color: colors.t1, paddingTop: FIELD_PAD, paddingBottom: FIELD_PAD }}
          />
          {listening && !state.draft ? (
            <View pointerEvents="none" accessible accessibilityLabel="Listening" style={{ position: 'absolute', left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Wave />
              <Text style={{ fontSize: 17, color: colors.t2 }}>Listening…</Text>
            </View>
          ) : null}
        </View>
        {canDictate ? (
          <Press
            onPress={() => void onMic()}
            accessibilityRole="button"
            accessibilityLabel={listening ? 'Stop dictating' : 'Dictate'}
            accessibilityState={{ selected: listening }}
            testID="dictate"
            style={{ width: layout.minTouch, height: layout.minTouch, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="mic" color={listening ? colors.accent : colors.t2} />
          </Press>
        ) : null}
        <Press
          onPress={() => onRound()}
          disabled={action === 'idle'}
          flashRadius={20}
          accessibilityRole="button"
          accessibilityLabel={action === 'stop' ? 'Stop' : 'Send'}
          accessibilityState={{ disabled: action === 'idle' }}
          testID="send-button"
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            marginLeft: 2,
            backgroundColor: action === 'stop' ? colors.t1 : action === 'send' ? colors.accent : colors.control,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <Icon name={action === 'stop' ? 'stop' : 'up'} strokeWidth={2.2} color={action === 'stop' ? colors.bg : action === 'send' ? colors.ink : colors.t3} />
        </Press>
      </Glass>
      <Portal>
        <PermissionSheet
          open={askingMic}
          icon="mic"
          title="Microphone"
          line="To record lectures, meetings and voice notes."
          onClose={() => setAskingMic(false)}
          onContinue={() => {
            setAskingMic(false);
            void requestDictation().then((granted) => {
              if (granted) listen();
            });
          }}
        />
      </Portal>
    </View>
  );
}
