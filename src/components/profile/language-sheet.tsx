import { LANGUAGES, type LanguageCode } from '@scribe/shared/language';
import { Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { Sheet, SheetTitle } from '@/components/sheet';
import { useTheme } from '@/providers/theme';

type Props = { open: boolean; value: LanguageCode; onPick: (code: LanguageCode) => void; onClose: () => void };

/**
 * The language Scribe writes in (M17): one list, the choice ticked, as a settings list is in iOS.
 * A tap chooses and closes; the list never needs a Save.
 */
export function LanguageSheet({ open, value, onPick, onClose }: Props) {
  const { colors } = useTheme();
  return (
    <Sheet open={open} onClose={onClose} testID="language-sheet" style={{ paddingTop: 22, paddingHorizontal: 16, paddingBottom: 18 }}>
      <SheetTitle>Language</SheetTitle>
      <View style={{ backgroundColor: colors.s2, borderRadius: 14, borderCurve: 'continuous', marginTop: 6 }}>
        {LANGUAGES.map((language, index) => {
          const on = language.code === value;
          return (
            <Press
              key={language.code}
              onPress={() => onPick(language.code)}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              testID={`language-${language.code}`}
              style={{ flexDirection: 'row', alignItems: 'center', minHeight: 50, paddingHorizontal: 16, borderTopWidth: index === 0 ? 0 : 0.5, borderTopColor: colors.line }}>
              <Text style={{ flex: 1, fontSize: 16.5, color: colors.t1 }}>{language.label}</Text>
              {on ? <Icon name="tick" size={20} color={colors.accent} /> : null}
            </Press>
          );
        })}
      </View>
      <Text style={{ fontSize: 13, lineHeight: 17, color: colors.t3, paddingHorizontal: 4, paddingTop: 10 }}>
        For titles, summaries, new Area names, reminders and Ask. Transcripts and Area names you have stay as they are.
      </Text>
    </Sheet>
  );
}
