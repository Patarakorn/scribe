import { createContext, useContext, type ReactNode } from 'react';
import { StyleSheet, Text, TextInput, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';

import { Press } from '@/components/press';
import type { Drafts } from '@/lib/edit-logic';
import { serif } from '@/lib/fonts';
import { useTheme } from '@/providers/theme';

/**
 * What is being changed on an opened save (M12): its headline, and in edit mode ("…" › Edit) the
 * words Scribe wrote. The save screen holds it; every view reads it, so the headline and the
 * fields behave the same wherever the save is shown. The bar's Done saves both.
 */
export type SaveEditing = {
  /** The headline as it is being typed, or null when it is not being edited. */
  headline: string | null;
  setHeadline: (draft: string | null) => void;
  /** Edit mode is on. */
  on: boolean;
  /** What has been typed so far, by part key (`draftKey`), for the parts that still hold the words it was typed over. */
  drafts: Drafts;
  /** `was` is the part as it is on screen: what the draft is typed over. */
  setDraft: (key: string, text: string, was: string) => void;
  /** The part that has the keyboard. One field is open at a time, so a long transcript stays light. */
  active: string | null;
  open: (key: string) => void;
  /** A field took the keyboard: a part's key, or `HEADLINE_FIELD`. */
  began: (key: string) => void;
  /**
   * A field gave the keyboard up, holding `text`. That is what is saved: iOS can change a field as
   * it loses the keyboard (an autocorrection it was still offering), after the last change it reported.
   */
  ended: (key: string, text: string, was: string) => void;
};

/** The headline's name among the fields, beside the part keys. */
export const HEADLINE_FIELD = 'headline';

const NOOP = () => undefined;
const OFF: SaveEditing = { headline: null, setHeadline: NOOP, on: false, drafts: {}, setDraft: NOOP, active: null, open: NOOP, began: NOOP, ended: NOOP };
const Editing = createContext<SaveEditing>(OFF);

export function EditingProvider({ value, children }: { value: SaveEditing; children: ReactNode }) {
  return <Editing.Provider value={value}>{children}</Editing.Provider>;
}

export const useEditing = () => useContext(Editing);

const HEADLINE = { fontFamily: serif.medium, fontSize: 31, lineHeight: 34.1, letterSpacing: -0.37 } as const;

type HeadlineProps = {
  title: string | null;
  /** The view's own size for its headline. The serif face and the colour are the same everywhere. */
  textStyle?: StyleProp<TextStyle>;
  style?: StyleProp<ViewStyle>;
  /** Where there is little room (the chip on a map), the headline is cut after this many lines until it is pressed. */
  lines?: number;
  testID?: string;
};

/**
 * The save's headline, in every view (M12): pressed, it becomes a field, and the bar's Done saves
 * it. A headline the person wrote is kept through later rewrites.
 */
export function Headline({ title, textStyle, style, lines, testID = 'headline' }: HeadlineProps) {
  const { colors } = useTheme();
  const { headline, setHeadline, began, ended } = useEditing();
  if (headline === null) {
    return (
      <Press onPress={() => setHeadline(title ?? '')} accessibilityRole="header" accessibilityLabel={title ?? ''} accessibilityHint="Edit the headline" testID={testID} style={style}>
        <Text numberOfLines={lines} style={[HEADLINE, textStyle, { color: colors.t1 }]}>
          {title}
        </Text>
      </Press>
    );
  }
  const lineHeight = StyleSheet.flatten(textStyle)?.lineHeight ?? HEADLINE.lineHeight;
  return (
    <View style={style}>
      <TextInput
        value={headline}
        onChangeText={(text) => setHeadline(text.replace(/\n/g, ' '))}
        onFocus={() => began(HEADLINE_FIELD)}
        onEndEditing={(event) => ended(HEADLINE_FIELD, event.nativeEvent.text.replace(/\n/g, ' '), title ?? '')}
        multiline
        autoFocus
        submitBehavior="blurAndSubmit"
        returnKeyType="done"
        selectionColor={colors.accent}
        keyboardAppearance="dark"
        accessibilityLabel="Headline"
        testID="headline-input"
        style={[HEADLINE, textStyle, { color: colors.t1, backgroundColor: colors.s1, borderRadius: 12, borderCurve: 'continuous', padding: 8, margin: -8, minHeight: lineHeight * 2 + 16, textAlignVertical: 'top' }]}
      />
    </View>
  );
}

type WordsProps = {
  /** Which part this is: `draftKey('dek', 0)`, `draftKey('block', 3)`, `draftKey('line', 12)`. */
  part: string;
  text: string;
  style?: StyleProp<TextStyle>;
  /** Said by VoiceOver and shown faintly when the words were emptied. */
  name: string;
  /** How the field sits among its neighbours, e.g. `{ flex: 1 }` beside a time. */
  boxStyle?: StyleProp<ViewStyle>;
  /** What is drawn when edit mode is off. Defaults to the words, selectable. */
  children?: ReactNode;
};

/**
 * Words Scribe wrote that the person can change. Outside edit mode they are plain text. In edit
 * mode they are outlined; a tap opens the one that was tapped as a field, and the others show
 * what has been typed into them so far.
 */
export function Words({ part, text, style, name, boxStyle, children }: WordsProps) {
  const { colors } = useTheme();
  const editing = useEditing();
  if (!editing.on) {
    if (children !== undefined) return children;
    return text ? (
      <Text selectable style={style}>
        {text}
      </Text>
    ) : null;
  }
  const value = editing.drafts[part]?.text ?? text;
  const box = { backgroundColor: colors.s1, borderRadius: 10, borderCurve: 'continuous' as const, paddingVertical: 4, paddingHorizontal: 8, marginVertical: -4, marginHorizontal: -8 };
  if (editing.active === part) {
    return (
      <TextInput
        value={value}
        onChangeText={(next) => editing.setDraft(part, next.replace(/\n/g, ' '), text)}
        onFocus={() => editing.began(part)}
        // The field closes when it loses the keyboard, and says what it holds as it does.
        onEndEditing={(event) => editing.ended(part, event.nativeEvent.text.replace(/\n/g, ' '), text)}
        multiline
        autoFocus
        submitBehavior="blurAndSubmit"
        returnKeyType="done"
        selectionColor={colors.accent}
        keyboardAppearance="dark"
        accessibilityLabel={name}
        testID={`edit-input-${part}`}
        style={[style, box, boxStyle as StyleProp<TextStyle>, { boxShadow: `inset 0 0 0 1.5px ${colors.accent}`, textAlignVertical: 'top' }]}
      />
    );
  }
  return (
    <Press onPress={() => editing.open(part)} accessibilityRole="button" accessibilityLabel={`${name}: ${value}`} accessibilityHint="Edit" testID={`edit-${part}`} style={[box, boxStyle]}>
      <Text style={[style, value ? null : { color: colors.t3 }]}>{value || name}</Text>
    </Press>
  );
}
