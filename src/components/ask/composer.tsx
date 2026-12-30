import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Text, TextInput, View, type LayoutChangeEvent } from 'react-native';
import Animated from 'react-native-reanimated';

import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Portal } from '@/components/portal';
import { Press } from '@/components/press';
import { PermissionSheet } from '@/components/save/permission-sheet';
import { composerAction, composerRows, placeholderFor } from '@/lib/ask-logic';
import { dictationAccess, requestDictation, startDictation, type Dictation } from '@/lib/dictation';
import { dismissKeyboard } from '@/lib/keyboard';
import { loop } from '@/lib/motion';
import { layout, motion } from '@/lib/tokens';
import { useAsk } from '@/providers/ask';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const BARS = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9];
const LINE = 22;
const FIELD_PAD = 11;
/** Six lines of the question, then the field scrolls. */
const FIELD_MAX = LINE * 6 + FIELD_PAD * 2;
/** Room beside the question on one row: Add context on the left; the mic and send on the right. */
const LEFT_BUTTONS = 46;
const SEND_ROOM = 50;
const MIC_ROOM = 44;
/** On two rows the question runs the full width, with this much on either side. */
const FIELD_SIDE = 16;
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
              : loop(PULSE, motion.bars.duration, Math.round(delay * 1000)),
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
  // Under an open capture sheet the keyboard belongs to the sheet (a link can open one as Scribe starts).
  const { sheetOpen } = useCapture();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [listening, setListening] = useState(false);
  const [askingMic, setAskingMic] = useState(false);
  // Dictation is offered only where the phone can recognise speech by itself.
  const [canDictate, setCanDictate] = useState(false);
  const dictation = useRef<Dictation | null>(null);
  // One row until the question wraps; then the question takes the full width and the buttons sit under it.
  const [rows, setRows] = useState<'one' | 'two'>('one');

  useEffect(() => {
    let live = true;
    void dictationAccess().then((access) => {
      if (live) setCanDictate(access !== 'unavailable');
    });
    return () => {
      live = false;
      dictation.current?.discard();
    };
  }, []);

  // "Ask about…" hands the field the focus. Asked from a save's page, the field can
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
    dictation.current?.stop();
    dictation.current = null;
  };
  // An emptied field is one row again, whatever its last measured height was.
  const shownRows = composerRows(rows, 0, state.draft);
  if (shownRows !== rows) setRows(shownRows);

  const listen = () => {
    const before = store.getState().draft.trim();
    dismissKeyboard();
    setListening(true);
    dictation.current = startDictation({
      onText: (heard) => store.setDraft([before, heard].filter(Boolean).join(' ')),
      onEnd: () => {
        dictation.current = null;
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
    // Sent while Scribe was still listening: what the recogniser has left must not come back into the field.
    dictation.current?.discard();
    dictation.current = null;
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
      {/*
        One row while the question fits a line. Once it wraps, the question takes the full width and
        the buttons sit in a row of their own under it. The buttons are pinned to the bottom corners
        either way, and only the room around the field changes, so the field is never drawn anew
        and keeps the keyboard.
      */}
      <Glass radius={layout.composer.radius} testID={`composer-${rows}`} style={{ minHeight: layout.composer.minHeight, paddingVertical: 6 }}>
        <View
          style={{
            minHeight: layout.minTouch,
            justifyContent: 'center',
            paddingLeft: rows === 'one' ? LEFT_BUTTONS : FIELD_SIDE,
            paddingRight: rows === 'one' ? SEND_ROOM + (canDictate ? MIC_ROOM : 0) + 6 : FIELD_SIDE,
            paddingBottom: rows === 'two' ? layout.minTouch : 0,
          }}>
          <View style={{ minHeight: layout.minTouch, justifyContent: 'center' }}>
            <TextInput
              ref={input}
              value={state.draft}
              onChangeText={store.setDraft}
              onSubmitEditing={(event) => onRound(event.nativeEvent.text)}
              onLayout={(event: LayoutChangeEvent) => setRows((now) => composerRows(now, event.nativeEvent.layout.height, store.getState().draft))}
              editable={!listening}
              autoFocus={!sheetOpen}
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
              style={{
                minHeight: layout.minTouch,
                maxHeight: FIELD_MAX,
                // An emptied field is told its height: iOS keeps the height of the text that was sent until the next keystroke.
                height: state.draft ? undefined : layout.minTouch,
                fontSize: 17,
                lineHeight: LINE,
                color: colors.t1,
                paddingTop: FIELD_PAD,
                paddingBottom: FIELD_PAD,
              }}
            />
            {listening && !state.draft ? (
              <View pointerEvents="none" accessible accessibilityLabel="Listening" style={{ position: 'absolute', left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Wave />
                <Text style={{ fontSize: 17, color: colors.t2 }}>Listening…</Text>
              </View>
            ) : null}
          </View>
        </View>
        <Press
          onPress={onAddContext}
          accessibilityRole="button"
          accessibilityLabel="Add context to this question"
          testID="add-context"
          style={{ position: 'absolute', left: 2, bottom: 6, width: layout.minTouch, height: layout.minTouch, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: colors.control, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="plus" small color={hasChips ? colors.accent : colors.t2} />
          </View>
        </Press>
        <View style={{ position: 'absolute', right: 8, bottom: 6, height: layout.minTouch, flexDirection: 'row', alignItems: 'center' }}>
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
        </View>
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
