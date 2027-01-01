import { useEffect, useRef, type ComponentRef } from 'react';
import { TextInput, View } from 'react-native';

import { PrimaryButton } from '@/components/primary-button';
import { SheetButton, SheetTitle } from '@/components/sheet';
import { canSaveText } from '@/lib/capture-logic';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';

const COPY = { title: 'Write a note', placeholder: 'Type anything you want to remember', label: 'Note', height: 176, fontSize: 16.5, lineHeight: 24, testID: 'note-input' } as const;

/**
 * The Note step of the capture sheet. A conversation pasted here is saved as an AI chat
 * (`draftFromText`): M18 gave the AI chat tile's place to Reminder.
 */
export function TextStep({ text, onChangeText, onSave, saveLabel = 'Save' }: { text: string; onChangeText: (text: string) => void; onSave: () => void; /** "Add" when the note is added to a save (M14). */ saveLabel?: string }) {
  const { colors } = useTheme();
  const { setStep } = useCapture();
  const copy = COPY;
  const ready = canSaveText(text);
  // Opened by a link while Scribe starts (M15), Ask mounts under the sheet and its field can take the
  // keyboard after this one did. A note typed then went to Ask, so the field asks again once the sheet is up.
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => {
    const again = setTimeout(() => {
      if (!field.current?.isFocused()) field.current?.focus();
    }, 450);
    return () => clearTimeout(again);
  }, []);

  return (
    <View>
      <SheetTitle>{copy.title}</SheetTitle>
      <TextInput
        ref={field}
        value={text}
        onChangeText={onChangeText}
        multiline
        autoFocus
        placeholder={copy.placeholder}
        placeholderTextColor={colors.t3}
        selectionColor={colors.accent}
        keyboardAppearance="dark"
        textAlignVertical="top"
        accessibilityLabel={copy.label}
        testID={copy.testID}
        style={{
          height: copy.height,
          borderRadius: 18,
          borderCurve: 'continuous',
          backgroundColor: colors.field,
          paddingHorizontal: 16,
          paddingTop: 14,
          paddingBottom: 14,
          fontSize: copy.fontSize,
          lineHeight: copy.lineHeight,
          color: colors.t1,
        }}
      />
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
        <SheetButton label="Back" width={110} onPress={() => setStep('home')} testID="sheet-back" />
        <PrimaryButton label={saveLabel} dimmed={!ready} onPress={onSave} style={{ flex: 1 }} testID="text-save" />
      </View>
    </View>
  );
}
