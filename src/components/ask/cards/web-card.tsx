import type { WebCard as WebCardData } from '@scribe/shared/ask';
import * as WebBrowser from 'expo-web-browser';
import { Text, View } from 'react-native';

import { CardShell } from '@/components/ask/cards/shell';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { useTheme } from '@/providers/theme';

/** The pages a web search answered from. A tap opens the page in the in-app browser. */
export function WebCard({ card }: { card: WebCardData }) {
  const { colors } = useTheme();
  return (
    <>
      {card.rows.map((row) => (
        <CardShell key={row.url}>
          <Press
            onPress={() => void WebBrowser.openBrowserAsync(row.url).catch(() => undefined)}
            accessibilityRole="link"
            accessibilityLabel={`${row.title}, ${row.site}`}
            accessibilityHint="Opens the page"
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingLeft: 10, paddingRight: 12, borderRadius: 22, borderCurve: 'continuous' }}>
            <View style={{ width: 64, height: 64, borderRadius: 14, borderCurve: 'continuous', backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 24, fontWeight: '700', color: colors.t1 }}>{row.site.charAt(0).toUpperCase()}</Text>
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <Text numberOfLines={2} style={{ fontSize: 15.5, fontWeight: '600', lineHeight: 19.5, color: colors.t1 }}>
                {row.title}
              </Text>
              <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3 }}>
                {row.site}
              </Text>
            </View>
            <Icon name="out" small color={colors.t3} />
          </Press>
        </CardShell>
      ))}
    </>
  );
}
