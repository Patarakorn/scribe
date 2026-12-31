import { MAX_CONTEXT_NOTE_CHARS } from '@scribe/shared/capture';
import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';

import { PrimaryButton } from '@/components/primary-button';
import { NOTE_WAITS } from '@/lib/edit-logic';
import { Sheet, SheetButton, SheetTitle } from '@/components/sheet';
import { useTheme } from '@/providers/theme';

type ContextNoteSheetProps = {
  open: boolean;
  /** The save's note as it is now; empty when it has none. */
  note: string;
  /** False while the save is being written again (or its words are being edited): a note sent now would not be stored, so Save is off. */
  canSave: boolean;
  /** Called with the new note, trimmed, only when it differs from the one there is. */
  onSave: (note: string) => void;
  onClose: () => void;
};

function NoteForm({ note, canSave, onSave, onClose }: Omit<ContextNoteSheetProps, 'open'>) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState(note);
  const save = () => {
    if (!canSave) return;
    const next = draft.trim();
    onClose();
    if (next !== note.trim()) onSave(next);
  };
  return (
    <>
      <SheetTitle>Your context</SheetTitle>
      <Text style={{ fontSize: 14.5, lineHeight: 20, color: colors.t2, paddingHorizontal: 4, marginTop: -6, marginBottom: 12 }}>Why you saved this, or what to look for. Scribe writes the save again around it.</Text>
      <TextInput
        value={draft}
        onChangeText={setDraft}
        multiline
        autoFocus
        maxLength={MAX_CONTEXT_NOTE_CHARS}
        placeholder="Add a note"
        placeholderTextColor={colors.t3}
        selectionColor={colors.accent}
        keyboardAppearance="dark"
        accessibilityLabel="Your context"
        testID="context-note-input"
        style={{ minHeight: 96, maxHeight: 200, backgroundColor: colors.field, borderRadius: 16, borderCurve: 'continuous', paddingVertical: 12, paddingHorizontal: 14, fontSize: 16, lineHeight: 22, color: colors.t1, textAlignVertical: 'top' }}
      />
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
        <SheetButton label="Cancel" width={110} onPress={onClose} testID="context-note-cancel" />
        <PrimaryButton label="Save" onPress={save} dimmed={!canSave} style={{ flex: 1 }} testID="context-note-save" />
      </View>
      {canSave ? null : (
        <Text accessibilityLiveRegion="polite" testID="context-note-busy" style={{ fontSize: 13.5, lineHeight: 18, color: colors.t2, textAlign: 'center', marginTop: 10 }}>
          {NOTE_WAITS}
        </Text>
      )}
    </>
  );
}

/**
 * "Add context" and "Edit context" from the "…" menu (M12): the note under "Your context", for a
 * save in any view, whether it has one yet or not. The article shows the same note as a card.
 */
export function ContextNoteSheet({ open, note, canSave, onSave, onClose }: ContextNoteSheetProps) {
  return (
    <Sheet open={open} onClose={onClose} testID="context-note-sheet" style={{ paddingTop: 22, paddingHorizontal: 16, paddingBottom: 18 }}>
      {/* The sheet unmounts what it holds once it has closed, so the form starts from the note as it is each time. */}
      <NoteForm note={note} canSave={canSave} onSave={onSave} onClose={onClose} />
    </Sheet>
  );
}
