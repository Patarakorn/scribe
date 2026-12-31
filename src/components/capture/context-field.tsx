import { useEffect, useRef, useState } from 'react';
import { TextInput, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { dictationAccess, requestDictation, startDictation, type Dictation } from '@/lib/dictation';
import { layout } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

/** The field grows with what is written, up to about five lines, then scrolls. */
const MAX_HEIGHT = 124;

type Props = {
  note: string;
  onChange: (note: string) => void;
  onFocus?: () => void;
  /** The compose sheet (M13) uses the same field with its own words, room and ids. */
  placeholder?: string;
  label?: string;
  micLabel?: string;
  hint?: string;
  testID?: string;
  minHeight?: number;
  maxHeight?: number;
  maxLength?: number;
  autoFocus?: boolean;
};

/**
 * A line or a paragraph about why something was saved (M10): it wraps and grows, because context
 * is often a sentence or two, and the microphone writes into it for when saying it is quicker.
 */
export function ContextField({
  note,
  onChange,
  onFocus,
  placeholder = 'Add context (optional)',
  label = 'Add context',
  micLabel = 'Dictate context',
  hint = 'Why you saved it. Scribe reads it with the save.',
  testID = 'review-context',
  minHeight = 46,
  maxHeight = MAX_HEIGHT,
  maxLength,
  autoFocus = false,
}: Props) {
  const { colors } = useTheme();
  const toast = useToast();
  const [listening, setListening] = useState(false);
  const [canDictate, setCanDictate] = useState(false);
  const dictation = useRef<Dictation | null>(null);
  const latest = useRef(note);
  useEffect(() => {
    latest.current = note;
  });

  useEffect(() => {
    void dictationAccess().then((access) => setCanDictate(access !== 'unavailable'));
    // Leaving the card ends listening, and nothing heard afterwards is written anywhere.
    return () => dictation.current?.discard();
  }, []);

  const listen = () => {
    const before = latest.current.trim();
    onFocus?.();
    setListening(true);
    dictation.current = startDictation({
      onText: (heard) => onChange([before, heard].filter(Boolean).join(' ')),
      onEnd: () => {
        dictation.current = null;
        setListening(false);
      },
    });
  };

  const onMic = async () => {
    if (listening) {
      dictation.current?.stop();
      dictation.current = null;
      return;
    }
    const access = await dictationAccess();
    if (access === 'granted' || (access === 'ask' && (await requestDictation()))) return listen();
    toast.show({ text: 'Dictation is off for Scribe.', sub: 'Turn on Microphone and Speech Recognition in Settings.' });
  };

  return (
    <View style={{ borderRadius: layout.field.radius, borderCurve: 'continuous', backgroundColor: colors.field, flexDirection: 'row', alignItems: 'flex-end' }}>
      <TextInput
        value={note}
        onChangeText={onChange}
        onFocus={onFocus}
        editable={!listening}
        multiline
        scrollEnabled
        autoFocus={autoFocus}
        maxLength={maxLength}
        textAlignVertical="top"
        placeholder={listening ? 'Listening…' : placeholder}
        placeholderTextColor={colors.t3}
        selectionColor={colors.accent}
        keyboardAppearance="dark"
        accessibilityLabel={label}
        accessibilityHint={hint}
        testID={testID}
        style={{ flex: 1, minHeight, maxHeight, paddingLeft: layout.field.paddingX, paddingRight: canDictate ? 4 : layout.field.paddingX, paddingTop: 13, paddingBottom: 13, fontSize: 15.5, lineHeight: 20, color: colors.t1 }}
      />
      {canDictate ? (
        <Press
          onPress={() => void onMic()}
          accessibilityRole="button"
          accessibilityLabel={listening ? 'Stop dictating' : micLabel}
          accessibilityState={{ selected: listening }}
          testID={`${testID}-mic`}
          style={{ width: layout.minTouch, height: 46, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="mic" size={20} color={listening ? colors.accent : colors.t2} />
        </Press>
      ) : null}
    </View>
  );
}
