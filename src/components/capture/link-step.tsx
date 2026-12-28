import * as Clipboard from 'expo-clipboard';
import { PixelRatio, Text, TextInput, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { PrimaryButton } from '@/components/primary-button';
import { SheetButton, SheetTitle } from '@/components/sheet';
import { canSaveLink, CLIPBOARD_ROW, draftFromLink, NOT_A_LINK } from '@/lib/capture-logic';
import { E2E } from '@/lib/env';
import { layout } from '@/lib/tokens';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

/** What the test builds paste: the stand-in link reader knows this video. */
export const E2E_LINK = 'https://www.youtube.com/watch?v=t00lperm123';
const PASTE_TYPES: Clipboard.AcceptedContentType[] = ['plain-text', 'url'];
/** The field's own fill, one step lighter and solid. */
const PASTE_FILL = '#5b5856';

/** The least room Apple's button needs for its word at the standard text size. Given less, it draws an empty box and pastes nothing. */
const PASTE_SIZE = { width: 84, height: 44 };

/**
 * Apple's own Paste button: the one way to read the clipboard without iOS asking "Allow Paste?".
 * Its word and shape are Apple's; only the colors are ours, and they must be solid (a see-through
 * one is drawn white). It grows with the person's text size, because its word does. Test builds
 * get a plain button that pastes a fixed link, because a test cannot put anything on the clipboard.
 */
function PasteButton({ onPaste, background, foreground, testID }: { onPaste: (text: string) => void; background: string; foreground: string; testID: string }) {
  const larger = Math.max(1, PixelRatio.getFontScale());
  const width = Math.round(PASTE_SIZE.width * larger);
  const height = Math.round(PASTE_SIZE.height * larger);
  if (E2E || !Clipboard.isPasteButtonAvailable) {
    const paste = () => (E2E ? onPaste(E2E_LINK) : void Clipboard.getStringAsync().then(onPaste, () => onPaste('')));
    return (
      <Press onPress={paste} accessibilityRole="button" accessibilityLabel="Paste" testID={testID} style={{ width, height, borderRadius: height / 2, backgroundColor: background, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ fontSize: 14.5, fontWeight: '600', color: foreground }}>Paste</Text>
      </Press>
    );
  }
  return (
    <Clipboard.ClipboardPasteButton
      acceptedContentTypes={PASTE_TYPES}
      displayMode="labelOnly"
      cornerStyle="capsule"
      backgroundColor={background}
      foregroundColor={foreground}
      onPress={(data) => onPaste(data.type === 'text' ? data.text : '')}
      testID={testID}
      style={{ width, height }}
    />
  );
}

/** The row above the tiles when a link is on the clipboard (PRD 6.2): one tap saves it. */
export function ClipboardRow({ onPaste }: { onPaste: (text: string) => void }) {
  const { colors } = useTheme();
  return (
    <View testID="clipboard-row" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingLeft: 14, paddingRight: 8, paddingVertical: 8, borderRadius: 22, borderCurve: 'continuous', backgroundColor: colors.field }}>
      <Icon name="link" size={22} color={colors.t1} />
      <View accessible accessibilityLabel={`${CLIPBOARD_ROW.title}. ${CLIPBOARD_ROW.caption}`} style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text numberOfLines={1} style={{ fontSize: 15.5, fontWeight: '600', color: colors.t1 }}>
          {CLIPBOARD_ROW.title}
        </Text>
        <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t2 }}>
          {CLIPBOARD_ROW.caption}
        </Text>
      </View>
      <PasteButton onPaste={onPaste} background={colors.t1} foreground={colors.bg} testID="clip-paste" />
    </View>
  );
}

/** The "Paste a link" step of the capture sheet: one field, Apple's Paste button inside it, Back and Save. */
export function LinkStep({ text, onChangeText, onSave }: { text: string; onChangeText: (text: string) => void; onSave: () => void }) {
  const { colors } = useTheme();
  const { setStep } = useCapture();
  const toast = useToast();
  const ready = canSaveLink(text);

  const paste = (pasted: string) => {
    const link = draftFromLink(pasted);
    if (!link) toast.show({ text: NOT_A_LINK });
    if (link || pasted.trim()) onChangeText(link ? link.url : pasted.trim());
  };

  return (
    <View>
      <SheetTitle>Paste a link</SheetTitle>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 54, borderRadius: 18, borderCurve: 'continuous', backgroundColor: colors.field, paddingLeft: 16, paddingRight: 5, paddingVertical: 5 }}>
        <TextInput
          value={text}
          onChangeText={onChangeText}
          autoFocus
          placeholder="https://"
          placeholderTextColor={colors.t3}
          selectionColor={colors.accent}
          keyboardAppearance="dark"
          keyboardType="url"
          textContentType="URL"
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          returnKeyType="done"
          enablesReturnKeyAutomatically
          onSubmitEditing={() => {
            if (ready) onSave();
            else if (text.trim()) toast.show({ text: NOT_A_LINK });
          }}
          accessibilityLabel="Link"
          testID="link-input"
          style={{ flex: 1, minWidth: 0, height: layout.minTouch, fontSize: 16, color: colors.t1 }}
        />
        <PasteButton onPaste={paste} background={PASTE_FILL} foreground={colors.t1} testID="link-paste" />
      </View>
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
        <SheetButton label="Back" width={110} onPress={() => setStep('home')} testID="sheet-back" />
        <PrimaryButton label="Save" dimmed={!ready} onPress={onSave} style={{ flex: 1 }} testID="link-save" />
      </View>
    </View>
  );
}
