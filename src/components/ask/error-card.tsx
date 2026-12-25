import { Text, View } from 'react-native';

import { CardShell } from '@/components/ask/cards/shell';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { layout } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

/** An answer that could not be written. "Try again" asks the same question once more. */
export function ErrorCard({ onRetry }: { onRetry: () => void }) {
  const { colors } = useTheme();
  return (
    <CardShell style={{ borderRadius: 20, paddingTop: 14, paddingRight: 8, paddingBottom: 6, paddingLeft: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Icon name="warn" size={18} color={colors.red} />
        <Text accessibilityRole="alert" style={{ fontSize: 16.5, fontWeight: '600', color: colors.t1 }}>
          Something went wrong.
        </Text>
      </View>
      <Press onPress={onRetry} accessibilityRole="button" accessibilityLabel="Try again" testID="try-again" style={{ alignSelf: 'flex-end', minHeight: layout.minTouch, paddingHorizontal: 14, justifyContent: 'center' }}>
        <Text style={{ fontSize: 15, fontWeight: '600', color: colors.t1 }}>Try again</Text>
      </Press>
    </CardShell>
  );
}
