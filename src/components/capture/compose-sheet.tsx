import { MAX_CONTEXT_NOTE_CHARS } from '@scribe/shared/capture';
import { Image } from 'expo-image';
import { useRef, useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContextField } from '@/components/capture/context-field';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { PrimaryButton } from '@/components/primary-button';
import { Sheet, SHEET_INSET, SheetButton, SheetTitle } from '@/components/sheet';
import { addCopy, composeCopy, composeWritten, saveGate, withContext, withNote, without, type ComposeAttachment, type ComposeCopy, type ComposeState } from '@/lib/compose-logic';
import { DismissScrollView } from '@/lib/drag-dismiss';
import { dismissKeyboard } from '@/lib/keyboard';
import { layout } from '@/lib/tokens';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';

const THUMB = 64;

/** What one attachment is called beside its note field: "Photo 2", "Screenshot 1". */
const nameOf = (attachment: ComposeAttachment, index: number) => `${attachment.type === 'screenshot' ? 'Screenshot' : attachment.type === 'document' ? 'File' : 'Photo'} ${index + 1}`;

function Thumb({ attachment, size }: { attachment: ComposeAttachment; size: number }) {
  const { colors } = useTheme();
  if (attachment.type === 'document') {
    return (
      <View style={{ width: size, height: size, borderRadius: 14, borderCurve: 'continuous', backgroundColor: colors.field, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="file" size={24} color={colors.t2} />
      </View>
    );
  }
  return <Image source={{ uri: attachment.uri }} contentFit="cover" accessibilityIgnoresInvertColors style={{ width: size, height: size, borderRadius: 14, borderCurve: 'continuous', backgroundColor: colors.field }} />;
}

/** The one thing being saved: a picture shown whole, or a file by its name. */
function Single({ attachment }: { attachment: ComposeAttachment }) {
  const { colors } = useTheme();
  if (attachment.type === 'document') {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Thumb attachment={attachment} size={THUMB} />
        <Text numberOfLines={2} style={{ flex: 1, fontSize: 15.5, lineHeight: 21, color: colors.t1 }}>
          {attachment.name ?? 'PDF'}
        </Text>
      </View>
    );
  }
  return (
    <Image
      source={{ uri: attachment.uri }}
      contentFit="contain"
      accessibilityIgnoresInvertColors
      accessibilityLabel={attachment.type === 'screenshot' ? 'The screenshot' : 'The photo'}
      testID="compose-preview"
      style={{ height: 280, borderRadius: 18, borderCurve: 'continuous', backgroundColor: colors.field }}
    />
  );
}

/**
 * The compose sheet (M13): what was picked or photographed, with room to say what it is before
 * it is saved, so Scribe files it with those words in hand. Typed or dictated; never required.
 * Several photos each get a line of their own, and with a shared context they become one save.
 *
 * It is as tall as the screen allows and stays where it is when the keyboard comes: the space
 * under the buttons grows instead, so Save is never behind the keyboard.
 */
export function ComposeSheet() {
  const { colors } = useTheme();
  const { compose, closeCompose, saveCompose } = useCapture();
  // The sheet keeps drawing what it held while it closes. A new opening starts a new draft.
  const [draft, setDraft] = useState(compose);
  // Save reads what the keyboard last reported, which can be a keystroke ahead of what has been drawn.
  const typed = useRef(compose);
  const firstTap = useRef(saveGate()).current;
  if (compose && compose.id !== draft?.id) setDraft(compose);
  /** What this opening holds now: what was typed into it, or what it was opened with before any key was pressed. */
  const latest = () => (compose && typed.current?.id === compose.id ? typed.current : compose);

  const room = useWindowDimensions().height - useSafeAreaInsets().top - 2 * SHEET_INSET;
  const { height: keyboard } = useReanimatedKeyboardAnimation();
  const keyboardSpace = useAnimatedStyle(() => ({ height: Math.max(0, -keyboard.get() - SHEET_INSET) }));

  const state: ComposeState | null = draft?.state ?? null;
  const change = (next: (current: ComposeState) => ComposeState) => {
    const held = latest();
    if (!held) return;
    typed.current = { ...held, state: next(held.state) };
    setDraft(typed.current);
  };
  const written = state ? composeWritten(state) : false;

  const cancel = () => {
    dismissKeyboard();
    closeCompose();
  };
  const save = () => {
    const held = latest();
    // The sheet is still on screen while it closes: a second tap saves nothing more.
    if (!held || !firstTap(held.id)) return;
    dismissKeyboard();
    saveCompose(held.state);
  };

  // Adding to a save (M14): what is picked becomes its pages, so no photo has a note field of its own.
  const copy: ComposeCopy | null = !state ? null : draft?.adding ? { ...addCopy(state.attachments.length), notes: false } : composeCopy(state);
  return (
    // Once something is written the sheet no longer follows the finger, and a tap beside it only puts
    // the keyboard down: a stray swipe or tap should not throw the words away. Cancel still does.
    <Sheet open={compose !== null} onClose={cancel} onBackdropPress={written ? dismissKeyboard : undefined} still={written} testID="compose-sheet" style={{ height: room, paddingTop: 22, paddingHorizontal: 16 }}>
      {state && copy ? (
        <View style={{ flex: 1 }}>
          <SheetTitle>{copy.title}</SheetTitle>
          <DismissScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 12, paddingBottom: 12 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <ContextField
              key={draft?.id}
              note={state.context}
              onChange={(text) => change((current) => withContext(current, text))}
              placeholder={copy.placeholder}
              label="Context"
              hint="What it is, or what it is for. Scribe reads it when it files the save."
              testID="compose-context"
              minHeight={104}
              maxHeight={200}
              maxLength={MAX_CONTEXT_NOTE_CHARS}
              autoFocus={!copy.notes}
            />
            <Text testID="compose-hint" style={{ fontSize: 13, lineHeight: 18, paddingHorizontal: 4, color: colors.t3 }}>
              {copy.hint}
            </Text>
            {copy.notes ? (
              state.attachments.map((attachment, index) => (
                <View key={attachment.key} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                  <Thumb attachment={attachment} size={THUMB} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <ContextField
                      note={attachment.note}
                      onChange={(text) => change((current) => withNote(current, attachment.key, text))}
                      placeholder="A note on this one (optional)"
                      label={`Note on ${nameOf(attachment, index).toLowerCase()}`}
                      micLabel={`Dictate a note on ${nameOf(attachment, index).toLowerCase()}`}
                      hint="Shown beside it in the save."
                      testID={`compose-note-${attachment.key}`}
                      minHeight={THUMB}
                      maxHeight={104}
                      maxLength={MAX_CONTEXT_NOTE_CHARS}
                    />
                  </View>
                  <Press
                    onPress={() => change((current) => without(current, attachment.key))}
                    accessibilityRole="button"
                    accessibilityLabel={`Leave out ${nameOf(attachment, index).toLowerCase()}`}
                    testID={`compose-remove-${attachment.key}`}
                    style={{ width: layout.minTouch, height: THUMB, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="x" size={18} color={colors.t3} />
                  </Press>
                </View>
              ))
            ) : state.attachments[0] ? (
              <Single attachment={state.attachments[0]} />
            ) : null}
          </DismissScrollView>
          <View style={{ flexDirection: 'row', gap: 10, paddingTop: 12, paddingBottom: 16 }}>
            <SheetButton label="Cancel" width={110} onPress={cancel} testID="compose-cancel" />
            <PrimaryButton label={copy.save} onPress={save} style={{ flex: 1 }} testID="compose-save" />
          </View>
          <Animated.View style={keyboardSpace} />
        </View>
      ) : null}
    </Sheet>
  );
}
